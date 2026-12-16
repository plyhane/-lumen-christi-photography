import { endSession } from '../lib/auth.mjs';
import { handle, json } from '../lib/http.mjs';

export default handle('POST', async (req) => json({ ok: true }, 200, { 'set-cookie': await endSession(req, 'client') }));

export const config = { path: '/api/gallery/logout' };
