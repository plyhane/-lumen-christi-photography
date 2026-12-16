// AWS Signature Version 4 "presigned URL" for Cloudflare R2's S3 API, using only Node's crypto.
import { createHash, createHmac } from 'node:crypto';

const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
// RFC 3986: encodeURIComponent leaves !'()* alone, S3 does not.
const encode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function presign({ method, host, path, query = {}, headers = {}, accessKeyId, secretAccessKey, region = 'auto', expires = 3600, now = new Date() }) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const date = stamp.slice(0, 8);
  const scope = `${date}/${region}/s3/aws4_request`;
  const signed = Object.fromEntries(Object.entries({ host, ...headers }).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const names = Object.keys(signed).sort();
  const params = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': stamp,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': names.join(';'),
  };
  const search = Object.keys(params).sort().map((k) => `${encode(k)}=${encode(params[k])}`).join('&');
  const uri = path.split('/').map(encode).join('/');
  const canonical = [method, uri, search, names.map((n) => `${n}:${signed[n]}\n`).join(''), names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n');
  const key = ['' + region, 's3', 'aws4_request'].reduce(hmac, hmac('AWS4' + secretAccessKey, date));
  return `https://${host}${uri}?${search}&X-Amz-Signature=${hmac(key, toSign).toString('hex')}`;
}
