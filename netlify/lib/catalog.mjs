// What is for sale, chosen by the owner on the upload page, kept in private storage.
// Every save is checked, written only if nobody saved since it was read, and recorded in full in history/.
import { newCode } from './gallery.mjs';
import { SafeError } from './http.mjs';
import { settings, sharpEnough, size } from './shop.mjs';
import { list, readJson, readTagged, remove, writeIf } from './store.mjs';

export const CATALOG = '_private/shop/catalog.json';
const HISTORY = '_private/shop/history/';
export const PENDING = '_private/shop/pending/';

// Random, so a shop id says nothing about a client or a gallery.
export const newId = newCode;
const ID = /^[a-z2-9]{12}$/;
export const isId = (id) => typeof id === 'string' && ID.test(id);
export const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const originalKey = (id, ext) => `shop/${id}.${ext}`;
export const previewKey = (id) => `shop-previews/${id}.jpg`;
export const pendingKey = (id) => `${PENDING}${id}.json`;

// $1 to $5,000, in whole cents: a typo cannot sell a print for 3 cents.
export const MIN_PRICE = 100;
export const MAX_PRICE = 500_000;
export const isPrice = (n) => Number.isInteger(n) && n >= MIN_PRICE && n <= MAX_PRICE;
const text = (v, max, required) => typeof v === 'string' && v.length <= max && (!required || v.trim().length > 0);
const date = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));

// A photo taken off sale keeps its full-size file this long, so every order already paid can still be delivered:
// downloads work for up to 30 days (shop.json allows no more), and a late card or bank payment can arrive days later.
export const KEEP_DAYS = 44;
const DAY = 86_400_000;

export const EMPTY = Object.freeze({ version: 0, open: false, printShipping: 800, galleryPrints: {}, items: [], retired: [] });

function pricesOk(prices, data, item) {
  if (!prices || typeof prices !== 'object' || Array.isArray(prices)) return false;
  return Object.entries(prices).every(([id, cents]) => {
    const s = size(id, data);
    return s && isPrice(cents) && (!item || sharpEnough(s, item.width, item.height));
  });
}

const itemOk = (i, data) => i && isId(i.id) && Object.values(EXT).includes(i.ext)
  && text(i.title, 80, true) && text(i.alt, 200, false) && date(i.added)
  && Number.isInteger(i.width) && Number.isInteger(i.height) && i.width > 0 && i.height > 0 && i.width <= 100_000 && i.height <= 100_000
  && (i.download === null || isPrice(i.download)) && pricesOk(i.prints, data, i)
  && (i.download !== null || Object.keys(i.prints).length > 0);

// Throws on anything that is not a well-formed catalog, so a broken save never reaches the shop.
export function checkCatalog(c, data = settings()) {
  const ok = c && Number.isInteger(c.version) && c.version >= 0 && typeof c.open === 'boolean'
    && Number.isInteger(c.printShipping) && c.printShipping >= 0 && c.printShipping <= 10_000
    && pricesOk(c.galleryPrints, data, null)
    && Array.isArray(c.items) && c.items.length <= 500 && c.items.every((i) => itemOk(i, data))
    && new Set(c.items.map((i) => i.id)).size === c.items.length
    && Array.isArray(c.retired) && c.retired.every((r) => r && isId(r.id) && /^shop\/[a-z2-9]{12}\.(jpg|png|webp)$/.test(r.file) && date(r.at));
  if (!ok) throw new SafeError('shop catalog is not valid');
  return c;
}

export async function loadCatalog() {
  const found = await readTagged(CATALOG);
  return found ? { catalog: checkCatalog(found.value), etag: found.etag, weak: found.weak } : { catalog: structuredClone(EMPTY), etag: null, weak: false };
}

// Saves only if nobody saved since `current` was read; null means "changed in another tab".
// The history entry keeps the whole catalog before and after, so any change can be seen and undone.
// It is written first: if it cannot be stored, the catalog is not changed (an error, nothing live).
// If the catalog then is not changed, the entry is taken back; should that fail too, an entry whose
// `after` is not what the catalog held at that version records an attempt that never went live.
export async function saveCatalog(current, next, action) {
  const after = checkCatalog({ ...next, version: current.catalog.version + 1 });
  const at = new Date().toISOString();
  const record = `${HISTORY}${String(after.version).padStart(8, '0')}-${at.replace(/[:.]/g, '-')}-${newId()}.json`;
  if (!(await writeIf(record, { at, ...action, before: current.catalog, after }, null))) throw new SafeError('shop history not written');
  let saved = false;
  try {
    saved = await writeIf(CATALOG, after, current.etag);
  } finally {
    if (!saved) await remove(record).catch(() => {});
  }
  return saved ? after : null;
}

// Only what the shop page needs: never the file, its storage key, or where it came from.
export function publicCatalog(c, data = settings()) {
  const offer = (prices) => Object.entries(prices)
    .map(([id, price]) => ({ s: size(id, data), price }))
    .filter(({ s }) => s && (Number.isInteger(s.printfulVariant) || !c.open))
    .map(({ s, price }) => ({ id: s.id, label: s.label, price }));
  return {
    open: c.open,
    printShipping: c.printShipping,
    galleryPrints: offer(c.galleryPrints),
    items: c.items.map((i) => ({ id: i.id, title: i.title, alt: i.alt, download: i.download, prints: offer(i.prints) })),
  };
}

// Deletes what is no longer needed: full-size files of photos off sale for KEEP_DAYS, and uploads never added
// (after a day). Anything still in the catalog is never touched. Returns the retired list to keep.
export async function tidy(c, now = Date.now()) {
  const inUse = new Set(c.items.map((i) => i.id));
  const keep = [];
  for (const r of c.retired) {
    if (inUse.has(r.id) || now - Date.parse(r.at) < KEEP_DAYS * DAY) keep.push(r);
    else await remove(r.file);
  }
  for (const { key } of await list(PENDING)) {
    const id = key.slice(PENDING.length, -'.json'.length);
    const p = await readJson(key);
    if (!p || inUse.has(id) || now - Date.parse(p.created) < DAY) continue;
    if (isId(id)) await Promise.all([remove(originalKey(id, p.ext)), remove(previewKey(id))]);
    await remove(key);
  }
  return keep;
}
