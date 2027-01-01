import { endSession, hashPassword, ownerVersion, readSession, sameText } from '../lib/auth.mjs';
import { closesAt, contents, extendedTo, isClosed, isCode, MAX_GALLERIES, MAX_GALLERY_BYTES, MAX_GALLERY_FILES, metaKey, newCode, prefix, uploadKey } from '../lib/gallery.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { allReviews, removeReview } from '../lib/reviews.mjs';
import { galleryPhotos, shopAction, shopView } from '../lib/shop-admin.mjs';
import { list, readJson, remove, uploadUrl, writeJson } from '../lib/store.mjs';

const goodPassword = (p) => typeof p === 'string' && p.length >= 10 && p.length <= 200;
const PASSWORD_RULE = 'The client password needs at least 10 characters.';

async function galleries() {
  const objects = await list('galleries/');
  const codes = objects.map((o) => o.key.match(/^galleries\/([^/]+)\/meta\.json$/)?.[1]).filter(Boolean);
  const all = await Promise.all(codes.map(async (code) => {
    const meta = await readJson(metaKey(code));
    const { photos, zip } = contents(code, objects);
    return { gallery: code, title: meta.title, created: meta.created, closes: closesAt(meta), closed: isClosed(meta), enabled: meta.enabled, photoCount: photos.length, hasZip: !!zip };
  }));
  return all.sort((a, b) => String(b.created ?? '').localeCompare(String(a.created ?? '')));
}

export default handle('*', async (req, context) => {
  const session = await readSession(req, 'owner');
  if (session?.ver !== ownerVersion()) return fail(401, 'Please sign in again.');
  const route = `${req.method} ${context.params.action}`;
  if (route === 'GET galleries') return json({ galleries: await galleries(), csrf: session.csrf });
  if (route === 'GET reviews') return json({ reviews: await allReviews() });
  if (route === 'GET shop') return json(await shopView());
  if (route === 'GET shop-photos') return galleryPhotos(new URL(req.url).searchParams.get('gallery'));
  // Every change needs the token that only our own upload page can read.
  if (!sameText(req.headers.get('x-csrf') ?? '', session.csrf)) return fail(403, 'Please reload the page and try again.');
  if (route === 'POST logout') return json({ ok: true }, 200, { 'set-cookie': await endSession(req, 'owner') });

  const data = await body(req);
  if (route === 'POST galleries') {
    const title = String(data.title ?? '').trim().slice(0, 80);
    if (!title) return fail(400, 'Please type a client name.');
    if (!goodPassword(data.password)) return fail(400, PASSWORD_RULE);
    if ((await galleries()).length >= MAX_GALLERIES) return fail(400, 'Too many galleries. Delete an old one first.');
    const code = newCode();
    const created = new Date().toISOString();
    await writeJson(metaKey(code), { title, created, expires: closesAt({ created }), enabled: true, password: await hashPassword(data.password) });
    return json({ gallery: code });
  }

  // The shop has its own checks (shop-admin.mjs).
  if (route.startsWith('POST shop')) return shopAction(route, data);

  // Before the gallery check below: a review can outlive its gallery.
  if (route === 'POST review-delete') return (await removeReview(data.id)) ? json({ ok: true }) : fail(400, 'That review was not found.');

  const code = data.gallery;
  const meta = isCode(code) ? await readJson(metaKey(code)) : null;
  if (!meta) return fail(404, 'That gallery was not found.');

  if (route === 'POST uploads') {
    const files = Array.isArray(data.files) ? data.files.slice(0, 50) : [];
    const uploads = files.map((f) => ({ file: f, key: uploadKey(code, f ?? {}) }));
    if (!uploads.length || uploads.some((u) => !u.key)) return fail(400, 'Only JPEG, PNG or WebP photos (up to 50 MB each) and a .zip (up to 4.9 GB) can be uploaded.');
    const stored = new Map((await list(prefix(code))).map((o) => [o.key, o.size]));
    for (const u of uploads) {
      // A new ZIP replaces the old one, so the old one does not count.
      if (u.file.kind === 'zip') for (const key of stored.keys()) if (key.startsWith(`${prefix(code)}zip/`)) stored.delete(key);
      stored.set(u.key, u.file.size);
    }
    if (stored.size > MAX_GALLERY_FILES || [...stored.values()].reduce((a, b) => a + b, 0) > MAX_GALLERY_BYTES) {
      return fail(400, 'This gallery is full (30 GB or about 2,000 photos).');
    }
    // A new ZIP replaces the old one.
    const zips = uploads.filter((u) => u.file.kind === 'zip');
    if (zips.length) {
      const old = await list(`${prefix(code)}zip/`);
      await Promise.all(old.filter((o) => o.key !== zips[0].key).map((o) => remove(o.key)));
    }
    return json({ uploads: uploads.map((u) => ({ url: uploadUrl(u.key, u.file.type, u.file.size), headers: { 'content-type': u.file.type } })) });
  }
  if (route === 'POST password') {
    if (!goodPassword(data.password)) return fail(400, PASSWORD_RULE);
    await writeJson(metaKey(code), { ...meta, password: await hashPassword(data.password) });
    return json({ ok: true });
  }
  if (route === 'POST extend') {
    const expires = extendedTo(meta);
    await writeJson(metaKey(code), { ...meta, expires });
    return json({ closes: expires });
  }
  if (route === 'POST enabled') {
    await writeJson(metaKey(code), { ...meta, enabled: data.enabled === true });
    return json({ ok: true });
  }
  if (route === 'POST delete') {
    // Close the gallery first, so nobody gets new links while it is being removed.
    if (meta.enabled) await writeJson(metaKey(code), { ...meta, enabled: false });
    // A batch at a time, to stay inside the function time limit. meta.json goes last.
    const keys = (await list(prefix(code))).map((o) => o.key).filter((k) => k !== metaKey(code));
    await Promise.all(keys.slice(0, 40).map(remove));
    if (keys.length <= 40) await remove(metaKey(code));
    return json({ remaining: Math.max(0, keys.length - 40) });
  }
  return fail(404, 'Not found.');
});

export const config = { path: '/api/admin/:action(galleries|uploads|password|enabled|extend|delete|logout|reviews|review-delete|shop|shop-photos|shop-upload|shop-from-gallery|shop-preview|shop-add|shop-update|shop-settings|shop-remove|shop-open)' };
