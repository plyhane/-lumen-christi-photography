import { checkOwnerPassword, ownerVersion, startSession } from '../lib/auth.mjs';
import { body, fail, handle, json } from '../lib/http.mjs';
import { guarded } from '../lib/throttle.mjs';

export default handle('POST', async (req, context) => {
  const { password } = await body(req);
  const result = await guarded(context, '#owner', () =>
    checkOwnerPassword(typeof password === 'string' && password.length <= 200 ? password : ''));
  if (result.response) return result.response;
  if (!result.ok) return fail(401, 'That password is not right.');
  const session = await startSession('owner', '#owner', ownerVersion());
  return json({ ok: true }, 200, { 'set-cookie': session.cookie });
});

export const config = {
  path: '/api/admin/login',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
