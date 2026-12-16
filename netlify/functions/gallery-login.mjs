import { checkPassword, hashPassword, startSession, version } from '../lib/auth.mjs';
import { CLOSED, isClosed, isCode, metaKey } from '../lib/gallery.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { readJson } from '../lib/store.mjs';
import { guarded } from '../lib/throttle.mjs';

const WRONG = 'That gallery code or password is not right.';

export default handle('POST', async (req, context) => {
  const { gallery, password } = await body(req);
  if (typeof password !== 'string' || password.length > 200) return fail(401, WRONG);
  const code = String(gallery ?? '').trim().toLowerCase().slice(0, 60);
  let meta = null;
  const result = await guarded(context, code, async () => {
    meta = isCode(code) ? await readJson(metaKey(code)) : null;
    if (meta?.enabled) return checkPassword(password, meta.password);
    await hashPassword(password || '-'); // same work either way, so timing does not reveal which codes exist
    return false;
  });
  if (result.response) return result.response;
  if (!result.ok) return fail(401, WRONG);
  // Only someone with the right password learns that the gallery has closed.
  if (isClosed(meta)) return fail(403, CLOSED);
  const session = await startSession('client', code, version(meta.password));
  return json({ title: meta.title }, 200, { 'set-cookie': session.cookie });
});

export const config = {
  path: '/api/gallery/login',
  rateLimit: { windowLimit: 8, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
