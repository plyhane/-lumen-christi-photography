import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, forwardRule, siteOrigin, verificationTag, DEFAULT_ORIGIN } from '../../scripts/build-site.mjs';

const root = new URL('../../', import.meta.url).pathname;
function copy() {
  const dir = mkdtempSync(join(tmpdir(), 'site-'));
  for (const f of ['index.html', 'bookings.html', 'robots.txt', 'sitemap.xml', '_redirects', 'content']) cpSync(join(root, f), join(dir, f), { recursive: true });
  return dir;
}
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');

test('the site address is one setting: SITE_URL, else Netlify URL, else the current address', () => {
  assert.equal(siteOrigin({}), DEFAULT_ORIGIN);
  assert.equal(siteOrigin({ URL: 'https://www.example.com' }), 'https://www.example.com');
  assert.equal(siteOrigin({ URL: 'https://a.netlify.app', SITE_URL: 'https://example.com/' }), 'https://example.com');
  for (const bad of ['http://example.com', 'example.com', 'https://example.com/shop', 'https://example.com/?a=1'])
    assert.throws(() => siteOrigin({ SITE_URL: bad }), /Site address/);
});

test('a new domain replaces every use of the old address', () => {
  const dir = copy();
  build(dir, { URL: 'https://www.example.com' });
  for (const f of ['index.html', 'bookings.html', 'robots.txt', 'sitemap.xml']) {
    assert.ok(!read(dir, f).includes('netlify.app'), f);
    assert.ok(read(dir, f).includes('https://www.example.com'), f);
  }
  const ld = JSON.parse(read(dir, 'index.html').match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(ld['@graph'][0].url, 'https://www.example.com/');
  assert.match(read(dir, 'robots.txt'), /^Sitemap: https:\/\/www\.example\.com\/sitemap\.xml$/m);
});

test('the homepage carries every portfolio photo with its description, and the sitemap lists them', () => {
  const dir = copy();
  build(dir, {});
  const html = read(dir, 'index.html');
  const photos = Object.values(JSON.parse(read(dir, 'content/galleries.json'))).flat();
  assert.equal((html.match(/<button class="tile" data-full="[^$]/g) || []).length, photos.length, "one tile per photo (the page script template does not count)");
  for (const p of photos) assert.ok(html.includes(`alt="${p.alt}"`), p.title);
  const map = read(dir, 'sitemap.xml');
  assert.equal((map.match(/<image:loc>/g) || []).length, photos.length);
  assert.match(map, /<loc>https:\/\/lumenchristiphotography\.netlify\.app\/bookings<\/loc>/);
  assert.match(map, /<loc>https:\/\/lumenchristiphotography\.netlify\.app\/shop<\/loc>/);
});

test('photo text is escaped, and building twice gives the same page', () => {
  const dir = copy();
  writeFileSync(join(dir, 'content/galleries.json'), JSON.stringify({ nature: [{ title: '<b>"x"</b>', image: 'images/a&b.jpg', alt: '' }] }));
  build(dir, {});
  const once = read(dir, 'index.html');
  assert.ok(once.includes('aria-label="View &lt;b&gt;&quot;x&quot;&lt;/b&gt;"'));
  assert.ok(once.includes('alt="&lt;b&gt;&quot;x&quot;&lt;/b&gt;"'), 'an empty description falls back to the title');
  assert.ok(!once.includes('<b>"x"'));
  assert.ok(read(dir, 'sitemap.xml').includes('images/a&amp;b.jpg'));
  build(dir, {});
  assert.equal(read(dir, 'index.html'), once);
});

test('a gallery with no photos starts hidden, one with photos does not', () => {
  const dir = copy();
  build(dir, {});
  const html = read(dir, 'index.html');
  assert.match(html, /<section hidden class="gallery-section alt" id="portraits">/);
  assert.match(html, /<section class="gallery-section" id="nature">/);
  writeFileSync(join(dir, 'content/galleries.json'), JSON.stringify({ portraits: [{ title: 'P', image: 'images/p.jpg', alt: 'p' }] }));
  build(dir, {});
  assert.match(read(dir, 'index.html'), /<section class="gallery-section alt" id="portraits">/);
  assert.match(read(dir, 'index.html'), /<section hidden class="gallery-section" id="nature">/);
});

test('Google ownership tag: added only when set, and only the code is accepted', () => {
  assert.equal(verificationTag({}), '');
  assert.equal(verificationTag({ GOOGLE_SITE_VERIFICATION: 'abcDEF_123-xyz' }), '<meta name="google-site-verification" content="abcDEF_123-xyz">\n');
  assert.throws(() => verificationTag({ GOOGLE_SITE_VERIFICATION: '<meta name="google-site-verification" content="abc">' }), /only the code/);
  const dir = copy();
  build(dir, { GOOGLE_SITE_VERIFICATION: 'abcDEF_123-xyz' });
  assert.match(read(dir, 'index.html'), /<meta charset="utf-8">\n<meta name="google-site-verification" content="abcDEF_123-xyz">/);
});

test('the old netlify.app address forwards to the main one, only once a main domain is set', () => {
  const before = readFileSync(join(root, '_redirects'), 'utf8');
  const dir = copy();
  build(dir, {});
  assert.equal(read(dir, '_redirects'), before, 'no main domain yet: no rule, so no loop');
  assert.equal(forwardRule(DEFAULT_ORIGIN), '');
  build(dir, { URL: 'https://lumenchristiphotography.com' });
  build(dir, { URL: 'https://lumenchristiphotography.com' });
  const after = read(dir, '_redirects');
  const lines = after.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(lines[0], 'https://lumenchristiphotography.netlify.app/*  https://lumenchristiphotography.com/:splat  301!', 'first rule, so it wins');
  assert.equal(after.match(/301!/g).length, 1, 'added once');
  assert.ok(after.endsWith(before), 'the other rules stay as they were');
  assert.ok(!/deploy-preview|\*\.netlify\.app/.test(after), 'previews are not matched');
});
