// Everything that touches the private R2 bucket. Layout:
//   galleries/<code>/meta.json, photos/<name>, thumbs/<name>.jpg, zip/<name>.zip
//   _private/sessions/..., _private/throttle/...  (sign-ins and wrong-guess counters)
import { presign } from './sigv4.mjs';
import { env, SafeError } from './http.mjs';

function sign(method, key, { query, headers, expires } = {}) {
  return presign({
    method,
    host: `${env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
    path: `/${env('R2_BUCKET')}${key ? '/' + key : ''}`,
    query,
    headers,
    expires,
    accessKeyId: env('R2_ACCESS_KEY_ID'),
    secretAccessKey: env('R2_SECRET_ACCESS_KEY'),
  });
}

// Errors never carry a signed URL, so they are safe to log.
async function call(method, key, { body, headers, query, expected = [] } = {}) {
  let res;
  try {
    res = await fetch(sign(method, key, { query, headers, expires: 60 }), { method, body, headers });
  } catch (e) {
    const id = env('R2_ACCOUNT_ID');
    const shape = [/^[0-9a-f]{32}$/.test(id) && 'ok32hex', id !== id.trim() && 'spaces', /:\/\//.test(id) && 'url', id.includes('r2.cloudflarestorage') && 'endpoint', `len${id.length}`].filter(Boolean).join(',');
    throw new SafeError(`storage ${method} unreachable cause=${e.cause?.code ?? e.cause?.name ?? e.name} account=${shape} bucketOk=${env('R2_BUCKET') === 'lumen-client-galleries'}`);
  }
  if (!res.ok && res.status !== 404 && !expected.includes(res.status)) throw new SafeError(`storage ${method} failed: ${res.status}`);
  return res;
}

// One exact key, one method, one type and one size. R2 refuses anything else.
export const uploadUrl = (key, type, size) =>
  sign('PUT', key, { headers: { 'content-type': type, 'content-length': size }, expires: 900 });

export const LINK_SECONDS = 600;

export const downloadUrl = (key, filename, expires = LINK_SECONDS) =>
  sign('GET', key, {
    expires,
    query: filename ? { 'response-content-disposition': `attachment; filename="${filename}"` } : {},
  });

export async function readJson(key) {
  const res = await call('GET', key);
  return res.status === 404 ? null : res.json();
}

export const writeJson = (key, value) =>
  call('PUT', key, { body: JSON.stringify(value), headers: { 'content-type': 'application/json' } });

export async function readTagged(key) {
  const res = await call('GET', key);
  return res.status === 404 ? null : { value: await res.json(), etag: res.headers.get('etag') };
}

// Writes only if nobody else has written since we read (etag null: only if it does not exist yet).
export async function writeIf(key, value, etag) {
  const headers = { 'content-type': 'application/json', ...(etag ? { 'if-match': etag } : { 'if-none-match': '*' }) };
  const res = await call('PUT', key, { body: JSON.stringify(value), headers, expected: [409, 412, 429] });
  return res.ok;
}

export const remove = (key) => call('DELETE', key);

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
