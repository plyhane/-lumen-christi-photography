// A local test copy of the website: the real pages and functions, with pretend storage, Stripe and Printful
// held in memory. For testing the upload page's Shop part without touching the live storage.
// Never published (the netlify/ folder is not served). Everything is lost when it stops.
//
//   node netlify/tests/local-shop.mjs        then open http://localhost:8888/gallery-admin.html
//   Upload password: local-test-password     Pretend card payment: the "Pay (test)" button.
import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const PORT = Number(process.env.PORT || 8888);
const SITE = `http://localhost:${PORT}`;
const ROOT = new URL('../../', import.meta.url).pathname;
const ACCOUNT = '0123456789abcdef0123456789abcdef';
Object.assign(process.env, {
  R2_ACCOUNT_ID: ACCOUNT, R2_BUCKET: 'bucket', R2_ACCESS_KEY_ID: 'local', R2_SECRET_ACCESS_KEY: 'local',
  GALLERY_SECRET: 'local-'.repeat(8), GALLERY_ADMIN_PASSWORD: 'local-test-password',
  STRIPE_SECRET_KEY: 'sk_test_' + 'l'.repeat(24), STRIPE_WEBHOOK_SECRET: 'whsec_local', PRINTFUL_API_TOKEN: 'local',
});
const R2 = `https://${ACCOUNT}.r2.cloudflarestorage.com`;

