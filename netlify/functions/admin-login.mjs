import { makeToken, sameText, version } from '../lib/auth.mjs';
import { body, env, fail, handle, json } from '../lib/http.mjs';

export default handle('POST', async (req) => {
  const { password } = await body(req);
  const expected = env('GALLERY_ADMIN_PASSWORD');
  if (expected.length < 16) throw new Error('GALLERY_ADMIN_PASSWORD must be at least 16 characters');
  if (typeof password !== 'string' || !sameText(password, expected)) return fail(401, 'That password is not right.');
  return json({ token: makeToken('#admin', version(expected), 8) });
});

export const config = {
  path: '/api/admin/login',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
