import { checkPassword, hashPassword, makeToken, version } from '../lib/auth.mjs';
import { isCode, metaKey } from '../lib/gallery.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { readJson } from '../lib/store.mjs';

const WRONG = 'That gallery code or password is not right.';

export default handle('POST', async (req) => {
  const { gallery, password } = await body(req);
  if (typeof password !== 'string' || password.length > 200) return fail(401, WRONG);
  const code = String(gallery ?? '').trim().toLowerCase();
  const meta = isCode(code) ? await readJson(metaKey(code)) : null;
  if (!meta) {
    await hashPassword(password); // same work either way, so timing does not reveal which codes exist
    return fail(401, WRONG);
  }
  if (!(await checkPassword(password, meta.password))) return fail(401, WRONG);
  return json({ token: makeToken(code, version(meta.password.hash), 12), title: meta.title });
});

export const config = {
  path: '/api/gallery/login',
  rateLimit: { windowLimit: 8, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
