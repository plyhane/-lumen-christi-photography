import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';
import { env, SafeError } from './http.mjs';
import { readJson, remove, writeJson } from './store.mjs';

// Argon2id with OWASP's recommended minimum (19 MiB, 2 passes).
const ARGON = { parallelism: 1, iterations: 2, memorySize: 19456, hashLength: 32 };

export const hashPassword = (password, salt = randomBytes(16)) =>
  argon2id({ ...ARGON, password: password.normalize('NFKC'), salt, outputType: 'encoded' });

export const checkPassword = async (password, hash) =>
  !!password && argon2Verify({ password: password.normalize('NFKC'), hash });

export function mac(text) {
  const secret = env('GALLERY_SECRET');
  if (secret.length < 32) throw new SafeError('GALLERY_SECRET is too short');
  return createHmac('sha256', secret).update(text).digest('base64url');
}

export function sameText(a, b) {
  const [x, y] = [a, b].map((s) => createHash('sha256').update(String(s)).digest());
  return timingSafeEqual(x, y);
}

export async function checkOwnerPassword(password) {
  const expected = env('GALLERY_ADMIN_PASSWORD');
  if (expected.length < 16) throw new SafeError('GALLERY_ADMIN_PASSWORD must be at least 16 characters');
  const salt = Buffer.from(mac('owner-salt'), 'base64url').subarray(0, 16);
  return !!password && sameText(await hashPassword(password, salt), await hashPassword(expected, salt));
}

// Changing a password changes its version, which signs everyone out.
export const version = (text) => mac('version:' + text).slice(0, 12);
export const ownerVersion = () => version(env('GALLERY_ADMIN_PASSWORD'));

// Sessions are random tokens in an HttpOnly cookie. The bucket holds only a fingerprint of each.
export const COOKIES = { client: '__Host-gallery', owner: '__Host-owner' };
const HOURS = { client: 2, owner: 8 };
const sessionKey = (token) => `_private/sessions/${createHash('sha256').update(token).digest('hex')}`;
const cookie = (kind, value, seconds) => `${COOKIES[kind]}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;

function tokenFrom(req, kind) {
  const found = (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(COOKIES[kind] + '='));
  return found?.slice(COOKIES[kind].length + 1) || null;
}

export async function startSession(kind, sub, ver, now = Date.now()) {
  const token = randomBytes(32).toString('base64url');
  const csrf = randomBytes(16).toString('base64url');
  await writeJson(sessionKey(token), { kind, sub, ver, csrf, exp: now + HOURS[kind] * 3600_000 });
  return { csrf, cookie: cookie(kind, token, HOURS[kind] * 3600) };
}

export async function readSession(req, kind, now = Date.now()) {
  const token = tokenFrom(req, kind);
  const session = token && (await readJson(sessionKey(token)));
  if (!session || session.kind !== kind) return null;
  if (session.exp > now) return session;
  // Expired: tidy it away. If that fails, the answer is still "not signed in".
  await remove(sessionKey(token)).catch(() => {});
  return null;
}

export async function endSession(req, kind) {
  const token = tokenFrom(req, kind);
  if (token) await remove(sessionKey(token));
  return cookie(kind, '', 0);
}
