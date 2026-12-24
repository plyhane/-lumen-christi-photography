// Printful, the print partner. Orders are sent as DRAFTS: nothing is printed or charged to the
// photographer until they press Confirm in Printful. https://developers.printful.com/docs/
import { env, SafeError } from './http.mjs';

export async function draftOrder({ externalId, shipping, email, variant, fileUrl, name }) {
  const a = shipping?.address ?? {};
  if (!shipping?.name || !a.line1 || !a.city || !a.postal_code || a.country !== 'US' || !a.state) throw new SafeError('order has no usable US shipping address');
  const store = process.env.PRINTFUL_STORE_ID?.trim();
  let res;
  try {
    // No "confirm" here, so Printful keeps it as a draft.
    res = await fetch('https://api.printful.com/orders', {
      method: 'POST',
      headers: { authorization: `Bearer ${env('PRINTFUL_API_TOKEN').trim()}`, 'content-type': 'application/json', ...(store && { 'x-pf-store-id': store }) },
      body: JSON.stringify({
        external_id: externalId,
        recipient: { name: shipping.name, address1: a.line1, address2: a.line2 || undefined, city: a.city, state_code: a.state, country_code: 'US', zip: a.postal_code, email: email || undefined },
        items: [{ variant_id: variant, quantity: 1, name, files: [{ type: 'default', url: fileUrl }] }],
      }),
    });
  } catch {
    throw new SafeError('printful unreachable');
  }
  // 409: Printful already has an order with this external_id, from an earlier try.
  if (res.status === 409) return 'exists';
  if (!res.ok) throw new SafeError(`printful order failed: ${res.status}`);
  return 'created';
}
