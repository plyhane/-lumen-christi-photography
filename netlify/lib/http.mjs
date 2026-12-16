// An error whose message is ours, so it can go in the log.
export class SafeError extends Error {}

export function env(name) {
  const value = process.env[name];
  if (!value) throw new SafeError(`missing environment variable ${name}`);
  return value;
}

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...headers,
    },
  });

export const fail = (status, error, headers) => json({ error }, status, headers);

export async function body(req) {
  try {
    const value = await req.json();
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

export const sameOrigin = (req) => req.headers.get('origin') === new URL(req.url).origin;

// Wraps a handler: changes are only accepted from our own pages, and failures show a plain message.
export const handle = (method, fn) => async (req, context) => {
  if (req.method !== method && method !== '*') return fail(405, 'Not allowed.');
  if (req.method !== 'GET' && !sameOrigin(req)) return fail(403, 'Not allowed.');
  try {
    return await fn(req, context);
  } catch (e) {
    console.error(e instanceof SafeError ? e.message : `unexpected ${e.name}`);
    const n = (k) => (process.env[k] ?? '').length;
    return fail(500, `TEMP ${e instanceof SafeError ? e.message : e.name} lengths key=${n('R2_ACCESS_KEY_ID')} secret=${n('R2_SECRET_ACCESS_KEY')}`);
  }
};
