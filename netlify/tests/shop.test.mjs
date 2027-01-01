// Run with: npm test. Stripe, Printful and the R2 bucket are all pretend, behind fetch.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import shop from '../../content/shop.json' with { type: 'json' };
import { ownerVersion, startSession, version } from '../lib/auth.mjs';
import { CATALOG, checkCatalog, EMPTY, KEEP_DAYS, publicCatalog, tidy } from '../lib/catalog.mjs';
import { imageInfo } from '../lib/images.mjs';
import { orderId, settings } from '../lib/shop.mjs';
import { form, secretKey, verifyEvent } from '../lib/stripe.mjs';
import { copy, writeJson } from '../lib/store.mjs';
import admin from '../functions/admin.mjs';
import checkout from '../functions/shop-checkout.mjs';
import shopCatalog from '../functions/shop-catalog.mjs';
import shopPreview from '../functions/shop-preview.mjs';
import galleryPrint from '../functions/gallery-print.mjs';
import order from '../functions/shop-order.mjs';
import webhook from '../functions/stripe-webhook.mjs';

Object.assign(process.env, {
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', R2_BUCKET: 'bucket', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'key',
  GALLERY_SECRET: 'x'.repeat(40), GALLERY_ADMIN_PASSWORD: 'admin-password-for-tests', STRIPE_SECRET_KEY: 'sk_test_' + 'a'.repeat(24), STRIPE_WEBHOOK_SECRET: 'whsec_test', PRINTFUL_API_TOKEN: 'pf-token',
});
const sample = structuredClone(shop);
const PREVIEW = { deploy: { context: 'deploy-preview' } };
const LIVE = { deploy: { context: 'production' } };

const bucket = new Map();
let tag = 0, sessions = new Map(), stripeCalls = [], printful = [], printfulFails = 0, failPut = null, alwaysWeak = false;
// Two photos for sale: A as a download and two print sizes, B as a download only.
const A = 'aaaaaaaaaaaa', B = 'bbbbbbbbbbbb';
const ITEMS = [
  { id: A, ext: 'jpg', title: 'Evening light', alt: 'Sunset through trees', width: 4000, height: 3000, download: 2500, prints: { '8x10': 3500, '11x14': 5500 }, added: '2026-12-28T00:00:00.000Z' },
  { id: B, ext: 'jpg', title: 'Little wonders', alt: '', width: 1000, height: 800, download: 2000, prints: {}, added: '2026-12-28T00:00:00.000Z' },
];
const sizeById = (id) => shop.printSizes.find((s) => s.id === id);
const seed = (extra = {}) => writeJson(CATALOG, { ...structuredClone(EMPTY), open: true, galleryPrints: { '8x10': 3000 }, items: structuredClone(ITEMS), ...extra });
beforeEach(async () => {
  bucket.clear(); sessions = new Map(); stripeCalls = []; printful = []; printfulFails = 0; failPut = null; alwaysWeak = false;
  Object.assign(shop, structuredClone(sample));
  process.env.STRIPE_SECRET_KEY = 'sk_test_' + 'a'.repeat(24);
  await seed();
});

