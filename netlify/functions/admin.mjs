import { hashPassword, isAdmin } from '../lib/auth.mjs';
import { contents, isCode, metaKey, newCode, prefix, uploadKey } from '../lib/gallery.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { list, readJson, remove, uploadUrl, writeJson } from '../lib/store.mjs';

const goodPassword = (p) => typeof p === 'string' && p.length >= 10 && p.length <= 200;
const PASSWORD_RULE = 'The client password needs at least 10 characters.';

async function galleries() {
  const objects = await list('galleries/');
  const codes = objects.map((o) => o.key.match(/^galleries\/([^/]+)\/meta\.json$/)?.[1]).filter(Boolean);
  const all = await Promise.all(codes.map(async (code) => {
    const meta = await readJson(metaKey(code));
    const { photos, zip } = contents(code, objects);
    return { gallery: code, title: meta.title, created: meta.created, photoCount: photos.length, hasZip: !!zip };
  }));
  return all.sort((a, b) => b.created.localeCompare(a.created));
}

export default handle('*', async (req, context) => {
  if (!isAdmin(req)) return fail(401, 'Please sign in again.');
  const route = `${req.method} ${context.params.action}`;
  if (route === 'GET galleries') return json({ galleries: await galleries() });

  const data = await body(req);
  if (route === 'POST galleries') {
    const title = String(data.title ?? '').trim().slice(0, 80);
    if (!title) return fail(400, 'Please type a client name.');
    if (!goodPassword(data.password)) return fail(400, PASSWORD_RULE);
    const code = newCode(title);
    await writeJson(metaKey(code), { title, created: new Date().toISOString(), password: await hashPassword(data.password) });
    return json({ gallery: code });
  }

  const code = data.gallery;
  const meta = isCode(code) ? await readJson(metaKey(code)) : null;
  if (!meta) return fail(404, 'That gallery was not found.');

  if (route === 'POST uploads') {
    const files = Array.isArray(data.files) ? data.files.slice(0, 50) : [];
    const uploads = files.map((f) => ({ file: f, key: uploadKey(code, f ?? {}) }));
    if (!uploads.length || uploads.some((u) => !u.key)) return fail(400, 'Only JPEG, PNG or WebP photos and one .zip file can be uploaded.');
    // A new ZIP replaces the old one.
    const zips = uploads.filter((u) => u.file.kind === 'zip');
    if (zips.length) {
      const old = await list(`${prefix(code)}zip/`);
      await Promise.all(old.filter((o) => o.key !== zips[0].key).map((o) => remove(o.key)));
    }
    return json({ uploads: uploads.map((u) => ({ url: uploadUrl(u.key, u.file.type), headers: { 'content-type': u.file.type } })) });
  }
  if (route === 'POST password') {
    if (!goodPassword(data.password)) return fail(400, PASSWORD_RULE);
    await writeJson(metaKey(code), { ...meta, password: await hashPassword(data.password) });
    return json({ ok: true });
  }
  if (route === 'POST delete') {
    // A batch at a time, to stay inside the function time limit. meta.json goes last.
    const keys = (await list(prefix(code))).map((o) => o.key).filter((k) => k !== metaKey(code));
    await Promise.all(keys.slice(0, 40).map(remove));
    if (keys.length <= 40) await remove(metaKey(code));
    return json({ remaining: Math.max(0, keys.length - 40) });
  }
  return fail(404, 'Not found.');
});

export const config = { path: '/api/admin/:action(galleries|uploads|password|delete)' };
