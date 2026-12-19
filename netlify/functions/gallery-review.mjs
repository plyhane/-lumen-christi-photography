import { clientGallery } from '../lib/client.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { cleanReview, MAX_REVIEW, saveReview } from '../lib/reviews.mjs';

export default handle('POST', async (req) => {
  const { response, code, meta } = await clientGallery(req);
  if (response) return response;
  const { text } = await body(req);
  const review = typeof text === 'string' ? cleanReview(text) : '';
  if (!review) return fail(400, 'Please write something first.');
  if (review.length > MAX_REVIEW) return fail(400, `Please keep it under ${MAX_REVIEW} characters.`);
  const result = await saveReview(code, meta.title, review);
  if (result === 'full') return fail(409, 'This gallery already has all the reviews it can hold. Thank you!');
  if (result !== 'saved') return fail(503, 'We could not save your review. Please try again.');
  return json({ ok: true });
});

export const config = {
  path: '/api/gallery/review',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
