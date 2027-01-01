// The owner's shop actions on the upload page. admin.mjs has already checked the owner's sign-in,
// the x-csrf token and that the request came from our own page.
import { EXT, isId, isPrice, loadCatalog, newId, originalKey, pendingKey, previewKey, publicCatalog, saveCatalog, tidy, MAX_PRICE, MIN_PRICE } from './catalog.mjs';
import { contents, isCode, metaKey, prefix, safeName } from './gallery.mjs';
import { fail, json } from './http.mjs';
import { imageInfo } from './images.mjs';
import { settings, sharpEnough, size } from './shop.mjs';
import { copy, downloadUrl, list, readJson, readStart, remove, uploadUrl, writeIf } from './store.mjs';

const MAX_ORIGINAL = 50e6;
const MAX_PREVIEW = 1e6;
const PREVIEW_EDGE = 2000;
const STALE = 'This changed in another tab or window. Reload the page and try again.';
const PRICE_RULE = `Prices must be between $${MIN_PRICE / 100} and $${(MAX_PRICE / 100).toLocaleString('en-US')}, in whole cents.`;
const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;

// What the owner sees: the whole catalog, the sizes Printful is set up for, and preview links.
export async function shopView() {
  const { catalog } = await loadCatalog();
  const data = settings();
  return {
    catalog,
    sizes: data.printSizes.map((s) => ({ id: s.id, label: s.label, inches: s.inches, ready: Number.isInteger(s.printfulVariant) })),
    previews: Object.fromEntries(catalog.items.map((i) => [i.id, downloadUrl(previewKey(i.id))])),
    shop: publicCatalog(catalog, data),
  };
}

// A gallery's photos, with links to their small copies, so the owner can pick one to sell.
export async function galleryPhotos(code) {
  if (!isCode(code) || !(await readJson(metaKey(code)))) return fail(404, 'That gallery was not found.');
  const { photos } = contents(code, await list(prefix(code)));
  return json({ photos: photos.map((p) => ({ name: p.name, thumb: downloadUrl(p.thumbKey) })) });
}

// One storage object with exactly this key (a prefix search alone could match a longer name).
const exists = async (key) => (await list(key)).find((o) => o.key === key) ?? null;

async function reserve(ext, from) {
  for (let i = 0; i < 3; i++) {
    const id = newId();
    // Written only if new, and the file names are new too: nothing can be replaced.
    if (!(await exists(originalKey(id, ext))) && (await writeIf(pendingKey(id), { ext, from, created: new Date().toISOString() }, null))) return id;
  }
  throw new Error('no free shop id');
}

function prices(data, item, input) {
  const download = input.download === null || input.download === undefined || input.download === '' ? null : input.download;
  if (download !== null && !isPrice(download)) return { error: PRICE_RULE };
  const prints = {};
  for (const [id, cents] of Object.entries(input.prints && typeof input.prints === 'object' ? input.prints : {})) {
    const s = size(id, data);
    if (!s) return { error: 'That print size is not offered.' };
    if (!isPrice(cents)) return { error: PRICE_RULE };
    if (!sharpEnough(s, item.width, item.height)) return { error: `This photo is not sharp enough for a ${s.label}.` };
    prints[id] = cents;
  }
  if (download === null && !Object.keys(prints).length) return { error: 'Choose a download price, a print size, or both.' };
  return { download, prints };
}

// Every price that differs, worded for the owner, so a change is confirmed before it is saved.
function priceChanges(data, before, after) {
  const changes = [];
  const label = (id) => size(id, data)?.label ?? id;
  const show = (c) => (c === null || c === undefined ? 'not offered' : dollars(c));
  if ((before.download ?? null) !== (after.download ?? null)) changes.push({ what: 'Download', old: show(before.download), new: show(after.download) });
  for (const id of new Set([...Object.keys(before.prints ?? {}), ...Object.keys(after.prints ?? {})])) {
    if (before.prints?.[id] !== after.prints?.[id]) changes.push({ what: label(id), old: show(before.prints?.[id]), new: show(after.prints?.[id]) });
  }
  return changes;
}
const confirmed = (changes, input) => !changes.length || JSON.stringify(input.confirmPrices ?? null) === JSON.stringify(changes);
const asked = (changes) => json({ error: 'Please confirm the price change.', changes }, 409);

