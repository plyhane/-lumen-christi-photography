// The price list (content/shop.json) and the checks around it.
// Prices and files come only from here or from Stripe, never from the buyer's browser.
import { createHash } from 'node:crypto';
import shop from '../../content/shop.json' with { type: 'json' };
import { SafeError } from './http.mjs';

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SHOP_FILE = /^shop\/[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$/;
const cents = (n) => Number.isInteger(n) && n >= 100 && n <= 1_000_000;

// Refuses a broken price list, so a typo cannot sell something for the wrong price.
export function catalog(data = shop) {
  const ok = data && typeof data.open === 'boolean' && Array.isArray(data.items) && Array.isArray(data.printSizes)
    && Number.isInteger(data.printShipping) && data.printShipping >= 0
    && Number.isInteger(data.downloadDays) && data.downloadDays >= 1 && data.downloadDays <= 30
    && Number.isInteger(data.downloadTimes) && data.downloadTimes >= 1 && data.downloadTimes <= 20
    && data.items.every((i) => ID.test(i.id) && typeof i.title === 'string' && i.title && SHOP_FILE.test(i.file) && cents(i.price) && typeof i.prints === 'boolean')
    && data.printSizes.every((s) => ID.test(s.id) && typeof s.label === 'string' && s.label && cents(s.price) && (s.printfulVariant == null || s.printfulVariant === '' || (Number.isInteger(s.printfulVariant) && s.printfulVariant > 0)));
  const unique = (list) => new Set(list.map((x) => x.id)).size === list.length;
  if (!ok || !unique(data.items) || !unique(data.printSizes)) throw new SafeError('content/shop.json is not valid');
  return data;
}

export const CLOSED_SHOP = 'The shop is not open yet. These are sample items.';
export const item = (id, data = catalog()) => data.items.find((i) => i.id === id) ?? null;
// A size can be sold only once it is linked to a Printful product.
export const printSize = (id, data = catalog()) => data.printSizes.find((s) => s.id === id && Number.isInteger(s.printfulVariant)) ?? null;

// What a paid order may hand out: a shop file, or a photo in a client gallery.
export const isOrderFile = (key) => typeof key === 'string' && (SHOP_FILE.test(key) || /^galleries\/[a-z0-9]+(-[a-z0-9]+)*\/photos\/[^/]{1,120}$/.test(key));

// Short, fixed-length name for an order in storage (and for Printful, which allows 32 characters).
export const orderId = (sessionId) => createHash('sha256').update(sessionId).digest('hex').slice(0, 32);

export const isSessionId = (id) => typeof id === 'string' && /^cs_(test|live)_[A-Za-z0-9]{10,250}$/.test(id);

const ext = (key) => (key.match(/\.(jpe?g|png|webp|tiff?)$/i)?.[0] ?? '').toLowerCase();
export const downloadName = (title, key) => (title.replace(/[^\p{L}\p{N} ._()-]/gu, '').trim() || 'photo') + ext(key);
