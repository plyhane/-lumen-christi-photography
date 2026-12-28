import { body, fail, handle, json } from '../lib/http.mjs';
import { downloadName, isOrderFile, isSessionId, orderId, settings } from '../lib/shop.mjs';
import { downloadUrl, list, readTagged, writeIf } from '../lib/store.mjs';
import { getSession } from '../lib/stripe.mjs';

const DAY = 86_400_000;
const NOT_FOUND = 'We could not find that order. If you paid, please contact Lumen Christi Photography with your receipt.';

// The order number is Stripe's checkout id, which only the buyer's browser and Stripe's receipt page know.
// What was bought is read back from Stripe, never taken from the browser.
async function paidOrder(context, id) {
  if (!isSessionId(id)) return null;
  const session = await getSession(context, id);
  if (!session || session.payment_status !== 'paid') return null;
  return session;
}

export default handle('*', async (req, context) => {
  const data = settings();
  const id = req.method === 'GET' ? new URL(req.url).searchParams.get('order') : (await body(req)).order;
  const session = await paidOrder(context, id);
  if (!session) return fail(404, NOT_FOUND);
  const m = session.metadata ?? {};
  if (m.kind === 'print' || m.kind === 'gallery-print') return json({ kind: 'print', title: m.title });
  if (m.kind !== 'download' || !isOrderFile(m.file)) return fail(404, NOT_FOUND);

  const expiresAt = new Date(session.created * 1000 + data.downloadDays * DAY);
  const key = `_private/shop-downloads/${orderId(id)}`;
  const found = await readTagged(key);
  const used = found?.value.count ?? 0;
  const left = Math.max(0, data.downloadTimes - used);
  const info = { kind: 'download', title: m.title, expiresAt: expiresAt.toISOString(), left };
  if (req.method === 'GET') return json(info);
  if (req.method !== 'POST') return fail(405, 'Not allowed.');

  if (Date.now() > expiresAt) return fail(410, 'This download link has expired. Please contact Lumen Christi Photography with your receipt.');
  if (!left) return fail(410, 'This photo has been downloaded the most times allowed. Please contact Lumen Christi Photography with your receipt.');
  if (!(await list(m.file)).some((o) => o.key === m.file)) return fail(503, 'Your photo is not ready to download yet. Please try again later, or contact Lumen Christi Photography.');
  // Counted only if nobody else counted at the same moment, so two clicks cannot both use the last download.
  if (!(await writeIf(key, { count: used + 1 }, found?.etag ?? null))) return fail(409, 'Please try again.');
  return json({ ...info, left: left - 1, url: downloadUrl(m.file, downloadName(m.title, m.file)) });
});

export const config = {
  path: '/api/shop/order',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
