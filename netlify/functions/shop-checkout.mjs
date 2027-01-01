import { loadCatalog, originalKey } from '../lib/catalog.mjs';
import { startCheckout } from '../lib/checkout.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { CLOSED_SHOP, printSize, sharpEnough } from '../lib/shop.mjs';

// { item, kind: 'download' | 'print', size } -> { url } of Stripe's payment page.
// Prices and the file come from one reading of the catalog in storage, never from the browser.
export default handle('POST', async (req, context) => {
  const { catalog } = await loadCatalog();
  if (!catalog.open) return fail(503, CLOSED_SHOP);
  const { item: id, kind, size: sizeId } = await body(req);
  const chosen = catalog.items.find((i) => i.id === id);
  if (!chosen) return fail(404, 'That photo is no longer in the shop.');
  const file = originalKey(chosen.id, chosen.ext);
  if (kind === 'download') {
    if (chosen.download === null) return fail(400, 'This photo is not sold as a download.');
    return json({ url: await startCheckout(req, context, {
      name: `${chosen.title}: digital download`,
      amount: chosen.download,
      metadata: { kind: 'download', item: chosen.id, title: chosen.title, file },
    }) });
  }
  const size = printSize(sizeId);
  const price = typeof sizeId === 'string' && Object.hasOwn(chosen.prints, sizeId) ? chosen.prints[sizeId] : null;
  if (kind !== 'print' || !size || !price || !sharpEnough(size, chosen.width, chosen.height)) return fail(400, 'That print is not available.');
  return json({ url: await startCheckout(req, context, {
    name: `${chosen.title}: ${size.label}`,
    amount: price,
    shipping: catalog.printShipping,
    metadata: { kind: 'print', item: chosen.id, title: chosen.title, file, size: size.id, variant: String(size.printfulVariant) },
  }) });
});

export const config = {
  path: '/api/shop/checkout',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
