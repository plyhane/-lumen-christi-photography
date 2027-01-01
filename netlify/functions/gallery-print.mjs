import { startCheckout } from '../lib/checkout.mjs';
import { clientGallery } from '../lib/client.mjs';
import { prefix, safeName } from '../lib/gallery.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { loadCatalog } from '../lib/catalog.mjs';
import { printSize } from '../lib/shop.mjs';
import { list } from '../lib/store.mjs';

// A signed-in client orders a print of one of their own photos: { gallery, photo, size } -> { url }.
export default handle('POST', async (req, context) => {
  const { response, code } = await clientGallery(req);
  if (response) return response;
  const { catalog } = await loadCatalog();
  if (!catalog.open) return fail(503, 'Print ordering is not open yet.');
  const { gallery, photo, size: sizeId } = await body(req);
  // As for reviews: the gallery comes from the sign-in; if another tab has signed in elsewhere since, refuse.
  if (gallery !== code) return fail(401, 'This browser is now signed in to a different gallery. Please sign in to this one again to order a print.');
  // The owner sets which sizes clients can order, and their prices, on the upload page.
  const size = printSize(sizeId);
  const price = size && Object.hasOwn(catalog.galleryPrints, size.id) ? catalog.galleryPrints[size.id] : null;
  if (!price) return fail(400, 'That print size is not available.');
  const key = typeof photo === 'string' && safeName(photo) === photo ? `${prefix(code)}photos/${photo}` : null;
  if (!key || !(await list(key)).some((o) => o.key === key)) return fail(404, 'That photo is no longer in this gallery.');
  return json({ url: await startCheckout(req, context, {
    name: `Print of ${photo}: ${size.label}`,
    amount: price,
    shipping: catalog.printShipping,
    back: `/galleries.html?g=${code}`,
    metadata: { kind: 'gallery-print', gallery: code, title: photo, file: key, size: size.id, variant: String(size.printfulVariant) },
  }) });
});

export const config = {
  path: '/api/gallery/print',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
