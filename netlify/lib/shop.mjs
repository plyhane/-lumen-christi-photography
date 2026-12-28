// The developer's shop settings (content/shop.json): download rules and the print sizes Printful makes.
// What is for sale and every price live in storage (catalog.mjs), set by the owner on the upload page.
// Prices and files come only from there or from Stripe, never from the buyer's browser.
import { createHash } from 'node:crypto';
import shop from '../../content/shop.json' with { type: 'json' };
import { SafeError } from './http.mjs';

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SHOP_FILE = /^shop\/[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$/;
const inches = (n) => Number.isInteger(n) && n >= 1 && n <= 60;

// Refuses broken settings, so a typo cannot sell the wrong size.
export function settings(data = shop) {
  const ok = data && Array.isArray(data.printSizes)
    && Number.isInteger(data.downloadDays) && data.downloadDays >= 1 && data.downloadDays <= 30
    && Number.isInteger(data.downloadTimes) && data.downloadTimes >= 1 && data.downloadTimes <= 20
    && data.printSizes.every((s) => ID.test(s.id) && typeof s.label === 'string' && s.label
      && Array.isArray(s.inches) && s.inches.length === 2 && s.inches.every(inches) && s.inches[0] <= s.inches[1]
      && (s.printfulVariant == null || s.printfulVariant === '' || (Number.isInteger(s.printfulVariant) && s.printfulVariant > 0)));
  if (!ok || new Set(data.printSizes.map((s) => s.id)).size !== data.printSizes.length) throw new SafeError('content/shop.json is not valid');
  return data;
}

export const CLOSED_SHOP = 'The shop is not open yet.';
export const size = (id, data = settings()) => data.printSizes.find((s) => s.id === id) ?? null;
// A size can be sold only once it is linked to a Printful product.
export const printSize = (id, data = settings()) => {
  const found = size(id, data);
  return found && Number.isInteger(found.printfulVariant) ? found : null;
};
// Printful asks for at least 150 pixels per inch; less looks soft at that size.
export const sharpEnough = (s, width, height) =>
  Math.min(width, height) >= 150 * s.inches[0] && Math.max(width, height) >= 150 * s.inches[1];

// What a paid order may hand out: a shop file, or a photo in a client gallery.
export const isOrderFile = (key) => typeof key === 'string' && (SHOP_FILE.test(key) || /^galleries\/[a-z0-9]+(-[a-z0-9]+)*\/photos\/[^/]{1,120}$/.test(key));

// Short, fixed-length name for an order in storage (and for Printful, which allows 32 characters).
export const orderId = (sessionId) => createHash('sha256').update(sessionId).digest('hex').slice(0, 32);

export const isSessionId = (id) => typeof id === 'string' && /^cs_(test|live)_[A-Za-z0-9]{10,250}$/.test(id);

const ext = (key) => (key.match(/\.(jpe?g|png|webp|tiff?)$/i)?.[0] ?? '').toLowerCase();
export const downloadName = (title, key) => (title.replace(/[^\p{L}\p{N} ._()-]/gu, '').trim() || 'photo') + ext(key);