// Every "changed in another tab" answer leaves one log line saying which check refused. No data, no keys.
async function current(input) {
  const loaded = await loadCatalog();
  if (input.version === loaded.catalog.version) return loaded;
  console.warn('shop save refused (409): version check (the page had an older copy of the shop list)');
  return null;
}

async function save(loaded, next, action) {
  const saved = await saveCatalog(loaded, { ...next, retired: await tidy({ ...next }) }, action);
  if (saved) return json({ ok: true, version: saved.version });
  console.warn(`shop save refused (409): storage check (stored tag ${loaded.etag == null ? 'none' : loaded.weak ? 'weak' : 'strong'})`);
  return fail(409, STALE);
}

// The photo itself, read from its first bytes: its type must match its name, and the preview must carry no camera data.
async function checkFiles(id, ext) {
  const original = imageInfo((await readStart(originalKey(id, ext))) ?? new Uint8Array());
  if (!original || EXT[original.type] !== ext) return { error: 'The photo did not upload completely, or is not a JPEG, PNG or WebP. Please try again.' };
  const stored = await exists(previewKey(id));
  const preview = stored && stored.size <= MAX_PREVIEW ? imageInfo((await readStart(previewKey(id), MAX_PREVIEW)) ?? new Uint8Array(), { whole: true }) : null;
  if (!preview || preview.type !== 'image/jpeg' || preview.metadata || Math.max(preview.width, preview.height) > PREVIEW_EDGE) {
    return { error: 'The preview picture did not upload. Please try again.' };
  }
  return { width: original.width, height: original.height };
}

