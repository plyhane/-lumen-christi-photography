// Wrong-guess limits, kept in the bucket so every copy of a function sees the same counts.
// An attempt is counted BEFORE the password is checked, so parallel guesses cannot slip through.
import { mac } from './auth.mjs';
import { fail } from './http.mjs';
import { readTagged, remove, writeIf } from './store.mjs';

const WINDOW = 15 * 60_000;
const PER_VISITOR_AND_TARGET = 5;
const PER_VISITOR = 30;

const keyFor = (text) => `_private/throttle/${mac('throttle:' + text)}`;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

// Adds `step` to a counter. Returns the new count, or how long to wait if the limit is reached.
async function add(key, step, limit = Infinity) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const now = Date.now();
    const current = await readTagged(key);
    const live = current && current.value.until > now ? current.value : { count: 0, until: now + WINDOW };
    if (step > 0 && live.count >= limit) return { wait: Math.ceil((live.until - now) / 1000) };
    const count = Math.max(0, live.count + step);
    // Reaching the limit starts a full block.
    const until = count >= limit ? now + WINDOW : live.until;
    if (await writeIf(key, { count, until }, current?.etag)) return { count };
    await pause(20 + Math.random() * 80 * (attempt + 1));
  }
  return { wait: 5 };
}

// Runs `check` (returns true for the right password). Returns { ok } or a 429 response.
export async function guarded(context, target, check) {
  const mine = keyFor(`${context.ip}|${target}`);
  const visitor = keyFor(context.ip);
  const everyone = keyFor(`all|${target}`);
  for (const [key, limit] of [[visitor, PER_VISITOR], [mine, PER_VISITOR_AND_TARGET]]) {
    const { wait } = await add(key, 1, limit);
    if (wait) {
      console.warn('sign-in throttled');
      return { response: fail(429, 'Too many tries. Please wait 15 minutes and try again.', { 'retry-after': String(wait) }) };
    }
  }
  // Guesses spread over many addresses slow everyone down a little, but never lock the client out.
  const failures = await readTagged(everyone);
  const recent = failures && failures.value.until > Date.now() ? failures.value.count : 0;
  if (recent > 10) await pause(Math.min(4000, (recent - 10) * 250));

  const ok = await check();
  if (ok) {
    await remove(mine);
    await add(visitor, -1);
  } else {
    console.warn('sign-in failed');
    await add(everyone, 1);
  }
  return { ok };
}
