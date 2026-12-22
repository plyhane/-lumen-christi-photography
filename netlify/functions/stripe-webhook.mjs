import { fail, handle, json } from '../lib/http.mjs';
import { draftOrder } from '../lib/printful.mjs';
import { isOrderFile, isSessionId, orderId } from '../lib/shop.mjs';
import { downloadUrl, readTagged, remove, writeIf, writeJson } from '../lib/store.mjs';
import { getSession, verifyEvent } from '../lib/stripe.mjs';

const WEEK_SECONDS = 7 * 86_400; // the longest a signed storage link can last
const BUSY_MS = 5 * 60_000;

// Stripe calls this when a payment is done. For a print, it puts a DRAFT order in Printful.
// Stripe tries again if we fail, so each order is sent at most once (see _private/orders/).
export default handle('POST', async (req, context) => {
  const event = verifyEvent(await req.text(), req.headers.get('stripe-signature'));
  if (!event) return fail(400, 'Not a valid Stripe event.');
  const done = json({ received: true });
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') return done;
  const id = event.data?.object?.id;
  if (!isSessionId(id)) return done;
  // Read the order back from Stripe rather than trusting the event's copy.
  const session = await getSession(context, id);
  if (!session || session.payment_status !== 'paid') return done;
  const m = session.metadata ?? {};
  if (m.kind !== 'print' && m.kind !== 'gallery-print') return done;
  const variant = Number(m.variant);
  if (!isOrderFile(m.file) || !Number.isInteger(variant) || variant < 1) return done;

  const key = `_private/orders/${orderId(id)}`;
  const found = await readTagged(key);
  if (found?.value.state === 'sent') return done;
  // Another try is sending it right now: let Stripe come back later.
  if (found && Date.now() - Date.parse(found.value.at) < BUSY_MS) return fail(409, 'Already in progress.');
  if (!(await writeIf(key, { state: 'sending', at: new Date().toISOString() }, found?.etag ?? null))) return fail(409, 'Already in progress.');
  try {
    await draftOrder({
      externalId: orderId(id),
      shipping: session.shipping_details,
      email: session.customer_details?.email,
      variant,
      fileUrl: downloadUrl(m.file, null, WEEK_SECONDS),
      name: m.title,
    });
  } catch (e) {
    await remove(key).catch(() => {});
    throw e;
  }
  await writeJson(key, { state: 'sent', at: new Date().toISOString() });
  return done;
}, { anyOrigin: true });

export const config = { path: '/api/shop/stripe-webhook' };
