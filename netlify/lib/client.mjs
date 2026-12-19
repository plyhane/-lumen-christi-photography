import { readSession, version } from './auth.mjs';
import { CLOSED, isClosed, isCode, metaKey } from './gallery.mjs';
import { fail } from './http.mjs';
import { readJson } from './store.mjs';

// The gallery a signed-in client may use. It comes only from the session, never from anything the browser sends.
// Returns { code, meta }, or { response } to send back when there is no open gallery for this visitor.
export async function clientGallery(req) {
  const session = await readSession(req, 'client');
  const meta = session && isCode(session.sub) ? await readJson(metaKey(session.sub)) : null;
  if (!meta?.enabled || session.ver !== version(meta.password)) return { response: fail(401, 'Please sign in again.') };
  if (isClosed(meta)) return { response: fail(401, CLOSED) };
  return { code: session.sub, meta };
}
