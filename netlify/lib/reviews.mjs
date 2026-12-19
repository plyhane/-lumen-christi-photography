// Client reviews: private notes to the owner, one small file each, never shown on the website.
// They live outside the gallery's own folder, so deleting a gallery does not delete its reviews.
import { list, readJson, remove, writeIf } from './store.mjs';

const ROOT = '_private/reviews/';
export const MAX_REVIEW = 1000;
// Fixed numbered places, each written only if empty, so a gallery can never hold more than this many.
export const MAX_REVIEWS = 5;
const ID = /^[a-z0-9-]{1,60}\/[1-5]$/;

// Keeps line breaks; drops control characters and the invisible marks that can reorder text on screen.
export const cleanReview = (text) =>
  String(text).replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n]|[\u202a-\u202e\u2066-\u2069]/gu, '').trim();

// Returns 'saved', 'full', or 'busy' if the storage refused every free place just now.
export async function saveReview(code, title, text) {
  const taken = new Set((await list(`${ROOT}${code}/`)).map((o) => o.key));
  const free = Array.from({ length: MAX_REVIEWS }, (_, i) => `${ROOT}${code}/${i + 1}`).filter((key) => !taken.has(key));
  if (!free.length) return 'full';
  const review = { title, text, sent: new Date().toISOString() };
  for (const key of free) if (await writeIf(key, review, null)) return 'saved';
  return 'busy';
}

export async function allReviews() {
  const keys = (await list(ROOT)).map((o) => o.key);
  const found = await Promise.all(keys.map(async (key) => ({ id: key.slice(ROOT.length), ...(await readJson(key)) })));
  return found.filter((r) => r.text).sort((a, b) => String(b.sent).localeCompare(String(a.sent)));
}

export async function removeReview(id) {
  if (typeof id !== 'string' || !ID.test(id)) return false;
  await remove(ROOT + id);
  return true;
}
