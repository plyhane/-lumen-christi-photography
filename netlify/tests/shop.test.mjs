// Run with: npm test. Stripe, Printful and the R2 bucket are all pretend, behind fetch.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import shop from '../../content/shop.json' with { type: 'json' };
import { startSession, version } from '../lib/auth.mjs';
import { catalog, orderId } from '../lib/shop.mjs';
import { form, secretKey, verifyEvent } from '../lib/stripe.mjs';
import { writeJson } from '../lib/store.mjs';
import checkout from '../functions/shop-checkout.mjs';
import galleryPrint from '../functions/gallery-print.mjs';
import order from '../functions/shop-order.mjs';
import webhook from '../functions/stripe-webhook.mjs';

Object.assign(process.env, {
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', R2_BUCKET: 'bucket', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'key',
  GALLERY_SECRET: 'x'.repeat(40), STRIPE_SECRET_KEY: 'sk_test_' + 'a'.repeat(24), STRIPE_WEBHOOK_SECRET: 'whsec_test', PRINTFUL_API_TOKEN: 'pf-token',
});
const sample = structuredClone(shop);
const PREVIEW = { deploy: { context: 'deploy-preview' } };
const LIVE = { deploy: { context: 'production' } };

const bucket = new Map();
let tag = 0, sessions = new Map(), stripeCalls = [], printful = [], printfulFails = 0;
beforeEach(() => {
  bucket.clear(); sessions = new Map(); stripeCalls = []; printful = []; printfulFails = 0;
  Object.assign(shop, structuredClone(sample), { open: true });
  shop.printSizes[0].printfulVariant = 4463;
  process.env.STRIPE_SECRET_KEY = 'sk_test_' + 'a'.repeat(24);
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
    if (headers['if-none-match'] === '*' && found) return new Response('', { status: 412 });
    if (headers['if-match'] && headers['if-match'] !== found?.etag) return new Response('', { status: 412 });
    bucket.set(key, { body, etag: `"${++tag}"` });
  } else if (method === 'DELETE') bucket.delete(key);
  else if (u.searchParams.has('list-type')) {
    const xml = [...bucket].filter(([k]) => k.startsWith(u.searchParams.get('prefix'))).map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.body.length}</Size></Contents>`).join('');
    return new Response(`<r>${xml}</r>`);
  } else if (!found) return new Response('', { status: 404 });
  else return new Response(found.body, { headers: { etag: found.etag } });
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

test('the price list is checked before anything is sold', () => {
  assert.doesNotThrow(() => catalog(sample));
  for (const broken of [
    { ...sample, items: [{ ...sample.items[0], price: 2.5 }] },
    { ...sample, items: [{ ...sample.items[0], file: '../galleries/x/photos/a.jpg' }] },
    { ...sample, items: [sample.items[0], sample.items[0]] },
    { ...sample, printSizes: [{ ...sample.printSizes[0], printfulVariant: -1 }] },
    { ...sample, open: 'yes' },
  ]) assert.throws(() => catalog(broken), /not valid/);
});

test('the sample shop sells nothing', async () => {
  shop.open = false;
  const res = await buy({ item: 'evening-light', kind: 'download' });
  assert.equal(res.status, 503);
  assert.equal(stripeCalls.length, 0);
});

test('the price comes from the list, never from the browser', async () => {
  const res = await buy({ item: 'evening-light', kind: 'download', price: 1, amount: 1, file: 'galleries/x/photos/a.jpg' });
  assert.equal(res.status, 200);
  assert.match((await res.json()).url, /^https:\/\/checkout\.stripe\.com\//);
  const sent = stripeCalls[0].body;
  assert.equal(sent.get('line_items[0][price_data][unit_amount]'), '2500');
  assert.equal(sent.get('metadata[file]'), 'shop/evening-light.jpg');
  assert.equal(sent.get('success_url'), `${SITE}/shop-order.html?order={CHECKOUT_SESSION_ID}`);
  assert.equal(sent.get('shipping_address_collection[allowed_countries][0]'), null);
  assert.equal(stripeCalls[0].headers['stripe-version'], '2024-06-20');
});

test('prints: only sizes linked to Printful, only photos marked for print, US shipping added', async () => {
  assert.equal((await buy({ item: 'evening-light', kind: 'print', size: '11x14' })).status, 400, 'size not linked to Printful yet');
  assert.equal((await buy({ item: 'little-wonders', kind: 'print', size: '8x10' })).status, 400, 'photo not for print');
  assert.equal((await buy({ item: 'nope', kind: 'download' })).status, 404);
  assert.equal((await buy({ item: 'evening-light', kind: 'print', size: '8x10' })).status, 200);
  const sent = stripeCalls[0].body;
  assert.equal(sent.get('line_items[0][price_data][unit_amount]'), '3500');
  assert.equal(sent.get('shipping_address_collection[allowed_countries][0]'), 'US');
  assert.equal(sent.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '800');
  assert.equal(sent.get('metadata[variant]'), '4463');
});

test('a live Stripe key works only on the live site', async () => {
  process.env.STRIPE_SECRET_KEY = 'sk_live_' + 'a'.repeat(24);
  assert.throws(() => secretKey(PREVIEW), /live Stripe key refused/);
  assert.throws(() => secretKey({}), /live Stripe key refused/);
  assert.equal((await buy({ item: 'evening-light', kind: 'download' }, PREVIEW)).status, 500);
  assert.equal(stripeCalls.length, 0);
  assert.equal((await buy({ item: 'evening-light', kind: 'download' }, LIVE)).status, 200);
});

test('changes from other websites are refused', async () => {
  assert.equal((await checkout(post({ item: 'evening-light', kind: 'download' }, { origin: 'https://evil.test' }), PREVIEW)).status, 403);
});

test('downloads: only for a paid order, a set number of times, then never', async () => {
  await buy({ item: 'evening-light', kind: 'download' });
  const id = lastSession();
  assert.equal((await order(get('order=' + id), PREVIEW)).status, 404, 'not paid yet');
  assert.equal((await order(get('order=../../x'), PREVIEW)).status, 404);
  paid(id);
  const info = await (await order(get('order=' + id), PREVIEW)).json();
  assert.deepEqual([info.kind, info.title, info.left], ['download', 'Evening light', 5]);
  assert.equal((await order(post({ order: id }), PREVIEW)).status, 503, 'file not uploaded yet');
  bucket.set('shop/evening-light.jpg', { body: 'jpeg', etag: '"f"' });
  for (let left = 4; left >= 0; left--) {
    const res = await order(post({ order: id }), PREVIEW);
    const out = await res.json();
    assert.equal(out.left, left);
    assert.match(out.url, /shop\/evening-light\.jpg\?.*response-content-disposition=attachment.*Evening%20light\.jpg/);
    assert.match(out.url, /X-Amz-Expires=600/);
  }
  assert.equal((await order(post({ order: id }), PREVIEW)).status, 410);
});

test('downloads stop after the set number of days', async () => {
  await buy({ item: 'evening-light', kind: 'download' });
  const id = lastSession();
  paid(id, { created: Math.floor(Date.now() / 1000) - 8 * 86400 });
  bucket.set('shop/evening-light.jpg', { body: 'jpeg', etag: '"f"' });
  assert.equal((await order(post({ order: id }), PREVIEW)).status, 410);
});

test('a print order never gives out a download', async () => {
  await buy({ item: 'evening-light', kind: 'print', size: '8x10' });
  const id = lastSession();
  paid(id);
  bucket.set('shop/evening-light.jpg', { body: 'jpeg', etag: '"f"' });
  const out = await (await order(post({ order: id }), PREVIEW)).json();
  assert.deepEqual(out, { kind: 'print', title: 'Evening light' });
});

test('webhook: signature checked; a paid print becomes ONE draft order in Printful', async () => {
  await buy({ item: 'evening-light', kind: 'print', size: '8x10' });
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
  assert.match(sent.items[0].files[0].url, /shop\/evening-light\.jpg\?.*X-Amz-Expires=604800/);
  assert.deepEqual(sent.recipient, { name: 'A Buyer', address1: '1 Main St', city: 'Skiatook', state_code: 'OK', country_code: 'US', zip: '74070', email: 'buyer@example.com' });
  assert.equal(printful[0].headers.authorization, 'Bearer pf-token');
});

test('webhook: if Printful fails, Stripe\'s next try sends it', async () => {
  await buy({ item: 'evening-light', kind: 'print', size: '8x10' });
  const id = lastSession();
  paid(id, { shipping_details: SHIP });
  printfulFails = 1;
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 500);
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 200);
  assert.equal(printful.length, 1);
});

test('webhook: downloads and other events send nothing to Printful', async () => {
  await buy({ item: 'evening-light', kind: 'download' });
  const id = lastSession();
  paid(id);
  assert.equal((await webhook(signed(completed(id)), PREVIEW)).status, 200);
  assert.equal((await webhook(signed({ type: 'charge.refunded', data: { object: { id } } }), PREVIEW)).status, 200);
  assert.equal(printful.length, 0);
});

test('gallery prints: only a signed-in client, only their own photo, price from the list', async () => {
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
  shop.open = false;
  assert.equal((await ask({ gallery: code, photo: 'IMG_1.jpg', size: '8x10' })).status, 503);
  shop.open = true;
  const res = await ask({ gallery: code, photo: 'IMG_1.jpg', size: '8x10', price: 1 });
  assert.equal(res.status, 200);
  const sent = stripeCalls[0].body;
  assert.equal(sent.get('line_items[0][price_data][unit_amount]'), '3500');
  assert.equal(sent.get('metadata[file]'), `galleries/${code}/photos/IMG_1.jpg`);
  assert.equal(sent.get('cancel_url'), `${SITE}/galleries.html?g=${code}`);
});

test('Stripe helpers: nested form fields and signature parsing', () => {
  assert.equal(form({ a: [{ b: 1 }], c: { d: 'x y' }, e: undefined }).toString(), 'a%5B0%5D%5Bb%5D=1&c%5Bd%5D=x+y');
  assert.equal(verifyEvent('{}', 'nonsense'), null);
  assert.equal(verifyEvent('{}', 't=1,v1=zz'), null);
});
