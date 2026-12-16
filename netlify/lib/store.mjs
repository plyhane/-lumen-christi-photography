// Everything that touches the private R2 bucket. Layout:
//   galleries/<code>/meta.json, photos/<name>, thumbs/<name>.jpg, zip/<name>.zip
import { presign } from './sigv4.mjs';
import { env } from './http.mjs';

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

async function call(method, key, { body, headers, query } = {}) {
  const res = await fetch(sign(method, key, { query, headers, expires: 60 }), { method, body, headers });
  if (!res.ok && res.status !== 404) throw new Error(`storage ${method} failed: ${res.status}`);
  return res;
}

export const uploadUrl = (key, type) => sign('PUT', key, { headers: { 'content-type': type }, expires: 3600 });

export const downloadUrl = (key, filename, expires = 3600) =>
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
    if (res.status === 404) throw new Error('storage bucket not found');
    const page = parseList(await res.text());
    all.push(...page.items);
    token = page.next;
  } while (token);
  return all;
}