// ---- Pretend storage: the S3 calls the site makes, with the same refusals R2 gives ----
const bucket = new Map();
let tag = 0;
const xmlEscape = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
function r2(method, key, query, headers, body) {
  const found = bucket.get(key);
  if (method === 'PUT') {
    if (headers['if-none-match'] === '*' && found) return new Response('', { status: 412 });
    if (headers['if-match'] && headers['if-match'] !== found?.etag) return new Response('', { status: 412 });
    const source = headers['x-amz-copy-source'];
    if (source && headers['cf-copy-destination-if-none-match'] === '*' && found) return new Response('', { status: 412 });
    const data = source ? bucket.get(decodeURIComponent(source.replace(/^\/bucket\//, '')))?.body : body;
    if (!data) return new Response('', { status: 404 });
    bucket.set(key, { body: Buffer.from(data), type: headers['content-type'] || 'application/octet-stream', etag: `"${++tag}"` });
    return new Response('', { status: 200, headers: { etag: `"${tag}"` } });
  }
  if (method === 'DELETE') { bucket.delete(key); return new Response(null, { status: 204 }); }
  if (query.get('list-type')) {
    const xml = [...bucket].filter(([k]) => k.startsWith(query.get('prefix') || '')).map(([k, v]) => `<Contents><Key>${xmlEscape(k)}</Key><Size>${v.body.length}</Size></Contents>`).join('');
    return new Response(`<ListBucketResult>${xml}</ListBucketResult>`);
  }
  if (!found) return new Response('', { status: 404 });
  const range = headers.range?.match(/bytes=0-(\d+)/);
  const data = range ? found.body.subarray(0, Number(range[1]) + 1) : found.body;
  return new Response(data, { status: range ? 206 : 200, headers: { etag: found.etag, 'content-type': found.type } });
}

// ---- Pretend Stripe: a checkout page with one button that marks the order paid ----
const sessions = new Map();
function stripe(method, path, body) {
  if (method === 'POST' && path === '/v1/checkout/sessions') {
    const params = new URLSearchParams(body);
    const id = 'cs_test_local' + String(sessions.size + 1).padStart(12, '0');
    const metadata = Object.fromEntries([...params].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
    sessions.set(id, {
      id, created: Math.floor(Date.now() / 1000), payment_status: 'unpaid', metadata, url: `${SITE}/__stripe/${id}`,
      amount: params.get('line_items[0][price_data][unit_amount]'), name: params.get('line_items[0][price_data][product_data][name]'),
      success: params.get('success_url').replace('{CHECKOUT_SESSION_ID}', id), cancel: params.get('cancel_url'),
      shipping_details: { name: 'Test Buyer', address: { line1: '1 Main St', city: 'Skiatook', state: 'OK', postal_code: '74070', country: 'US' } },
    });
    return Response.json(sessions.get(id));
  }
  const found = sessions.get(decodeURIComponent(path.split('/').pop()));
  return found ? Response.json(found) : Response.json({ error: { type: 'invalid_request_error' } }, { status: 404 });
}
const printfulOrders = [];

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
  const u = new URL(url);
  const h = Object.fromEntries(Object.entries(headers instanceof Headers ? Object.fromEntries(headers) : headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  if (u.hostname.endsWith('.r2.cloudflarestorage.com')) return r2(method, decodeURIComponent(u.pathname.replace(/^\/bucket\/?/, '')), u.searchParams, h, body);
  if (u.hostname === 'api.stripe.com') return stripe(method, u.pathname, body);
  if (u.hostname === 'api.printful.com') { printfulOrders.push(JSON.parse(body)); console.log('Printful draft (pretend):', body); return Response.json({ code: 200 }); }
  return realFetch(url, { method, headers, body });
};

// Every print size counts as linked to Printful here, so prints can be tried.
const { default: settings } = await import(new URL('../../content/shop.json', import.meta.url), { with: { type: 'json' } });
settings.printSizes.forEach((size, i) => { size.printfulVariant ??= 9000 + i; });

// ---- The site's functions, found by the address each one declares ----
const routes = [];
for (const file of (await readdir(join(ROOT, 'netlify/functions'))).filter((f) => f.endsWith('.mjs'))) {
  const mod = await import(join(ROOT, 'netlify/functions', file));
  routes.push({ pattern: new URLPattern({ pathname: mod.config.path }), fn: mod.default });
}

// Signed storage links point at R2; the browser is sent to the pretend storage here instead.
const local = (text) => text.replaceAll(R2, `${SITE}/__r2`);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain' };

async function answer(req, raw) {
  const url = new URL(req.url, SITE);
  const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
  if (url.pathname.startsWith('/__r2/')) {
    const res = r2(req.method, decodeURIComponent(url.pathname.replace(/^\/__r2\/bucket\/?/, '')), url.searchParams, headers, raw);
    return res;
  }
  if (url.pathname.startsWith('/__stripe/')) {
    const s = sessions.get(url.pathname.split('/').pop());
    if (!s) return new Response('No such checkout', { status: 404 });
    if (req.method === 'POST') {
      s.payment_status = 'paid';
      // Stripe would now call the webhook; the pretend one does it directly, signed like Stripe.
      const { createHmac } = await import('node:crypto');
      const event = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: s.id } } });
      const t = Math.floor(Date.now() / 1000);
      const sig = createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${event}`).digest('hex');
      await answer({ method: 'POST', url: '/api/shop/stripe-webhook', headers: { 'stripe-signature': `t=${t},v1=${sig}`, 'content-type': 'application/json' } }, Buffer.from(event));
      return new Response(null, { status: 303, headers: { location: s.success } });
    }
    return new Response(`<!doctype html><meta charset="utf-8"><title>Pretend Stripe</title><h1>Pretend Stripe checkout (no real payment)</h1><p>${xmlEscape(s.name)}: $${(s.amount / 100).toFixed(2)}</p><form method="post"><button>Pay (test)</button></form><p><a href="${s.cancel}">Cancel</a></p>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  for (const { pattern, fn } of routes) {
    const match = pattern.exec({ pathname: url.pathname });
    if (!match) continue;
    const request = new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw });
    const res = await fn(request, { params: match.pathname.groups, ip: '127.0.0.1', deploy: { context: 'dev' } });
    const out = new Headers(res.headers);
    if (out.get('location')) out.set('location', local(out.get('location')));
    return new Response(local(await res.text()), { status: res.status, headers: out });
  }
  // Static files, with the pretty addresses Netlify gives (/shop for shop.html).
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (path.endsWith('/')) path += 'index.html';
  for (const candidate of [path, path + '.html']) {
    try {
      const data = await readFile(join(ROOT, candidate));
      return new Response(data, { headers: { 'content-type': TYPES[extname(candidate)] || 'application/octet-stream' } });
    } catch {}
  }
  return new Response('Not found', { status: 404 });
}

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    const out = await answer(req, chunks.length ? Buffer.concat(chunks) : undefined);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end('local server error');
  }
}).listen(PORT, () => console.log(`Local test copy: ${SITE}/gallery-admin.html (password: local-test-password)`));
