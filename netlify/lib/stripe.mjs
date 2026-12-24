// Stripe through its web API, with no extra package. https://docs.stripe.com/api
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env, SafeError } from './http.mjs';

// Fixed, so the answers always have the same shape (shipping_details on the session).
export const STRIPE_VERSION = '2024-06-20';

// Netlify can hold a test key for previews and the live key for the live site.
// A live key on a preview or branch site is refused, so testing can never take real money.
export function secretKey(context) {
  const key = env('STRIPE_SECRET_KEY').trim();
  if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/.test(key)) throw new SafeError('STRIPE_SECRET_KEY does not look like a Stripe secret key');
  if (key.includes('_live_') && context?.deploy?.context !== 'production') throw new SafeError('live Stripe key refused outside the live site');
  return key;
}

// Stripe takes form fields, with nested names like line_items[0][price_data][currency].
export function form(value, name = '', out = new URLSearchParams()) {
  if (value === undefined || value === null) return out;
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) form(v, name ? `${name}[${k}]` : k, out);
  } else out.append(name, String(value));
  return out;
}

async function call(context, method, path, params) {
  let res;
  try {
    res = await fetch(`https://api.stripe.com/v1/${path}`, {
      method,
      headers: { authorization: `Bearer ${secretKey(context)}`, 'stripe-version': STRIPE_VERSION, ...(params && { 'content-type': 'application/x-www-form-urlencoded' }) },
      body: params && form(params).toString(),
    });
  } catch {
    throw new SafeError(`stripe ${method} ${path.split('/')[0]} unreachable`);
  }
  if (res.status === 404) return null;
  const out = await res.json().catch(() => null);
  // Stripe's error type and code are safe to log; its message can repeat what was sent, so it is left out.
  if (!res.ok || !out) throw new SafeError(`stripe ${path.split('/')[0]} failed: ${res.status} ${out?.error?.type ?? ''} ${out?.error?.code ?? ''}`.trim());
  return out;
}

export const createSession = (context, params) => call(context, 'POST', 'checkout/sessions', params);
export const getSession = (context, id) => call(context, 'GET', `checkout/sessions/${encodeURIComponent(id)}`);

// A Stripe webhook is genuine if its signature matches the signing secret and it is recent.
// https://docs.stripe.com/webhooks#verify-manually
export function verifyEvent(raw, header, now = Date.now(), toleranceSeconds = 300) {
  const secret = env('STRIPE_WEBHOOK_SECRET').trim();
  const parts = String(header ?? '').split(',').map((p) => p.split('='));
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  if (!Number.isInteger(t) || Math.abs(now / 1000 - t) > toleranceSeconds) return null;
  const expected = createHmac('sha256', secret).update(`${t}.${raw}`).digest();
  const valid = parts.some(([k, v]) => {
    if (k !== 'v1' || !/^[0-9a-f]{64}$/.test(v ?? '')) return false;
    return timingSafeEqual(Buffer.from(v, 'hex'), expected);
  });
  if (!valid) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
