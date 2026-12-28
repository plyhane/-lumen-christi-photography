import { isId, loadCatalog, previewKey } from '../lib/catalog.mjs';
import { fail, handle } from '../lib/http.mjs';
import { downloadUrl } from '../lib/store.mjs';

// The small public preview of a photo for sale: a short link to it, only while the photo is in the shop.
// The full-size file is never reachable here. A link already given out keeps working for up to 10 minutes.
export default handle('GET', async (req, context) => {
  const id = context.params.id;
  if (!isId(id) || !(await loadCatalog()).catalog.items.some((i) => i.id === id)) return fail(404, 'Not found.');
  return new Response(null, { status: 302, headers: { location: downloadUrl(previewKey(id)), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
});

export const config = {
  path: '/api/shop/preview/:id',
  rateLimit: { windowLimit: 300, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
