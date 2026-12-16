// Run with: node --test netlify/tests/*.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { presign } from '../lib/sigv4.mjs';
import { makeToken, readToken } from '../lib/auth.mjs';
import { newCode, isCode, safeName, uploadKey } from '../lib/gallery.mjs';
import { parseList } from '../lib/store.mjs';
import login from '../functions/gallery-login.mjs';
import photos from '../functions/gallery-photos.mjs';
import adminLogin from '../functions/admin-login.mjs';
import admin from '../functions/admin.mjs';

Object.assign(process.env, {
  R2_ACCOUNT_ID: 'acct', R2_BUCKET: 'bucket', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'key',
  GALLERY_ADMIN_PASSWORD: 'admin-password-for-tests', GALLERY_SECRET: 'x'.repeat(40),
});

// A pretend R2 bucket behind fetch.
const bucket = new Map();
beforeEach(() => bucket.clear());
globalThis.fetch = async (url, { method, body } = {}) => {
  const u = new URL(url);
  const key = decodeURIComponent(u.pathname.replace(/^\/bucket\/?/, ''));
  if (method === 'PUT') bucket.set(key, body);
  else if (method === 'DELETE') bucket.delete(key);
  else if (u.searchParams.has('list-type')) {
    const xml = [...bucket].filter(([k]) => k.startsWith(u.searchParams.get('prefix')))
      .map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.length}</Size></Contents>`).join('');
    return new Response(`<r>${xml}</r>`);
  } else if (!bucket.has(key)) return new Response('', { status: 404 });
  else return new Response(bucket.get(key));
  return new Response('');
};

const req = (method, data, token) => new Request('https://site.test/x', {
  method, body: data && JSON.stringify(data), headers: token ? { authorization: `Bearer ${token}` } : {},
});
const adminToken = async () => (await (await adminLogin(req('POST', { password: 'admin-password-for-tests' }))).json()).token;
const act = async (method, action, data, token) => admin(req(method, data, token), { params: { action } });

test('presigned URL matches the worked example in the AWS documentation', () => {
  const url = presign({
    method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', region: 'us-east-1', expires: 86400,
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    now: new Date('2013-05-24T00:00:00Z'),
  });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

test('create, upload, sign in, list, change password, delete', async () => {
  const token = await adminToken();
  const { gallery } = await (await act('POST', 'galleries', { title: 'Smith Wedding', password: 'blue-river-42' }, token)).json();
  assert.ok(isCode(gallery) && gallery.startsWith('smith-wedding-'));
  assert.ok(![...bucket.values()].join().includes('blue-river-42'), 'password is not stored as typed');

  const files = [
    { name: 'a 1.jpg', type: 'image/jpeg', kind: 'photo' },
    { name: 'a 1.jpg', type: 'image/jpeg', kind: 'thumb' },
    { name: 'all.zip', type: 'application/zip', kind: 'zip' },
  ];
  const { uploads } = await (await act('POST', 'uploads', { gallery, files }, token)).json();
  assert.equal(uploads.length, 3);
  for (const u of uploads) await fetch(u.url, { method: 'PUT', body: 'data' });

  assert.equal((await login(req('POST', { gallery, password: 'wrong' }))).status, 401);
  assert.equal((await login(req('POST', { gallery: 'nobody-abc234', password: 'wrong' }))).status, 401);
  const session = await (await login(req('POST', { gallery, password: 'blue-river-42' }))).json();
  const view = await (await photos(req('GET', null, session.token))).json();
  assert.deepEqual(view.photos.map((p) => p.name), ['a 1.jpg']);
  assert.match(view.photos[0].thumbUrl, /thumbs\/a%201\.jpg\.jpg\?/);
  assert.match(view.photos[0].downloadUrl, /response-content-disposition=attachment/);
  assert.equal(view.zip.size, 4);

  const list = await (await act('GET', 'galleries', null, token)).json();
  assert.equal(list.galleries[0].photoCount, 1);

  await act('POST', 'password', { gallery, password: 'green-hill-77' }, token);
  assert.equal((await photos(req('GET', null, session.token))).status, 401, 'old session ends');

  assert.equal((await (await act('POST', 'delete', { gallery }, token)).json()).remaining, 0);
  assert.equal(bucket.size, 0);
});

test('one client cannot use admin actions, and forged or old tokens fail', async () => {
  const client = makeToken('smith-abc234', 'v', 1);
  for (const [m, a] of [['GET', 'galleries'], ['POST', 'uploads'], ['POST', 'delete']]) {
    assert.equal((await act(m, a, m === 'GET' ? null : {}, client)).status, 401);
    assert.equal((await act(m, a, m === 'GET' ? null : {})).status, 401);
  }
  const [data] = client.split('.');
  assert.equal(readToken(req('GET', null, `${data}.forged`)), null);
  assert.equal(readToken(req('GET', null, makeToken('a', 'v', 1, Date.now() - 7200_000))), null);
});

test('file names and kinds are restricted', () => {
  assert.equal(safeName('../../meta.json'), 'meta.json');
  assert.equal(safeName('..'), '');
  assert.equal(safeName('a"b\n.jpg'), 'a_b_.jpg');
  assert.equal(uploadKey('c', { name: 'x.html', type: 'text/html', kind: 'photo' }), null);
  assert.equal(uploadKey('c', { name: 'x.jpg', type: 'image/jpeg', kind: '__proto__' }), null);
  assert.ok(!isCode('../x'));
  assert.ok(isCode(newCode('!!!')));
});

test('storage listing is read, including the next page marker', () => {
  const r = parseList('<r><Contents><Key>a&amp;b</Key><Size>3</Size></Contents><NextContinuationToken>t=</NextContinuationToken></r>');
  assert.deepEqual(r, { items: [{ key: 'a&b', size: 3 }], next: 't=' });
});