export async function shopAction(route, input) {
  const data = settings();

  if (route === 'POST shop-upload') {
    const ext = EXT[input.type];
    if (!ext || !Number.isInteger(input.size) || input.size < 1 || input.size > MAX_ORIGINAL) return fail(400, 'Only JPEG, PNG or WebP photos up to 50 MB can be sold.');
    const id = await reserve(ext, 'upload');
    return json({ id, upload: { url: uploadUrl(originalKey(id, ext), input.type, input.size, { once: true }), headers: { 'content-type': input.type, 'if-none-match': '*' } } });
  }

  if (route === 'POST shop-from-gallery') {
    // The gallery and the photo are checked separately, then the exact file must exist: nothing else can be copied.
    if (input.confirmed !== true) return fail(400, 'Please confirm first.');
    const code = input.gallery;
    if (!isCode(code) || !(await readJson(metaKey(code)))) return fail(404, 'That gallery was not found.');
    const photo = input.photo;
    const ext = typeof photo === 'string' && photo === safeName(photo) ? { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp' }[photo.split('.').pop().toLowerCase()] : null;
    const key = ext ? `${prefix(code)}photos/${photo}` : null;
    if (!key || !(await exists(key))) return fail(404, 'That photo is no longer in this gallery.');
    const id = await reserve(ext, 'gallery');
    await copy(key, originalKey(id, ext));
    // A short link to the copy, so the browser can draw the small preview from it.
    return json({ id, source: downloadUrl(originalKey(id, ext)) });
  }

  if (route === 'POST shop-preview') {
    const pending = isId(input.id) ? await readJson(pendingKey(input.id)) : null;
    if (!pending) return fail(404, 'Please start again.');
    if (!Number.isInteger(input.size) || input.size < 1 || input.size > MAX_PREVIEW) return fail(400, 'The preview picture is too large.');
    return json({ upload: { url: uploadUrl(previewKey(input.id), 'image/jpeg', input.size, { once: true }), headers: { 'content-type': 'image/jpeg', 'if-none-match': '*' } } });
  }

  const loaded = await current(input);
  if (!loaded) return fail(409, STALE);
  const { catalog } = loaded;

  if (route === 'POST shop-add') {
    const pending = isId(input.id) ? await readJson(pendingKey(input.id)) : null;
    if (!pending || catalog.items.some((i) => i.id === input.id)) return fail(404, 'Please start again.');
    const files = await checkFiles(input.id, pending.ext);
    if (files.error) return fail(400, files.error);
    const title = String(input.title ?? '').trim().slice(0, 80);
    if (!title) return fail(400, 'Please give the photo a title.');
    const item = { id: input.id, ext: pending.ext, title, alt: String(input.alt ?? '').trim().slice(0, 200), ...files, added: new Date().toISOString() };
    const offer = prices(data, item, input);
    if (offer.error) return fail(400, offer.error);
    const added = { ...item, ...offer };
    const res = await save(loaded, { ...catalog, items: [...catalog.items, added] }, { action: 'add', id: added.id, from: pending.from });
    if (res.ok) await remove(pendingKey(input.id));
    return res;
  }

  if (route === 'POST shop-update') {
    const before = catalog.items.find((i) => i.id === input.id);
    if (!before) return fail(404, 'That photo is no longer in the shop.');
    const title = String(input.title ?? '').trim().slice(0, 80);
    if (!title) return fail(400, 'Please give the photo a title.');
    const offer = prices(data, before, input);
    if (offer.error) return fail(400, offer.error);
    const after = { ...before, title, alt: String(input.alt ?? '').trim().slice(0, 200), ...offer };
    const changes = priceChanges(data, before, after);
    if (!confirmed(changes, input)) return asked(changes);
    return save(loaded, { ...catalog, items: catalog.items.map((i) => (i.id === before.id ? after : i)) }, { action: 'update', id: before.id, changes });
  }

  if (route === 'POST shop-settings') {
    // Print prices for client galleries, and shipping.
    const galleryPrints = {};
    for (const [id, cents] of Object.entries(input.galleryPrints && typeof input.galleryPrints === 'object' ? input.galleryPrints : {})) {
      if (!size(id, data)) return fail(400, 'That print size is not offered.');
      if (!isPrice(cents)) return fail(400, PRICE_RULE);
      galleryPrints[id] = cents;
    }
    const printShipping = input.printShipping;
    if (!Number.isInteger(printShipping) || printShipping < 0 || printShipping > 10_000) return fail(400, 'Shipping must be between $0 and $100.');
    const changes = priceChanges(data, { prints: catalog.galleryPrints }, { prints: galleryPrints });
    if (printShipping !== catalog.printShipping) changes.push({ what: 'Shipping', old: dollars(catalog.printShipping), new: dollars(printShipping) });
    if (!confirmed(changes, input)) return asked(changes);
    return save(loaded, { ...catalog, galleryPrints, printShipping }, { action: 'settings', changes });
  }

  if (route === 'POST shop-remove') {
    const gone = catalog.items.find((i) => i.id === input.id);
    if (!gone) return fail(404, 'That photo is no longer in the shop.');
    // The preview goes now. The full-size file stays for KEEP_DAYS, for orders already paid.
    const res = await save(loaded, {
      ...catalog,
      items: catalog.items.filter((i) => i.id !== gone.id),
      retired: [...catalog.retired, { id: gone.id, file: originalKey(gone.id, gone.ext), at: new Date().toISOString() }],
    }, { action: 'remove', id: gone.id });
    if (res.ok) await remove(previewKey(gone.id));
    return res;
  }

  if (route === 'POST shop-open') {
    if (typeof input.open !== 'boolean') return fail(400, 'Not allowed.');
    return save(loaded, { ...catalog, open: input.open }, { action: input.open ? 'open' : 'close' });
  }

  return fail(404, 'Not found.');
}
