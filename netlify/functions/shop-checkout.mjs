import { startCheckout } from '../lib/checkout.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { catalog, CLOSED_SHOP, item, printSize } from '../lib/shop.mjs';

// { item, kind: 'download' | 'print', size } -> { url } of Stripe's payment page.
export default handle('POST', async (req, context) => {
  const data = catalog();
  if (!data.open) return fail(503, CLOSED_SHOP);
  const { item: id, kind, size: sizeId } = await body(req);
  const chosen = item(id, data);
  if (!chosen) return fail(404, 'That photo is no longer in the shop.');
  if (kind === 'download') {
    return json({ url: await startCheckout(req, context, {
      name: `${chosen.title}: digital download`,
      amount: chosen.price,
      metadata: { kind: 'download', item: chosen.id, title: chosen.title, file: chosen.file },
    }) });
  }
  const size = printSize(sizeId, data);
  if (kind !== 'print' || !chosen.prints || !size) return fail(400, 'That print is not available.');
  return json({ url: await startCheckout(req, context, {
    name: `${chosen.title}: ${size.label}`,
    amount: size.price,
    ship: true,
    metadata: { kind: 'print', item: chosen.id, title: chosen.title, file: chosen.file, size: size.id, variant: String(size.printfulVariant) },
  }) });
});

export const config = {
  path: '/api/shop/checkout',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
