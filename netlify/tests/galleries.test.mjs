// Run with: npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { presign } from '../lib/sigv4.mjs';
import { startSession, version } from '../lib/auth.mjs';
import { closesAt, extendedTo, isClosed, newCode, isCode, safeName, uploadKey } from '../lib/gallery.mjs';
import { attachment, parseList } from '../lib/store.mjs';
import login from '../functions/gallery-login.mjs';
import logout from '../functions/gallery-logout.mjs';
import photos from '../functions/gallery-photos.mjs';
import adminLogin from '../functions/admin-login.mjs';
import admin from '../functions/admin.mjs';
import review from '../functions/gallery-review.mjs';
import { cleanReview } from '../lib/reviews.mjs';

Object.assign(process.env, {
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', R2_BUCKET: 'bucket', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'key',
  GALLERY_ADMIN_PASSWORD: 'admin-password-for-tests', GALLERY_SECRET: 'x'.repeat(40),
});

// A pretend R2 bucket behind fetch, including "write only if unchanged".
const bucket = new Map();
let tag = 0;
beforeEach(() => bucket.clear());
globalThis.fetch = async (url, { method, body, headers = {} } = {}) => {
  const u = new URL(url);
  const key = decodeURIComponent(u.pathname.replace(/^\/bucket\/?/, ''));
  const found = bucket.get(key);
  if (method === 'PUT') {
    if (headers['if-none-match'] === '*' && found) return new Response('', { status: 412 });
    if (headers['if-match'] && headers['if-match'] !== found?.etag) return new Response('', { status: 412 });
    bucket.set(key, { body, etag: `"${++tag}"` });
  } else if (method === 'DELETE') bucket.delete(key);
  else if (u.searchParams.has('list-type')) {
    const xml = [...bucket].filter(([k]) => k.startsWith(u.searchParams.get('prefix')))
      .map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.body.length}</Size></Contents>`).join('');
    return new Response(`<r>${xml}</r>`);
  } else if (!found) return new Response('', { status: 404 });
  // Like Cloudflare: a reply it compresses carries a weak tag, which R2's If-Match never matches.
  else return new Response(found.body, { headers: { etag: headers['accept-encoding'] === 'identity' ? found.etag : `W/${found.etag}` } });
  return new Response('');
};

const SITE = 'https://site.test';
const req = (method, data, { cookie, csrf, origin = SITE } = {}) => new Request(`${SITE}/api/x`, {
  method,
  body: data && JSON.stringify(data),
  headers: { ...(method !== 'GET' && origin && { origin }), ...(cookie && { cookie }), ...(csrf && { 'x-csrf': csrf }) },
});
const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];
const signIn = (gallery, password, ip = '10.0.0.1') => login(req('POST', { gallery, password }), { ip });
const see = (cookie) => photos(req('GET', null, { cookie }));
const act = (method, action, data, auth) => admin(req(method, data, auth), { params: { action } });

async function owner() {
  const res = await adminLogin(req('POST', { password: 'admin-password-for-tests' }), { ip: '10.9.9.9' });
  const auth = { cookie: cookieOf(res) };
  auth.csrf = (await (await act('GET', 'galleries', null, auth)).json()).csrf;
  return auth;
}

async function makeGallery(auth, password, photo) {
  const { gallery } = await (await act('POST', 'galleries', { title: 'Sample Gallery', password }, auth)).json();
  const files = [
    { name: photo, type: 'image/jpeg', kind: 'photo', size: 4 },
    { name: photo, type: 'image/jpeg', kind: 'thumb', size: 4 },
    { name: 'all.zip', type: 'application/zip', kind: 'zip', size: 4 },
  ];
  const { uploads } = await (await act('POST', 'uploads', { gallery, files }, auth)).json();
  for (const u of uploads) await fetch(u.url, { method: 'PUT', body: 'data' });
  return gallery;
}

test('presigned URL matches the worked example in the AWS documentation', () => {
  const url = presign({
    method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', region: 'us-east-1', expires: 86400,
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    now: new Date('2013-05-24T00:00:00Z'),
  });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

test('create, upload, sign in, list: links are short, exact and read-only', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a 1.jpg');
  const res = await signIn(gallery, 'blue-river-42');
  assert.deepEqual(await res.clone().json(), { title: 'Sample Gallery' }, 'no token in the reply');
  assert.match(res.headers.get('set-cookie'), /^__Host-gallery=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=7200$/);
  const listing = await see(cookieOf(res));
  assert.equal(listing.headers.get('cache-control'), 'no-store');
  const view = await listing.json();
  assert.equal(view.gallery, gallery, 'the page can check which gallery this is');
  assert.deepEqual(view.photos.map((p) => p.name), ['a 1.jpg']);
  assert.match(view.photos[0].thumbUrl, /thumbs\/a%201\.jpg\.jpg\?/);
  assert.match(view.photos[0].downloadUrl, /response-content-disposition=attachment/);
  assert.match(view.photos[0].downloadUrl, /X-Amz-Expires=600&/);
  assert.equal(view.zip.size, 4);

  const stored = [...bucket].map(([k, v]) => k + v.body).join();
  assert.ok(!stored.includes('blue-river-42'), 'password is not stored as typed');
  assert.ok(stored.includes('$argon2id$'));
  assert.ok(!stored.includes(cookieOf(res).split('=')[1]), 'session token is not stored as is');
});

test('one gallery can never reach another', async () => {
  const auth = await owner();
  const a = await makeGallery(auth, 'blue-river-42', 'mine.jpg');
  const b = await makeGallery(auth, 'green-hill-77', 'theirs.jpg');
  const cookie = cookieOf(await signIn(a, 'blue-river-42'));
  // Nothing the browser sends can choose the gallery.
  const sneaky = new Request(`${SITE}/api/gallery/photos?gallery=${b}&prefix=galleries/${b}/`, { headers: { cookie, 'x-gallery': b } });
  const text = await (await photos(sneaky)).text();
  assert.ok(text.includes('mine.jpg') && !text.includes('theirs.jpg') && !text.includes(b));
  for (const bad of [`${a}/../${b}`, `..%2F${b}`, '../_private', `${b}/`]) assert.equal((await signIn(bad, 'green-hill-77', bad)).status, 401, bad);
});

test('sessions end on sign out, password change, pause, expiry and delete', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  const open = async (password = 'blue-river-42') => cookieOf(await signIn(gallery, password));

  const first = await open();
  await logout(req('POST', null, { cookie: first }));
  assert.equal((await see(first)).status, 401, 'signed out, even if the cookie was copied');

  const second = await open();
  await act('POST', 'enabled', { gallery, enabled: false }, auth);
  assert.equal((await see(second)).status, 401, 'paused');
  assert.equal((await signIn(gallery, 'blue-river-42')).status, 401);
  await act('POST', 'enabled', { gallery, enabled: true }, auth);

  const meta = JSON.parse(bucket.get(`galleries/${gallery}/meta.json`).body);
  const session = async (ago) => (await startSession('client', gallery, version(meta.password), Date.now() - ago)).cookie.split(';')[0];
  assert.equal((await see(await session(0))).status, 200);
  const expired = await session(3 * 3600_000);
  const sessionFiles = () => [...bucket.keys()].filter((k) => k.startsWith('_private/sessions/')).length;
  const before = sessionFiles();
  assert.equal((await see(expired)).status, 401, 'expired');
  assert.equal(sessionFiles(), before - 1, 'an expired session is removed from storage');
  assert.equal((await see('__Host-gallery=made-up')).status, 401);

  const third = await open();
  await act('POST', 'password', { gallery, password: 'green-hill-77' }, auth);
  assert.equal((await see(third)).status, 401, 'password changed');

  const fourth = await open('green-hill-77');
  assert.equal((await (await act('POST', 'delete', { gallery }, auth)).json()).remaining, 0);
  assert.equal((await see(fourth)).status, 401);
  assert.ok(![...bucket.keys()].some((k) => k.startsWith('galleries/')));
});

test('owner actions need the owner: not anonymous, not a client, not another site', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  const client = cookieOf(await signIn(gallery, 'blue-river-42'));
  const asOwnerCookie = client.replace('__Host-gallery', '__Host-owner');
  for (const [method, action] of [['GET', 'galleries'], ['POST', 'galleries'], ['POST', 'uploads'], ['POST', 'password'], ['POST', 'enabled'], ['POST', 'delete']]) {
    for (const who of [{}, { cookie: client, csrf: auth.csrf }, { cookie: asOwnerCookie, csrf: auth.csrf }]) {
      assert.equal((await act(method, action, method === 'GET' ? null : { gallery }, who)).status, 401, `${method} ${action}`);
    }
  }
  assert.equal((await act('POST', 'delete', { gallery }, { cookie: auth.cookie })).status, 403, 'no anti-forgery token');
  assert.equal((await act('POST', 'delete', { gallery }, { ...auth, origin: 'https://evil.test' })).status, 403);
  assert.equal((await act('POST', 'delete', { gallery }, { ...auth, origin: null })).status, 403);
  assert.equal((await login(req('POST', { gallery, password: 'blue-river-42' }, { origin: 'https://evil.test' }), { ip: '1' })).status, 403);
});

test('uploads are one exact key, type and size, within limits', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  const upload = (file) => act('POST', 'uploads', { gallery, files: [file] }, auth);
  const { uploads: [u] } = await (await upload({ name: 'b.jpg', type: 'image/jpeg', kind: 'photo', size: 1234 })).json();
  assert.match(u.url, new RegExp(`/bucket/galleries/${gallery}/photos/b\\.jpg\\?`));
  assert.match(u.url, /X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost/);
  for (const bad of [{ size: 51e6 }, { size: 0 }, { size: '9' }, {}]) {
    assert.equal((await upload({ name: 'b.jpg', type: 'image/jpeg', kind: 'photo', ...bad })).status, 400);
  }
  for (let i = 0; i < 6; i++) bucket.set(`galleries/${gallery}/photos/big${i}.jpg`, { body: { length: 6e9 }, etag: '"0"' });
  assert.equal((await upload({ name: 'c.jpg', type: 'image/jpeg', kind: 'photo', size: 5 })).status, 400, 'gallery full');
});

test('wrong guesses are blocked, even all at once, without locking others out', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  const burst = await Promise.all(Array.from({ length: 12 }, () => signIn(gallery, 'guess', '6.6.6.6')));
  assert.ok(burst.filter((r) => r.status === 401).length <= 5);
  assert.ok(burst.some((r) => r.status === 429));
  const blocked = await signIn(gallery, 'blue-river-42', '6.6.6.6');
  assert.equal(blocked.status, 429, 'right password, still blocked');
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal((await signIn(gallery, 'blue-river-42', '7.7.7.7')).status, 200);
});

test('the owner sign-in is throttled too', async () => {
  const guess = () => adminLogin(req('POST', { password: 'nope' }), { ip: '5.5.5.5' });
  for (let i = 0; i < 5; i++) assert.equal((await guess()).status, 401);
  assert.equal((await guess()).status, 429);
});

test('file names, kinds and codes are restricted', () => {
  assert.equal(safeName('../../meta.json'), 'meta.json');
  assert.equal(safeName('..'), '');
  assert.equal(safeName('a"b\n.jpg'), 'a_b_.jpg');
  assert.equal(uploadKey('c', { name: 'x.html', type: 'text/html', kind: 'photo', size: 1 }), null);
  assert.equal(uploadKey('c', { name: 'x.jpg', type: 'image/jpeg', kind: '__proto__', size: 1 }), null);
  assert.ok(!isCode('../x') && !isCode('_private'));
  assert.match(newCode(), /^[a-z2-9]{12}$/);
});

test('storage listing is read, including the next page marker', () => {
  const r = parseList('<r><Contents><Key>a&amp;b</Key><Size>3</Size></Contents><NextContinuationToken>t=</NextContinuationToken></r>');
  assert.deepEqual(r, { items: [{ key: 'a&b', size: 3 }], next: 't=' });
});

test('a wrong account ID is refused before any request is made', async () => {
  const good = process.env.R2_ACCOUNT_ID;
  process.env.R2_ACCOUNT_ID = 'cfat_pasted_the_wrong_thing';
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => assert.fail('no request should be made');
  try {
    assert.equal((await signIn('abcdefghjkmn', 'x')).status, 500);
  } finally {
    globalThis.fetch = realFetch;
    process.env.R2_ACCOUNT_ID = good;
  }
});

test('download names keep accents for browsers that understand them, and stay safe for the rest', () => {
  assert.equal(attachment('café.jpg'), `attachment; filename="cafe.jpg"; filename*=UTF-8''caf%C3%A9.jpg`);
  assert.equal(attachment("Smith's (1).jpg"), `attachment; filename="Smith's (1).jpg"; filename*=UTF-8''Smith%27s%20%281%29.jpg`);
  assert.equal(attachment('写真.jpg'), `attachment; filename="__.jpg"; filename*=UTF-8''%E5%86%99%E7%9C%9F.jpg`);
});

const DAY = 86_400_000;
const metaOf = (gallery) => JSON.parse(bucket.get(`galleries/${gallery}/meta.json`).body);
const setMeta = (gallery, change) => bucket.set(`galleries/${gallery}/meta.json`, { body: JSON.stringify({ ...metaOf(gallery), ...change }), etag: '"t"' });

test('a gallery closes 30 days after it is made; older galleries count from their creation date', () => {
  const created = '2026-01-01T00:00:00.000Z';
  assert.equal(closesAt({ created }), '2026-01-31T00:00:00.000Z');
  assert.equal(isClosed({ created }, Date.parse(created) + 29 * DAY), false);
  assert.equal(isClosed({ created }, Date.parse(created) + 30 * DAY), true);
  assert.equal(closesAt({ created, expires: '2026-03-01T00:00:00.000Z' }), '2026-03-01T00:00:00.000Z');
  assert.equal(isClosed({ created, expires: 'not a date' }), true, 'a broken date counts as closed');
  assert.equal(closesAt({ created, expires: 'not a date' }), null);
  assert.equal(isClosed({}), true, 'no dates at all counts as closed');
  assert.equal(extendedTo({ expires: 'not a date' }, Date.parse('2026-05-01T00:00:00Z')), '2026-05-15T00:00:00.000Z', 'a broken date extends from now');
  assert.equal(extendedTo({}, Date.parse('2026-05-01T00:00:00Z')), '2026-05-15T00:00:00.000Z');
  // Extending adds 14 days to the closing date while open, and to now once closed.
  assert.equal(extendedTo({ created }, Date.parse('2026-01-20T00:00:00Z')), '2026-02-14T00:00:00.000Z');
  assert.equal(extendedTo({ created }, Date.parse('2026-02-10T00:00:00Z')), '2026-02-24T00:00:00.000Z');
});

test('a closed gallery: the right password gets the closed message, anything else the usual one', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  const meta = metaOf(gallery);
  assert.equal(Date.parse(meta.expires) - Date.parse(meta.created), 30 * DAY, 'new galleries store their closing date');
  const cookie = cookieOf(await signIn(gallery, 'blue-river-42'));
  assert.equal((await see(cookie)).status, 200);

  setMeta(gallery, { expires: new Date(Date.now() - 1000).toISOString() });
  const listing = await see(cookie);
  assert.equal(listing.status, 401, 'a signed-in client loses access at the closing time');
  assert.match((await listing.json()).error, /has closed/);
  const right = await signIn(gallery, 'blue-river-42', '10.0.0.2');
  assert.equal(right.status, 403);
  assert.match((await right.json()).error, /has closed/);
  assert.equal(right.headers.get('set-cookie'), null, 'no session for a closed gallery');
  for (const [code, password] of [[gallery, 'wrong-password-1'], ['nosuchgallery', 'blue-river-42']]) {
    const res = await signIn(code, password, '10.0.0.3');
    assert.equal(res.status, 401);
    assert.doesNotMatch((await res.json()).error, /closed/, 'nobody without the password learns it is closed');
  }

  const listed = (await (await act('GET', 'galleries', null, auth)).json()).galleries[0];
  assert.equal(listed.closed, true);
  assert.equal(listed.closes, metaOf(gallery).expires);
});

test('only the owner can extend, and extending reopens a closed gallery', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  setMeta(gallery, { expires: new Date(Date.now() - DAY).toISOString() });

  const client = (await startSession('client', gallery, version(metaOf(gallery).password))).cookie.split(';')[0];
  for (const who of [{}, { cookie: client }, { cookie: auth.cookie }, { cookie: auth.cookie, csrf: auth.csrf, origin: 'https://evil.test' }]) {
    assert.notEqual((await act('POST', 'extend', { gallery }, who)).status, 200);
  }
  assert.equal(isClosed(metaOf(gallery)), true, 'refused requests changed nothing');

  const before = Date.now();
  const { closes } = await (await act('POST', 'extend', { gallery }, auth)).json();
  assert.ok(Date.parse(closes) >= before + 14 * DAY && Date.parse(closes) <= Date.now() + 14 * DAY);
  assert.equal(metaOf(gallery).expires, closes);
  assert.equal((await signIn(gallery, 'blue-river-42', '10.0.0.4')).status, 200, 'open again');
  assert.equal((await act('POST', 'extend', { gallery: 'nosuchgallery' }, auth)).status, 404);
});

test('broken or missing dates: the gallery stays closed and the owner can still list and extend it', async () => {
  const auth = await owner();
  for (const [i, change] of [{ expires: 'not a date' }, { expires: undefined, created: undefined }, { expires: undefined, created: 'garbage' }].entries()) {
    const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
    setMeta(gallery, change);
    const ip = `10.1.0.${i}`;
    assert.equal((await signIn(gallery, 'blue-river-42', ip)).status, 403, 'closed, not a server error');
    const list = await act('GET', 'galleries', null, auth);
    assert.equal(list.status, 200);
    assert.equal((await list.json()).galleries.find((g) => g.gallery === gallery).closed, true);
    const res = await act('POST', 'extend', { gallery }, auth);
    assert.equal(res.status, 200);
    assert.ok(Date.parse((await res.json()).closes) > Date.now() + 13 * DAY);
    assert.equal((await signIn(gallery, 'blue-river-42', ip)).status, 200, 'open again');
  }
});

const send = (gallery, text, cookie) => review(req('POST', { gallery, text }, { cookie }));
const reviewKeys = () => [...bucket.keys()].filter((k) => k.startsWith('_private/reviews/'));
const readReviews = async (auth) => (await (await act('GET', 'reviews', null, auth)).json()).reviews;

test('a client review reaches the owner only, and outlives the gallery', async () => {
  const auth = await owner();
  const a = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  const b = await makeGallery(auth, 'green-hill-77', 'b.jpg');
  const cookie = cookieOf(await signIn(a, 'blue-river-42'));
  const text = '<img src=x onerror=alert(1)>\nLovely photos, café!';
  // Another tab may have signed in to a different gallery: refused, never saved under either one.
  for (const other of [b, undefined, '', [a]]) assert.equal((await send(other, text, cookie)).status, 401);
  assert.deepEqual(reviewKeys(), []);
  assert.equal((await send(a, text, cookie)).status, 200);
  assert.deepEqual(reviewKeys(), [`_private/reviews/${a}/1`]);
  assert.ok(!(await (await see(cookie)).text()).includes('Lovely'), 'clients never get reviews back');

  for (const who of [{}, { cookie }]) assert.equal((await act('GET', 'reviews', null, who)).status, 401);
  const [found] = await readReviews(auth);
  assert.equal(found.text, text, 'kept as written; the page shows it as plain text');
  assert.equal(found.title, 'Sample Gallery');

  await act('POST', 'delete', { gallery: a }, auth);
  assert.equal((await readReviews(auth)).length, 1, 'still there after the gallery is deleted');

  for (const who of [{}, { cookie }, { cookie: auth.cookie }]) assert.notEqual((await act('POST', 'review-delete', { id: found.id }, who)).status, 200);
  for (const id of ['../sessions/x', `${a}/6`, `${a}/1/..`, '', null, { a: 1 }]) assert.equal((await act('POST', 'review-delete', { id }, auth)).status, 400);
  assert.equal(reviewKeys().length, 1, 'refused requests removed nothing');
  assert.equal((await act('POST', 'review-delete', { id: found.id }, auth)).status, 200);
  assert.deepEqual(await readReviews(auth), []);
});

test('reviews need an open gallery, our own page, and sensible text', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  const cookie = cookieOf(await signIn(gallery, 'blue-river-42'));
  assert.equal((await send(gallery, 'hello')).status, 401, 'not signed in');
  assert.equal((await send(gallery, 'hello', auth.cookie)).status, 401, 'the owner is not a client');
  assert.equal((await review(req('POST', { gallery, text: 'hello' }, { cookie, origin: 'https://evil.test' }))).status, 403);
  for (const bad of ['', '  \n ', undefined, 5, ['x'], 'x'.repeat(1001)]) assert.equal((await send(gallery, bad, cookie)).status, 400);
  await act('POST', 'enabled', { gallery, enabled: false }, auth);
  assert.equal((await send(gallery, 'hello', cookie)).status, 401, 'paused');
  await act('POST', 'enabled', { gallery, enabled: true }, auth);
  setMeta(gallery, { expires: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await send(gallery, 'hello', cookie)).status, 401, 'closed');
  assert.deepEqual(reviewKeys(), []);
  assert.equal(cleanReview(' a\r\nb\u0000\u0007\u202ec '), 'a\nbc', 'line breaks stay, hidden control marks go');
  for (const mark of '\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069') {
    assert.equal(cleanReview(`a${mark}b`), 'ab', `U+${mark.codePointAt(0).toString(16)} can reorder text`);
  }
  assert.equal(cleanReview('שלום café 👨‍👩‍👧'), 'שלום café 👨‍👩‍👧', 'other languages and emoji are kept');
});

test('a gallery holds at most 5 reviews, even when many are sent at once', async () => {
  const auth = await owner();
  const gallery = await makeGallery(auth, 'blue-river-42', 'a.jpg');
  const cookie = cookieOf(await signIn(gallery, 'blue-river-42'));
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => send(gallery, `review ${i}`, cookie)));
  assert.equal(results.filter((r) => r.status === 200).length, 5);
  assert.equal(reviewKeys().length, 5);
  assert.equal(new Set((await readReviews(auth)).map((r) => r.text)).size, 5, 'none overwrote another');
  assert.equal((await send(gallery, 'one more', cookie)).status, 409);
});
