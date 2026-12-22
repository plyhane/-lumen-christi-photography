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
// anyOrigin is only for calls from another server that proves itself another way (Stripe's signed webhook).
export const handle = (method, fn, { anyOrigin = false } = {}) => async (req, context) => {
  if (req.method !== method && method !== '*') return fail(405, 'Not allowed.');
  if (req.method !== 'GET' && !anyOrigin && !sameOrigin(req)) return fail(403, 'Not allowed.');
  try {
    return await fn(req, context);
  } catch (e) {
    console.error(e instanceof SafeError ? e.message : `unexpected ${e.name}`);
    return fail(500, 'Something went wrong on our side. Please try again later.');
  }
};
