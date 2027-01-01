// Runs on Netlify before each publish (see netlify.toml). It changes the files in place,
// so never commit what it writes. Run it locally only on a copy: `node scripts/build-site.mjs --dir <copy>`.
//
// 1. The site's address is one setting. Netlify sets URL to the site's main address, which becomes
//    the new domain once it is made the primary domain in Netlify. SITE_URL, if set, wins.
// 2. The portfolio photos are written into the homepage, so search engines see them without running scripts.
// 3. sitemap.xml lists the pages and the portfolio photos.
// 4. GOOGLE_SITE_VERIFICATION, if set, adds Google Search Console's ownership tag to the homepage.
// 5. Once the site has its own main address, the old netlify.app address forwards to it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_ORIGIN = 'https://lumenchristiphotography.netlify.app';
export const PAGES = ['/', '/bookings', '/shop'];

export function siteOrigin(env = process.env) {
  const raw = (env.SITE_URL || env.URL || DEFAULT_ORIGIN).trim();
  let url;
  try { url = new URL(raw); } catch { throw new Error(`Site address is not a web address: ${raw}`); }
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new Error(`Site address must start with https://: ${raw}`);
  if (url.pathname !== '/' || url.search || url.hash) throw new Error(`Site address must be just the domain, like https://example.com: ${raw}`);
  return url.origin;
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sitePath = (path) => '/' + String(path).replace(/^\//, '');
// Same markup as loadGalleries() in index.html, which replaces it once the page runs.
const sized = (path, width) => '/.netlify/images?url=' + encodeURIComponent(sitePath(path)) + '&w=' + width;
export const tile = (item) => `<button class="tile" data-full="${escapeHtml(item.image)}" aria-label="View ${escapeHtml(item.title)}"><img draggable="false" loading="lazy" src="${escapeHtml(sized(item.image, 800))}" data-original="${escapeHtml(item.image)}" alt="${escapeHtml(item.alt || item.title)}"><span>${escapeHtml(item.title)}</span></button>`;

// An empty gallery's whole section starts hidden, as loadGalleries() does once the page runs.
export function fillGalleries(html, galleries) {
  return html
    .replace(/(<div class="[^"]*" data-gallery="(\w+)">)[\s\S]*?(<\/div>)/g, (_, open, name, close) =>
      open + (galleries[name] || []).map(tile).join('') + close)
    .replace(/<section( hidden)?( [^>]*>)((?:(?!<section)[\s\S])*?data-gallery="(\w+)")/g, (_, hidden, rest, inside, name) =>
      `<section${galleries[name]?.length ? '' : ' hidden'}${rest}${inside}`);
}

export function sitemap(origin, galleries) {
  const photos = Object.values(galleries).flat();
  const url = (path) => {
    const images = path === '/' ? photos.map((p) => `\n    <image:image><image:loc>${escapeHtml(origin + sitePath(p.image))}</image:loc></image:image>`).join('') : '';
    return `  <url>\n    <loc>${origin}${path}</loc>${images}\n  </url>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${PAGES.map(url).join('\n')}
</urlset>
`;
}

export function verificationTag(env = process.env) {
  const token = (env.GOOGLE_SITE_VERIFICATION || '').trim();
  if (!token) return '';
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(token)) throw new Error('GOOGLE_SITE_VERIFICATION should be only the code inside content="…", not the whole tag.');
  return `<meta name="google-site-verification" content="${token}">\n`;
}

// Netlify forwards between the bare domain and www by itself, but not from the netlify.app address.
// Only that exact address is matched, so deploy previews (deploy-preview-N--…netlify.app) are not.
export function forwardRule(origin) {
  return origin === DEFAULT_ORIGIN ? '' : `# The old address forwards to the main one (added on publish by scripts/build-site.mjs).\n${DEFAULT_ORIGIN}/*  ${origin}/:splat  301!\n`;
}

export function build(dir, env = process.env) {
  const origin = siteOrigin(env);
  const galleries = JSON.parse(readFileSync(join(dir, 'content/galleries.json'), 'utf8'));
  const swap = (text) => text.replaceAll(DEFAULT_ORIGIN, origin);
  for (const file of ['index.html', 'bookings.html', 'robots.txt']) {
    let text = swap(readFileSync(join(dir, file), 'utf8'));
    if (file === 'index.html') text = fillGalleries(text, galleries).replace('<meta charset="utf-8">\n', (m) => m + verificationTag(env));
    writeFileSync(join(dir, file), text);
  }
  writeFileSync(join(dir, 'sitemap.xml'), sitemap(origin, galleries));
  // First in the file, so it wins over every other rule. Added once, however often this runs.
  const redirects = readFileSync(join(dir, '_redirects'), 'utf8');
  const rule = forwardRule(origin);
  if (rule && !redirects.includes(rule)) writeFileSync(join(dir, '_redirects'), rule + redirects);
  return origin;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf('--dir');
  if (at < 0 && process.env.NETLIFY !== 'true') {
    console.error('This changes files in place. On your own computer, run it on a copy: node scripts/build-site.mjs --dir <copy>');
    process.exit(1);
  }
  console.log('Site address:', build(at < 0 ? '.' : process.argv[at + 1]));
}