globalThis.fetch = async (url, { method = 'GET', body, headers = {} } = {}) => {
  const u = new URL(url);
  if (u.hostname === 'api.stripe.com') {
    stripeCalls.push({ method, path: u.pathname, body: new URLSearchParams(body ?? ''), headers });
    if (method === 'POST' && u.pathname === '/v1/checkout/sessions') {
      const id = 'cs_test_' + 'b'.repeat(20) + sessions.size;
      const params = new URLSearchParams(body);
      const metadata = Object.fromEntries([...params].filter(([k]) => /^metadata\[/.test(k)).map(([k, v]) => [k.slice(9, -1), v]));
      sessions.set(id, { id, created: Math.floor(Date.now() / 1000), payment_status: 'unpaid', metadata, url: `https://checkout.stripe.com/c/pay/${id}` });
      return Response.json(sessions.get(id));
    }
    const found = sessions.get(decodeURIComponent(u.pathname.split('/').pop()));
    return found ? Response.json(found) : Response.json({ error: { type: 'invalid_request_error' } }, { status: 404 });
  }
  if (u.hostname === 'api.printful.com') {
    if (printfulFails-- > 0) return new Response('', { status: 500 });
    printful.push({ body: JSON.parse(body), headers });
    return Response.json({ code: 200 });
  }
  // R2
  const key = decodeURIComponent(u.pathname.replace(/^\/bucket\/?/, ''));
  const found = bucket.get(key);
  if (method === 'PUT') {
    if (failPut?.test(key)) return new Response('', { status: 500 });
    if (headers['if-none-match'] === '*' && found) return new Response('', { status: 412 });
    if (headers['if-match'] && headers['if-match'] !== found?.etag) return new Response('', { status: 412 });
    if (headers['x-amz-copy-source']) {
      if (headers['cf-copy-destination-if-none-match'] === '*' && found) return new Response('', { status: 412 });
      const from = bucket.get(decodeURIComponent(headers['x-amz-copy-source'].replace(/^\/bucket\//, '')));
      if (!from) return new Response('', { status: 404 });
      bucket.set(key, { body: from.body, etag: `"${++tag}"` });
      return new Response('');
    }
    bucket.set(key, { body, etag: `"${++tag}"` });
  } else if (method === 'DELETE') bucket.delete(key);
  else if (u.searchParams.has('list-type')) {
    const xml = [...bucket].filter(([k]) => k.startsWith(u.searchParams.get('prefix'))).map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.body.length}</Size></Contents>`).join('');
    return new Response(`<r>${xml}</r>`);
  } else if (!found) return new Response('', { status: 404 });
  else if (headers.range) {
    const end = Number(headers.range.match(/-(\d+)$/)[1]);
    return new Response(typeof found.body === 'string' ? found.body.slice(0, end + 1) : found.body.subarray(0, end + 1), { status: 206 });
  } else {
    // Like Cloudflare: a reply it compresses carries a weak tag, which R2's If-Match never matches.
    const weak = alwaysWeak || headers['accept-encoding'] !== 'identity';
    return new Response(found.body, { headers: { etag: weak ? `W/${found.etag}` : found.etag } });
  }
  return new Response('');
};

const SITE = 'https://site.test';
const post = (data, { cookie, origin = SITE, headers = {} } = {}) => new Request(`${SITE}/api/x`, {
  method: 'POST', body: typeof data === 'string' ? data : JSON.stringify(data),
  headers: { ...(origin && { origin }), ...(cookie && { cookie }), ...headers },
});
const get = (query) => new Request(`${SITE}/api/shop/order?${query}`);
const buy = async (data, context = PREVIEW) => checkout(post(data), context);
const paid = (id, extra = {}) => Object.assign(sessions.get(id), { payment_status: 'paid' }, extra);
const lastSession = () => [...sessions.keys()].pop();
function signed(event, secret = 'whsec_test', t = Math.floor(Date.now() / 1000)) {
  const raw = JSON.stringify(event);
  return post(raw, { origin: null, headers: { 'stripe-signature': `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` } });
}
const completed = (id) => ({ type: 'checkout.session.completed', data: { object: { id } } });
const SHIP = { name: 'A Buyer', address: { line1: '1 Main St', city: 'Skiatook', state: 'OK', postal_code: '74070', country: 'US' } };

const fileA = `shop/${A}.jpg`;

test('the settings and the stored catalog are checked before anything is sold', async () => {
  assert.doesNotThrow(() => settings(sample));
  assert.throws(() => settings({ ...sample, printSizes: [{ ...sample.printSizes[0], printfulVariant: -1 }] }), /not valid/);
  assert.throws(() => settings({ ...sample, printSizes: [sample.printSizes[0], sample.printSizes[0]] }), /not valid/);
  const good = { ...structuredClone(EMPTY), items: structuredClone(ITEMS) };
  assert.doesNotThrow(() => checkCatalog(good));
  for (const broken of [
    { ...good, items: [{ ...ITEMS[0], download: 2.5 }] },
    { ...good, items: [{ ...ITEMS[0], download: 50 }] },
    { ...good, items: [{ ...ITEMS[0], download: 600000 }] },
    { ...good, items: [{ ...ITEMS[0], id: '../galleries' }] },
    { ...good, items: [{ ...ITEMS[0], ext: 'tiff' }] },
    { ...good, items: [ITEMS[0], ITEMS[0]] },
    { ...good, items: [{ ...ITEMS[1], prints: { '8x10': 3500 } }] },
    { ...good, items: [{ ...ITEMS[0], prints: { poster: 3500 } }] },
    { ...good, items: [{ ...ITEMS[1], download: null }] },
    { ...good, open: 'yes' },
  ]) assert.throws(() => checkCatalog(broken), /not valid/);
});

test('print sizes: 5x7, 8x10, 11x14 and 16x20, each on Matte and Luster, each with its own Printful product', () => {
  // Checked against Printful's public catalog (GET api.printful.com/products/1 and /171) on 1 Jan 2027.
  const printful = {
    '5x7': 16364, '5x7-luster': 19523, '8x10': 4463, '8x10-luster': 6871,
    '11x14': 14125, '11x14-luster': 14028, '16x20': 3877, '16x20-luster': 6878,
  };
  assert.deepEqual(Object.fromEntries(sample.printSizes.map((s) => [s.id, s.printfulVariant])), printful);
  for (const s of sample.printSizes) {
    const paper = s.id.endsWith('-luster') ? 'Luster' : 'Matte';
    assert.equal(s.label, `${s.inches[0]} × ${s.inches[1]} in, ${paper}`);
    assert.equal(s.id.replace('-luster', ''), `${s.inches[0]}x${s.inches[1]}`);
  }
});

test('prices saved before the papers were added still work, and Luster sends its own Printful product', async () => {
  // A catalog saved with the old ids (8x10, 11x14, 16x20) is read as Matte, with no price lost.
  await seed({ galleryPrints: { '8x10': 3000, '11x14': 4500, '16x20': 6500 },
    items: [{ ...ITEMS[0], prints: { '8x10': 3500, '11x14': 5500, '16x20': 8000, '5x7-luster': 1800 } }, ITEMS[1]] });
  const shown = publicCatalog(stored());
  assert.deepEqual(shown.galleryPrints.map((p) => [p.label, p.price]), [['8 × 10 in, Matte', 3000], ['11 × 14 in, Matte', 4500], ['16 × 20 in, Matte', 6500]]);
  assert.deepEqual(shown.items[0].prints.map((p) => [p.id, p.price]), [['8x10', 3500], ['11x14', 5500], ['16x20', 8000], ['5x7-luster', 1800]]);
  assert.equal((await buy({ item: A, kind: 'print', size: '5x7-luster' })).status, 200);
  const sent = stripeCalls[0].body;
  assert.equal(sent.get('metadata[variant]'), '19523');
  assert.equal(sent.get('line_items[0][price_data][unit_amount]'), '1800');
  assert.match(sent.get('line_items[0][price_data][product_data][name]'), /5 × 7 in, Luster/);
  assert.equal((await buy({ item: A, kind: 'print', size: '8x10-luster' })).status, 400, 'Luster not offered for this photo');
});

test('the public list shows prices and sizes, never files or where a photo came from', async () => {
  const out = await (await shopCatalog(new Request(`${SITE}/api/shop/catalog`), {})).json();
  assert.deepEqual(Object.keys(out).sort(), ['galleryPrints', 'items', 'open', 'printShipping']);
  assert.deepEqual(Object.keys(out.items[0]).sort(), ['alt', 'download', 'id', 'prints', 'title']);
  assert.deepEqual(out.items[0].prints, [{ id: '8x10', label: '8 × 10 in, Matte', price: 3500 }, { id: '11x14', label: '11 × 14 in, Matte', price: 5500 }]);
  assert.doesNotMatch(JSON.stringify(out), /shop\/|galleries|jpg|width/);
});

test('previews: a short link, only for photos in the shop, never the full-size file', async () => {
  const look = (id) => shopPreview(new Request(`${SITE}/api/shop/preview/${id}`), { params: { id } });
  const res = await look(A);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(res.headers.get('location'), new RegExp(`/bucket/shop-previews/${A}\\.jpg\\?.*X-Amz-Expires=600`));
  assert.equal((await look('cccccccccccc')).status, 404);
  assert.equal((await look('..%2Fshop%2Faaaaaaaaaaaa.jpg')).status, 404);
});

test('a closed shop sells nothing', async () => {
  await seed({ open: false });
  assert.equal((await buy({ item: A, kind: 'download' })).status, 503);
  assert.equal(stripeCalls.length, 0);
});

test('the price comes from the stored list, never from the browser', async () => {
  const res = await buy({ item: A, kind: 'download', price: 1, amount: 1, file: 'galleries/x/photos/a.jpg' });
  assert.equal(res.status, 200);
  assert.match((await res.json()).url, /^https:\/\/checkout\.stripe\.com\//);
  const sent = stripeCalls[0].body;
  assert.equal(sent.get('line_items[0][price_data][unit_amount]'), '2500');
  assert.equal(sent.get('metadata[file]'), fileA);
  assert.equal(sent.get('success_url'), `${SITE}/shop-order.html?order={CHECKOUT_SESSION_ID}`);
  assert.equal(sent.get('shipping_address_collection[allowed_countries][0]'), null);
  assert.equal(stripeCalls[0].headers['stripe-version'], '2024-06-20');
});

test('prints: only sizes offered for that photo and linked to Printful, US shipping from the list', async () => {
  assert.equal((await buy({ item: A, kind: 'print', size: '16x20' })).status, 400, 'not offered for this photo');
  assert.equal((await buy({ item: B, kind: 'print', size: '8x10' })).status, 400, 'download only');
  assert.equal((await buy({ item: 'cccccccccccc', kind: 'download' })).status, 404);
  sizeById('11x14').printfulVariant = null;
  assert.equal((await buy({ item: A, kind: 'print', size: '11x14' })).status, 400, 'not linked to Printful');
  assert.equal((await buy({ item: A, kind: 'print', size: '8x10' })).status, 200);
  const sent = stripeCalls[0].body;
  assert.equal(sent.get('line_items[0][price_data][unit_amount]'), '3500');
  assert.equal(sent.get('shipping_address_collection[allowed_countries][0]'), 'US');
  assert.equal(sent.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '800');
  assert.equal(sent.get('metadata[variant]'), '4463');
});

test('a photo that is not sold as a download cannot be bought as one', async () => {
  await seed({ items: [{ ...ITEMS[0], download: null }] });
  assert.equal((await buy({ item: A, kind: 'download' })).status, 400);
  assert.equal((await buy({ item: A, kind: 'print', size: '8x10' })).status, 200);
});

test('a live Stripe key works only on the live site', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_live_' + 'a'.repeat(24);
  assert.throws(() => secretKey(PREVIEW), /live Stripe key refused/);
  assert.throws(() => secretKey({}), /live Stripe key refused/);
  assert.equal((await buy({ item: A, kind: 'download' }, PREVIEW)).status, 500);
  assert.equal(stripeCalls.length, 0);
  assert.equal((await buy({ item: A, kind: 'download' }, LIVE)).status, 200);
});

test('changes from other websites are refused', async () => {
  assert.equal((await checkout(post({ item: A, kind: 'download' }, { origin: 'https://evil.test' }), PREVIEW)).status, 403);
});

test('downloads: only for a paid order, a set number of times, then never', async () => {
  await buy({ item: A, kind: 'download' });
  const id = lastSession();
  assert.equal((await order(get('order=' + id), PREVIEW)).status, 404, 'not paid yet');
  assert.equal((await order(get('order=../../x'), PREVIEW)).status, 404);
  paid(id);
  const info = await (await order(get('order=' + id), PREVIEW)).json();
  assert.deepEqual([info.kind, info.title, info.left], ['download', 'Evening light', 5]);
  assert.equal((await order(post({ order: id }), PREVIEW)).status, 503, 'file not uploaded yet');
  bucket.set(fileA, { body: 'jpeg', etag: '"f"' });
  for (let left = 4; left >= 0; left--) {
    const res = await order(post({ order: id }), PREVIEW);
    const out = await res.json();
    assert.equal(out.left, left);
    assert.match(out.url, new RegExp(`shop/${A}\\.jpg\\?.*response-content-disposition=attachment.*Evening%20light\\.jpg`));
    assert.match(out.url, /X-Amz-Expires=600/);
  }
  assert.equal((await order(post({ order: id }), PREVIEW)).status, 410);
});

test('downloads stop after the set number of days', async () => {
  await buy({ item: A, kind: 'download' });
  const id = lastSession();
  paid(id, { created: Math.floor(Date.now() / 1000) - 8 * 86400 });
  bucket.set(fileA, { body: 'jpeg', etag: '"f"' });
  assert.equal((await order(post({ order: id }), PREVIEW)).status, 410);
});

test('a print order never gives out a download', async () => {
  await buy({ item: A, kind: 'print', size: '8x10' });
  const id = lastSession();
  paid(id);
  bucket.set(fileA, { body: 'jpeg', etag: '"f"' });
  const out = await (await order(post({ order: id }), PREVIEW)).json();
  assert.deepEqual(out, { kind: 'print', title: 'Evening light' });
});

test('webhook: signature checked; a paid print becomes ONE draft order in Printful', async () => {
  await buy({ item: A, kind: 'print', size: '8x10' });
  const id = lastSession();
  assert.equal((await webhook(signed(completed(id), 'wrong'), PREVIEW)).status, 400);
  assert.equal((await webhook(signed(completed(id), 'whsec_test', Math.floor(Date.now() / 1000) - 600), PREVIEW)).status, 400, 'too old');
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 200);
  assert.equal(printful.length, 0, 'not paid: nothing sent');
  paid(id, { shipping_details: SHIP, customer_details: { email: 'buyer@example.com' } });
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 200);
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 200);
  assert.equal(printful.length, 1);
  const sent = printful[0].body;
  assert.equal(sent.confirm, undefined, 'a draft: the photographer confirms in Printful');
  assert.equal(sent.external_id, orderId(id));
  assert.equal(sent.items[0].variant_id, 4463);
  assert.match(sent.items[0].files[0].url, new RegExp(`shop/${A}\\.jpg\\?.*X-Amz-Expires=604800`));
  assert.deepEqual(sent.recipient, { name: 'A Buyer', address1: '1 Main St', city: 'Skiatook', state_code: 'OK', country_code: 'US', zip: '74070', email: 'buyer@example.com' });
  assert.equal(printful[0].headers.authorization, 'Bearer pf-token');
});

test('webhook: if Printful fails, Stripe\'s next try sends it', async () => {
  await buy({ item: A, kind: 'print', size: '8x10' });
  const id = lastSession();
  paid(id, { shipping_details: SHIP });
  printfulFails = 1;
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 500);
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 200);
  assert.equal(printful.length, 1);
});

test('webhook: downloads and other events send nothing to Printful', async () => {
  await buy({ item: A, kind: 'download' });
  const id = lastSession();
  paid(id);
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 200);
  assert.equal((await webhook(signed({ type: 'charge.refunded', data: { object: { id } } }), PREVIEW)).status, 200);
  assert.equal(printful.length, 0);
});

test('gallery prints: only a signed-in client, only their own photo, only offered sizes, price from the list', async () => {
  const code = 'abcdefgh2345', meta = { title: 'T', created: new Date().toISOString(), expires: new Date(Date.now() + 86400e3).toISOString(), enabled: true, password: 'h' };
  await writeJson(`galleries/${code}/meta.json`, meta);
  bucket.set(`galleries/${code}/photos/IMG_1.jpg`, { body: 'jpeg', etag: '"p"' });
  bucket.set('galleries/other/photos/IMG_2.jpg', { body: 'jpeg', etag: '"q"' });
  const cookie = (await startSession('client', code, version(meta.password))).cookie.split(';')[0];
  const ask = (data, c = cookie) => galleryPrint(post(data, { cookie: c }), PREVIEW);
  assert.equal((await ask({ gallery: code, photo: 'IMG_1.jpg', size: '8x10' }, null)).status, 401);
  assert.equal((await ask({ gallery: 'other', photo: 'IMG_2.jpg', size: '8x10' })).status, 401);
  assert.equal((await ask({ gallery: code, photo: '../../other/photos/IMG_2.jpg', size: '8x10' })).status, 404);
  assert.equal((await ask({ gallery: code, photo: 'IMG_9.jpg', size: '8x10' })).status, 404);
  assert.equal((await ask({ gallery: code, photo: 'IMG_1.jpg', size: '11x14' })).status, 400);
  await seed({ open: false });
  assert.equal((await ask({ gallery: code, photo: 'IMG_1.jpg', size: '8x10' })).status, 503);
  await seed();
  const res = await ask({ gallery: code, photo: 'IMG_1.jpg', size: '8x10', price: 1 });
  assert.equal(res.status, 200);
  const sent = stripeCalls[0].body;
  assert.equal(sent.get('line_items[0][price_data][unit_amount]'), '3000', 'the client-gallery price, not the shop price');
  assert.equal(sent.get('metadata[file]'), `galleries/${code}/photos/IMG_1.jpg`);
  assert.equal(sent.get('cancel_url'), `${SITE}/galleries.html?g=${code}`);
});

// ---- The owner's shop actions on the upload page ----
// A tiny JPEG header: JFIF, optionally Exif (camera data), then the frame with its size.
// exif: where an Exif block goes ('before' or 'after' the frame header, or 'scan': after the image data).
function jpeg(width, height, { exif = false, trailing = [] } = {}) {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const app1 = [0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
  const at = (where) => (exif === where || (exif === true && where === 'before') ? app1 : []);
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const scan = [0xff, 0xda, 0x00, 0x02, 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]; // image data with a stuffed byte and a restart marker
  return new Uint8Array([0xff, 0xd8, ...app0, ...at('before'), ...sof, ...at('after'), ...scan, ...at('scan'), 0xff, 0xd9, ...trailing]);
}
const png = (width, height) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...[24, 16, 8, 0].map((b) => (width >>> b) & 255), ...[24, 16, 8, 0].map((b) => (height >>> b) & 255), 8, 2, 0, 0, 0]);

async function ownerAuth() {
  const { csrf, cookie } = await startSession('owner', 'owner', ownerVersion());
  return { cookie: cookie.split(';')[0], csrf };
}
const act = (method, action, data, auth = {}, { origin = SITE, query = '' } = {}) => admin(new Request(`${SITE}/api/admin/${action}${query}`, {
  method, body: data && JSON.stringify(data),
  headers: { ...(method !== 'GET' && origin && { origin }), ...(auth.cookie && { cookie: auth.cookie }), ...(auth.csrf && { 'x-csrf': auth.csrf }) },
}), { params: { action } });
const current = async () => (await (await act('GET', 'shop', null, await ownerAuth())).json()).catalog.version;
// What the owner's browser does with an upload link: send the file with exactly the headers given.
const send = (upload, bytes) => fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes });
const stored = () => JSON.parse(bucket.get(CATALOG).body);

test('image headers: type, size and camera data are read from the first bytes', () => {
  assert.deepEqual(imageInfo(jpeg(4000, 3000)), { type: 'image/jpeg', width: 4000, height: 3000, metadata: false });
  assert.equal(imageInfo(jpeg(10, 10, { exif: true })).metadata, true);
  assert.deepEqual(imageInfo(png(1200, 800)), { type: 'image/png', width: 1200, height: 800, metadata: false });
  assert.equal(imageInfo(new TextEncoder().encode('<svg onload=alert(1)>')), null);
  assert.equal(imageInfo(new Uint8Array([0xff, 0xd8, 0xff])), null);
  // A whole preview is checked from start to end: camera data after the frame header or after the
  // image data, or anything after the end, counts. Only the size is read from the start of an original.
  const whole = { whole: true };
  assert.equal(imageInfo(jpeg(10, 10), whole).metadata, false);
  for (const where of ['before', 'after', 'scan']) assert.equal(imageInfo(jpeg(10, 10, { exif: where }), whole).metadata, true, where);
  assert.equal(imageInfo(jpeg(10, 10, { trailing: [0x45, 0x78] }), whole).metadata, true, 'bytes after the end');
  assert.equal(imageInfo(jpeg(10, 10).subarray(0, 40), whole), null, 'a cut-off preview');
  assert.deepEqual(imageInfo(jpeg(4000, 3000).subarray(0, 40)), { type: 'image/jpeg', width: 4000, height: 3000, metadata: false }, 'the start of an original');
});

test('every shop action needs the owner, the page token and our own website', async () => {
  const auth = await ownerAuth();
  const code = 'abcdefgh2345', meta = { title: 'T', created: new Date().toISOString(), expires: new Date(Date.now() + 86400e3).toISOString(), enabled: true, password: 'h' };
  await writeJson(`galleries/${code}/meta.json`, meta);
  const client = (await startSession('client', code, version(meta.password))).cookie.split(';')[0];
  assert.equal((await act('GET', 'shop', null, {})).status, 401);
  assert.equal((await act('GET', 'shop', null, { cookie: client })).status, 401);
  assert.equal((await act('GET', 'shop-photos', null, {}, { query: `?gallery=${code}` })).status, 401);
  for (const action of ['shop-upload', 'shop-from-gallery', 'shop-preview', 'shop-add', 'shop-update', 'shop-settings', 'shop-remove', 'shop-open']) {
    assert.equal((await act('POST', action, { open: true, version: 0 }, {})).status, 401, action + ' anonymous');
    assert.equal((await act('POST', action, { open: true, version: 0 }, { cookie: client, csrf: auth.csrf })).status, 401, action + ' client');
    assert.equal((await act('POST', action, { open: true, version: 0 }, { cookie: auth.cookie })).status, 403, action + ' no token');
    assert.equal((await act('POST', action, { open: true, version: 0 }, auth, { origin: 'https://evil.test' })).status, 403, action + ' other site');
  }
  assert.equal(stored().open, true, 'nothing changed');
});

test('selling a new photo: upload once, a clean preview, prices checked, sizes only if sharp enough', async () => {
  const auth = await ownerAuth();
  const original = jpeg(2900, 2300), small = jpeg(1600, 1269);
  const started = await (await act('POST', 'shop-upload', { type: 'image/jpeg', size: original.length }, auth)).json();
  assert.match(started.id, /^[a-z2-9]{12}$/);
  assert.equal(started.upload.headers['if-none-match'], '*');
  assert.equal((await send(started.upload, original)).status, 200);
  assert.equal((await send(started.upload, jpeg(1, 1))).status, 412, 'the link can never replace the file');
  const { upload } = await (await act('POST', 'shop-preview', { id: started.id, size: small.length }, auth)).json();
  const details = { id: started.id, title: 'Prairie', alt: 'Grass at dusk', download: 2500, prints: { '8x10': 3500 }, version: await current() };
  assert.equal((await act('POST', 'shop-add', details, auth)).status, 400, 'no preview yet');
  await send(upload, small);
  assert.equal((await act('POST', 'shop-add', { ...details, prints: { '16x20': 9000 } }, auth)).status, 400, '2900 x 2300 is too small for 16 x 20 (needs 2400 x 3000)');
  assert.equal((await act('POST', 'shop-add', { ...details, download: 5 }, auth)).status, 400, 'price too low');
  assert.equal((await act('POST', 'shop-add', { ...details, download: null, prints: {} }, auth)).status, 400, 'nothing to sell');
  const res = await act('POST', 'shop-add', details, auth);
  assert.equal(res.status, 200);
  const added = stored().items.find((i) => i.id === started.id);
  assert.deepEqual([added.width, added.height, added.download, added.prints], [2900, 2300, 2500, { '8x10': 3500 }]);
  assert.equal(bucket.has(`_private/shop/pending/${started.id}.json`), false);
  assert.ok([...bucket.keys()].some((k) => k.startsWith('_private/shop/history/')), 'the change is recorded');
  assert.equal((await act('POST', 'shop-add', { ...details, version: await current() }, auth)).status, 404, 'cannot be added twice');
});

test('a preview with camera data, the wrong type, or a renamed file is refused', async () => {
  const auth = await ownerAuth();
  const start = async (type, bytes) => {
    const s = await (await act('POST', 'shop-upload', { type, size: bytes.length }, auth)).json();
    await send(s.upload, bytes);
    return s.id;
  };
  const withPreview = async (id, bytes) => {
    const { upload } = await (await act('POST', 'shop-preview', { id, size: bytes.length }, auth)).json();
    await send(upload, bytes);
  };
  const add = async (id) => (await act('POST', 'shop-add', { id, title: 'X', download: 2500, version: await current() }, auth)).status;
  const exif = await start('image/jpeg', jpeg(2000, 2000));
  await withPreview(exif, jpeg(800, 800, { exif: true }));
  assert.equal(await add(exif), 400, 'camera data in the preview');
  const late = await start('image/jpeg', jpeg(2000, 2000));
  await withPreview(late, jpeg(800, 800, { exif: 'after' }));
  assert.equal(await add(late), 400, 'camera data after the frame header');
  const renamed = await start('image/jpeg', png(2000, 2000));
  await withPreview(renamed, jpeg(800, 800));
  assert.equal(await add(renamed), 400, 'a PNG sent as a JPEG');
  const fake = await start('image/png', new TextEncoder().encode('not an image at all, just text'));
  await withPreview(fake, jpeg(800, 800));
  assert.equal(await add(fake), 400);
  assert.equal((await act('POST', 'shop-upload', { type: 'image/svg+xml', size: 10 }, auth)).status, 400);
  assert.equal((await act('POST', 'shop-upload', { type: 'image/jpeg', size: 60e6 }, auth)).status, 400);
  assert.equal((await act('POST', 'shop-preview', { id: exif, size: 2e6 }, auth)).status, 400, 'preview too large');
  assert.equal((await act('POST', 'shop-preview', { id: '../../x', size: 10 }, auth)).status, 404);
});

test('selling from a client gallery: only that exact photo, copied, after a confirm', async () => {
  const auth = await ownerAuth();
  const code = 'abcdefgh2345';
  await writeJson(`galleries/${code}/meta.json`, { title: 'T', created: new Date().toISOString(), enabled: true, password: 'h' });
  bucket.set(`galleries/${code}/photos/IMG 1.jpg`, { body: jpeg(4000, 3000), etag: '"p"' });
  bucket.set(`galleries/${code}/photos/IMG 1.jpg.bak`, { body: jpeg(10, 10), etag: '"q"' });
  bucket.set('galleries/zzzzzzzzzzzz/photos/IMG 2.jpg', { body: jpeg(10, 10), etag: '"r"' });
  const sell = (data) => act('POST', 'shop-from-gallery', { confirmed: true, ...data }, auth);
  assert.equal((await sell({ gallery: code, photo: 'IMG 1.jpg', confirmed: false })).status, 400);
  assert.equal((await sell({ gallery: '../galleries/zzzzzzzzzzzz', photo: 'IMG 2.jpg' })).status, 404);
  assert.equal((await sell({ gallery: code, photo: '../../zzzzzzzzzzzz/photos/IMG 2.jpg' })).status, 404);
  assert.equal((await sell({ gallery: code, photo: 'meta.json' })).status, 404);
  assert.equal((await sell({ gallery: code, photo: 'IMG' })).status, 404, 'a prefix of a name is not that photo');
  assert.equal((await sell({ gallery: 'zzzzzzzzzzzz', photo: 'IMG 2.jpg' })).status, 404, 'no such gallery (no meta.json)');
  const res = await sell({ gallery: code, photo: 'IMG 1.jpg' });
  assert.equal(res.status, 200);
  const { id, source } = await res.json();
  assert.match(source, new RegExp(`/bucket/shop/${id}\\.jpg\\?`));
  assert.deepEqual(bucket.get(`shop/${id}.jpg`).body, jpeg(4000, 3000));
  assert.ok(bucket.has(`galleries/${code}/photos/IMG 1.jpg`), 'the gallery photo stays where it is');
  const small = jpeg(1600, 1200);
  const { upload } = await (await act('POST', 'shop-preview', { id, size: small.length }, auth)).json();
  await send(upload, small);
  assert.equal((await act('POST', 'shop-add', { id, title: 'Family', download: null, prints: { '11x14': 6000 }, version: await current() }, auth)).status, 200);
  const photos = await (await act('GET', 'shop-photos', null, auth, { query: `?gallery=${code}` })).json();
  assert.deepEqual(photos.photos.map((p) => p.name), ['IMG 1.jpg', 'IMG 1.jpg.bak']);
  assert.equal((await act('GET', 'shop-photos', null, auth, { query: '?gallery=..%2F' })).status, 404);
});

test('a price change is shown old and new, and saved only once confirmed', async () => {
  const auth = await ownerAuth();
  const change = { id: A, title: 'Evening light', alt: 'Sunset', download: 3000, prints: { '8x10': 3500 }, version: await current() };
  const asked = await act('POST', 'shop-update', change, auth);
  assert.equal(asked.status, 409);
  const { changes } = await asked.json();
  assert.deepEqual(changes, [{ what: 'Download', old: '$25.00', new: '$30.00' }, { what: '11 × 14 in, Matte', old: '$55.00', new: 'not offered' }]);
  assert.equal(stored().items[0].download, 2500, 'nothing saved yet');
  assert.equal((await act('POST', 'shop-update', { ...change, confirmPrices: [changes[0]] }, auth)).status, 409, 'a partial confirm is not enough');
  assert.equal((await act('POST', 'shop-update', { ...change, confirmPrices: changes }, auth)).status, 200);
  assert.equal(stored().items[0].download, 3000);
  const history = [...bucket].filter(([k]) => k.startsWith('_private/shop/history/')).map(([, v]) => JSON.parse(v.body));
  assert.equal(history.at(-1).before.items[0].download, 2500);
  assert.equal(history.at(-1).after.items[0].download, 3000);
  assert.equal((await act('POST', 'shop-update', { ...change, alt: 'Only words', confirmPrices: undefined, version: await current() }, auth)).status, 200, 'no price change: no question');
});

test('two saves from the same starting point: only the first counts', async () => {
  const auth = await ownerAuth();
  const v = await current();
  assert.equal((await act('POST', 'shop-open', { open: false, version: v }, auth)).status, 200);
  const late = await act('POST', 'shop-open', { open: true, version: v }, auth);
  assert.equal(late.status, 409);
  assert.match((await late.json()).error, /another tab/);
  assert.equal(stored().open, false);
  const history = [...bucket.keys()].filter((k) => k.startsWith('_private/shop/history/'));
  assert.equal(history.length, 1, 'the refused save leaves no history entry');
});

test('a change whose history cannot be written is not made at all', async () => {
  const auth = await ownerAuth();
  const before = bucket.get(CATALOG).body;
  failPut = /^_private\/shop\/history\//;
  const res = await act('POST', 'shop-update', { id: A, title: 'Evening light', alt: 'Sunset', download: 3000, prints: { '8x10': 3500, '11x14': 5500 }, version: await current(), confirmPrices: [{ what: 'Download', old: '$25.00', new: '$30.00' }] }, auth);
  assert.equal(res.status, 500);
  assert.equal(bucket.get(CATALOG).body, before, 'the catalog is unchanged');
  failPut = /^_private\/shop\/catalog\.json$/;
  assert.equal((await act('POST', 'shop-open', { open: false, version: await current() }, auth)).status, 500);
  assert.equal(bucket.get(CATALOG).body, before);
  assert.equal([...bucket.keys()].filter((k) => k.startsWith('_private/shop/history/')).length, 0, 'the record of the failed save is taken back');
});

test('a copy never replaces a file that already exists', async () => {
  bucket.set('galleries/abcdefgh2345/photos/new.jpg', { body: jpeg(10, 10), etag: '"n"' });
  bucket.set(`shop/${A}.jpg`, { body: jpeg(4000, 3000), etag: '"a"' });
  await assert.rejects(copy('galleries/abcdefgh2345/photos/new.jpg', `shop/${A}.jpg`), /target exists/);
  assert.deepEqual(bucket.get(`shop/${A}.jpg`).body, jpeg(4000, 3000), 'the photo paid orders point to is untouched');
  await copy('galleries/abcdefgh2345/photos/new.jpg', 'shop/cccccccccccc.jpg');
  assert.deepEqual(bucket.get('shop/cccccccccccc.jpg').body, jpeg(10, 10));
});

test('stop selling: off the shop at once, but a paid order still gets its photo', async () => {
  const auth = await ownerAuth();
  bucket.set(fileA, { body: 'jpeg', etag: '"f"' });
  bucket.set(`shop-previews/${A}.jpg`, { body: 'jpeg', etag: '"g"' });
  await buy({ item: A, kind: 'download' });
  const id = lastSession();
  paid(id);
  assert.equal((await act('POST', 'shop-remove', { id: A, version: await current() }, auth)).status, 200);
  assert.equal(stored().items.some((i) => i.id === A), false);
  assert.equal(bucket.has(`shop-previews/${A}.jpg`), false, 'preview gone');
  assert.equal((await buy({ item: A, kind: 'download' })).status, 404, 'nobody new can buy it');
  assert.equal((await order(post({ order: id }), PREVIEW)).status, 200, 'the buyer still downloads it');
  // Tidying keeps the file for KEEP_DAYS, then deletes it.
  const c = stored();
  assert.equal((await tidy(c, Date.now() + 5 * 86400e3)).length, 1);
  assert.ok(bucket.has(fileA));
  assert.equal((await tidy(c, Date.now() + (KEEP_DAYS + 1) * 86400e3)).length, 0);
  assert.equal(bucket.has(fileA), false);
});

test('uploads that were never added are tidied away after a day; nothing in the shop is touched', async () => {
  const auth = await ownerAuth();
  const s = await (await act('POST', 'shop-upload', { type: 'image/jpeg', size: 10 }, auth)).json();
  await send(s.upload, jpeg(10, 10));
  bucket.set(fileA, { body: 'jpeg', etag: '"f"' });
  const c = stored();
  await tidy(c, Date.now() + 3600e3);
  assert.ok(bucket.has(`shop/${s.id}.jpg`), 'not yet');
  await tidy(c, Date.now() + 2 * 86400e3);
  assert.equal(bucket.has(`shop/${s.id}.jpg`), false);
  assert.equal(bucket.has(`_private/shop/pending/${s.id}.json`), false);
  assert.ok(bucket.has(fileA));
});

test('client gallery print prices and shipping are set by the owner, with the same confirm', async () => {
  const auth = await ownerAuth();
  const data = { galleryPrints: { '8x10': 3200, '11x14': 5000 }, printShipping: 900, version: await current() };
  const asked = await act('POST', 'shop-settings', data, auth);
  assert.equal(asked.status, 409);
  const { changes } = await asked.json();
  assert.deepEqual(changes.map((c) => c.what), ['8 × 10 in, Matte', '11 × 14 in, Matte', 'Shipping']);
  assert.equal((await act('POST', 'shop-settings', { ...data, confirmPrices: changes }, auth)).status, 200);
  const shown = publicCatalog(stored());
  assert.deepEqual(shown.galleryPrints.map((p) => p.price), [3200, 5000]);
  assert.equal(shown.printShipping, 900);
  assert.equal((await act('POST', 'shop-settings', { ...data, galleryPrints: { poster: 100 }, version: await current() }, auth)).status, 400);
});

test('Stripe helpers: nested form fields and signature parsing', () => {
  assert.equal(form({ a: [{ b: 1 }], c: { d: 'x y' }, e: undefined }).toString(), 'a%5B0%5D%5Bb%5D=1&c%5Bd%5D=x+y');
  assert.equal(verifyEvent('{}', 'nonsense'), null);
  assert.equal(verifyEvent('{}', 't=1,v1=zz'), null);
});

test('opening the shop saves on real storage: replies uncompressed, only strong tags, every refusal logged', async () => {
  const auth = await ownerAuth();
  const logged = [];
  const warn = console.warn;
  console.warn = (line) => logged.push(line);
  try {
    // The fake storage gives a weak tag to any reply that may be compressed, as Cloudflare does: this passes only uncompressed.
    assert.equal((await act('POST', 'shop-open', { open: false, version: await current() }, auth)).status, 200);
    assert.equal(stored().open, false);
    assert.deepEqual(logged, []);

    // A page with an older copy: refused by the version check, and the log says so.
    const old = await act('POST', 'shop-open', { open: true, version: (await current()) - 1 }, auth);
    assert.equal(old.status, 409);
    assert.match(logged.pop(), /^shop save refused \(409\): version check/);

    // Storage still hands back a weak tag: it is never sent, nothing changes, and the log names it.
    alwaysWeak = true;
    const before = bucket.get(CATALOG).etag;
    const res = await act('POST', 'shop-open', { open: true, version: await current() }, auth);
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'This changed in another tab or window. Reload the page and try again.');
    assert.equal(bucket.get(CATALOG).etag, before);
    assert.equal(stored().open, false);
    assert.deepEqual(logged, ['storage save refused: the stored tag was weak', 'shop save refused (409): storage check (stored tag weak)']);
    assert.ok(logged.every((line) => !/[a-z2-9]{12}|_private|bucket|"/.test(line)), 'no keys, ids or tags in the log');
  } finally {
    console.warn = warn;
  }
});
