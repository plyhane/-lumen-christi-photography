import { loadCatalog, publicCatalog } from '../lib/catalog.mjs';
import { handle, json } from '../lib/http.mjs';

// What the shop page and the gallery print form show: titles, prices and sizes, never file names.
export default handle('GET', async () => json(publicCatalog((await loadCatalog()).catalog)));

export const config = {
  path: '/api/shop/catalog',
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
