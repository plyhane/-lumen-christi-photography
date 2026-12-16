import { readToken, version } from '../lib/auth.mjs';
import { contents, isCode, metaKey, prefix } from '../lib/gallery.mjs';
import { fail, handle, json } from '../lib/http.mjs';
import { downloadUrl, list, readJson } from '../lib/store.mjs';

const HOUR = 3600;

export default handle('GET', async (req) => {
  const claims = readToken(req);
  const meta = claims && isCode(claims.sub) ? await readJson(metaKey(claims.sub)) : null;
  if (!meta || claims.ver !== version(meta.password.hash)) return fail(401, 'Please sign in again.');
  const { photos, zip } = contents(claims.sub, await list(prefix(claims.sub)));
  return json({
    title: meta.title,
    linksExpireAt: new Date(Date.now() + HOUR * 1000).toISOString(),
    photos: photos.map((p) => ({
      name: p.name,
      size: p.size,
      thumbUrl: downloadUrl(p.thumbKey, null, HOUR),
      viewUrl: downloadUrl(p.key, null, HOUR),
      downloadUrl: downloadUrl(p.key, p.name, HOUR),
    })),
    zip: zip && { size: zip.size, downloadUrl: downloadUrl(zip.key, zip.name, HOUR) },
  });
});

export const config = { path: '/api/gallery/photos' };
