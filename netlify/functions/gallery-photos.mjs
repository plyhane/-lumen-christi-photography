import { readSession, version } from '../lib/auth.mjs';
import { CLOSED, contents, isClosed, isCode, metaKey, prefix } from '../lib/gallery.mjs';
import { fail, handle, json } from '../lib/http.mjs';
import { downloadUrl, LINK_SECONDS, list, readJson } from '../lib/store.mjs';

// Which gallery is shown comes only from the signed-in session, never from anything the browser sends.
export default handle('GET', async (req) => {
  const session = await readSession(req, 'client');
  const meta = session && isCode(session.sub) ? await readJson(metaKey(session.sub)) : null;
  if (!meta?.enabled || session.ver !== version(meta.password)) return fail(401, 'Please sign in again.');
  if (isClosed(meta)) return fail(401, CLOSED);
  const { photos, zip } = contents(session.sub, await list(prefix(session.sub)));
  return json({
    title: meta.title,
    linksExpireAt: new Date(Date.now() + LINK_SECONDS * 1000).toISOString(),
    photos: photos.map((p) => ({
      name: p.name,
      size: p.size,
      thumbUrl: downloadUrl(p.thumbKey),
      viewUrl: downloadUrl(p.key),
      downloadUrl: downloadUrl(p.key, p.name),
    })),
    zip: zip && { size: zip.size, downloadUrl: downloadUrl(zip.key, zip.name) },
  });
});

export const config = { path: '/api/gallery/photos' };
