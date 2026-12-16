import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { env } from './http.mjs';

const derive = promisify(scrypt);

export async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: (await derive(password.normalize('NFKC'), salt, 32)).toString('hex') };
}

export function sameText(a, b) {
  const [x, y] = [a, b].map((s) => createHmac('sha256', 'compare').update(String(s)).digest());
  return timingSafeEqual(x, y);
}

export async function checkPassword(password, stored) {
  return sameText((await hashPassword(password, stored.salt)).hash, stored.hash);
}

function mac(text) {
  const secret = env('GALLERY_SECRET');
  if (secret.length < 32) throw new Error('GALLERY_SECRET is too short');
  return createHmac('sha256', secret).update(text).digest('base64url');
}

// Changing a password changes its version, which signs everyone out.
export const version = (text) => mac('version:' + text).slice(0, 12);

export function makeToken(sub, ver, hours, now = Date.now()) {
  const data = Buffer.from(JSON.stringify({ sub, ver, exp: now + hours * 3600_000 })).toString('base64url');
  return `${data}.${mac(data)}`;
}

export function readToken(req, now = Date.now()) {
  const [data, sig] = (req.headers.get('authorization') || '').replace(/^Bearer /, '').split('.');
  if (!data || !sig || !sameText(sig, mac(data))) return null;
  const claims = JSON.parse(Buffer.from(data, 'base64url').toString());
  return claims.exp > now ? claims : null;
}

export const isAdmin = (req) => {
  const claims = readToken(req);
  return claims?.sub === '#admin' && claims.ver === version(env('GALLERY_ADMIN_PASSWORD'));
};
