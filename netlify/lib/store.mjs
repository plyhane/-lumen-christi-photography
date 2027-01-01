// Everything that touches the private R2 bucket. Layout:
//   galleries/<code>/meta.json, photos/<name>, thumbs/<name>.jpg, zip/<name>.zip
//   _private/sessions/..., _private/throttle/...  (sign-ins and wrong-guess counters)
//   _private/reviews/<code>/<1 to 5>  (client reviews, kept when the gallery is deleted)
//   shop/<id>.<ext>  (full-size photos for sale: only ever handed out for a paid order)
//   shop-previews/<id>.jpg  (small public preview, made in the owner's browser without camera data)
//   _private/shop/catalog.json, history/..., pending/<id>.json  (what is for sale, every change to it)
import { presign } from './sigv4.mjs';
import { env, SafeError } from './http.mjs';

// Checked before use: anything else pasted here (a token, say) must never end up in a web address.
function accountId() {
  const id = env('R2_ACCOUNT_ID').trim();
  if (/^[0-9a-f]{32}$/.test(id)) return id;
  throw new SafeError('R2_ACCOUNT_ID is not a 32 character account ID');
}

function sign(method, key, { query, headers, expires } = {}) {
  return presign({
    method,
    host: `${accountId()}.r2.cloudflarestorage.com`,
    path: `/${env('R2_BUCKET')}${key ? '/' + key : ''}`,
    query,
    headers,
    expires,
    accessKeyId: env('R2_ACCESS_KEY_ID'),
    secretAccessKey: env('R2_SECRET_ACCESS_KEY'),
  });
}

// Storage replies are never compressed. A compressed reply can carry a weak tag (W/"..."), and R2's
// "write only if unchanged" check (If-Match) never matches a weak tag: every save would look like a conflict.
// https://developers.cloudflare.com/r2/api/s3/conditional-operations/
const UNCOMPRESSED = { 'accept-encoding': 'identity' };

// Errors never carry a signed URL, so they are safe to log.
async function call(method, key, { body, headers, query, expected = [] } = {}) {
  const url = sign(method, key, { query, headers, expires: 60 });
  let res;
  try {
    res = await fetch(url, { method, body, headers: { ...UNCOMPRESSED, ...headers } });
  } catch {
    throw new SafeError(`storage ${method} unreachable`);
  }
  if (!res.ok && res.status !== 404 && !expected.includes(res.status)) throw new SafeError(`storage ${method} failed: ${res.status}`);
  return res;
}

// One exact key, one method, one type and one size. R2 refuses anything else.
// once: R2 refuses the upload if the key already exists, so a link can never replace a file.
export const uploadUrl = (key, type, size, { once = false } = {}) =>
  sign('PUT', key, { headers: { 'content-type': type, 'content-length': size, ...(once && { 'if-none-match': '*' }) }, expires: 900 });

export const LINK_SECONDS = 600;

// RFC 5987: encodeURIComponent leaves !'()* alone, so encode those too.
const encode5987 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// "café.jpg" is saved as café.jpg by browsers that read filename*, and as cafe.jpg by the rest.
export function attachment(filename) {
  const plain = filename.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${plain}"; filename*=UTF-8''${encode5987(filename)}`;
}

export const downloadUrl = (key, filename, expires = LINK_SECONDS) =>
  sign('GET', key, {
    expires,
    query: filename ? { 'response-content-disposition': attachment(filename) } : {},
  });

export async function readJson(key) {
  const res = await call('GET', key);
  return res.status === 404 ? null : res.json();
}

export const writeJson = (key, value) =>
  call('PUT', key, { body: JSON.stringify(value), headers: { 'content-type': 'application/json' } });

// A strong tag is one quoted value, like "bce6bf66aeb76c7040fdd5f4eccb78e6".
export const isStrongTag = (etag) => typeof etag === 'string' && /^"[^"]*"$/.test(etag);

// The value and its tag. weak: the tag cannot be used to save (see UNCOMPRESSED above).
export async function readTagged(key) {
  const res = await call('GET', key);
  if (res.status === 404) return null;
  const etag = res.headers.get('etag');
  return { value: await res.json(), etag, weak: !isStrongTag(etag) };
}

// Writes only if nobody else has written since we read (etag null: only if it does not exist yet).
// Only a strong tag is ever sent: anything else could never match, so it is refused here and logged.
export async function writeIf(key, value, etag) {
  if (etag != null && !isStrongTag(etag)) {
    console.warn(`storage save refused: the stored tag was ${/^W\//i.test(etag) ? 'weak' : 'not usable'}`);
    return false;
  }
  const headers = { 'content-type': 'application/json', ...(etag ? { 'if-match': etag } : { 'if-none-match': '*' }) };
  const res = await call('PUT', key, { body: JSON.stringify(value), headers, expected: [409, 412, 429] });
  return res.ok;
}

export const remove = (key) => call('DELETE', key);

// Copies inside the bucket, so a gallery photo is not uploaded twice. R2 refuses the copy (412)
// if the target already exists, so a copy can never replace a file paid orders point to.
// https://developers.cloudflare.com/r2/api/s3/api/ and https://developers.cloudflare.com/r2/api/s3/extensions/
export async function copy(from, to) {
  const source = `/${env('R2_BUCKET')}/${from.split('/').map(encodeURIComponent).join('/')}`;
  const res = await call('PUT', to, { headers: { 'x-amz-copy-source': source, 'cf-copy-destination-if-none-match': '*' }, expected: [412] });
  if (res.status === 404) throw new SafeError('storage copy source missing');
  if (res.status === 412) throw new SafeError('storage copy target exists');
}

// The first bytes of a file (enough to read its type and size in pixels), or null if it does not exist.
export async function readStart(key, bytes = 512 * 1024) {
  const res = await call('GET', key, { headers: { range: `bytes=0-${bytes - 1}` }, expected: [416] });
  return res.status === 404 || res.status === 416 ? null : new Uint8Array(await res.arrayBuffer());
}

const unescapeXml = (s) =>
  s.replace(/&(amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+));/gi, (_, name, dec, hex) =>
    dec ? String.fromCodePoint(+dec) : hex ? String.fromCodePoint(parseInt(hex, 16)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()]);

export function parseList(xml) {
  const items = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, c]) => ({
    key: unescapeXml(c.match(/<Key>([\s\S]*?)<\/Key>/)[1]),
    size: Number(c.match(/<Size>(\d+)<\/Size>/)[1]),
  }));
  const next = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
  return { items, next: next ? unescapeXml(next[1]) : null };
}

export async function list(prefix) {
  const all = [];
  let token = null;
  do {
    const query = { 'list-type': '2', prefix, ...(token && { 'continuation-token': token }) };
    const res = await call('GET', '', { query });
    if (res.status === 404) throw new SafeError('storage bucket not found');
    const page = parseList(await res.text());
    all.push(...page.items);
    token = page.next;
  } while (token);
  return all;
}
