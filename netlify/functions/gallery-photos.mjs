import { clientGallery } from '../lib/client.mjs';
import { contents, prefix } from '../lib/gallery.mjs';
import { handle, json } from '../lib/http.mjs';
import { downloadUrl, LINK_SECONDS, list } from '../lib/store.mjs';

export default handle('GET', async (req) => {
  const { response, code, meta } = await clientGallery(req);
  if (response) return response;
  const { photos, zip } = contents(code, await list(prefix(code)));
  return json({
    gallery: code, // so the page can tell if another tab has signed in to a different gallery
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
