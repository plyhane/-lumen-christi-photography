export function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`missing environment variable ${name}`);
  return value;
}

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });

export const fail = (status, error) => json({ error }, status);

export async function body(req) {
  try {
    const value = await req.json();
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

// Wraps a handler so setup mistakes show a plain message and details stay in the Netlify log.
export const handle = (method, fn) => async (req, context) => {
  if (req.method !== method && method !== '*') return fail(405, 'Not allowed.');
  try {
    return await fn(req, context);
  } catch (e) {
    console.error(e.message);
    return fail(500, 'Something went wrong on our side. Please try again later.');
  }
};
