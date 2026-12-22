// Runtime-agnostic smoke test of the built ESM entry (no Node-only APIs), used by the Bun and
// Deno CI jobs:  `bun scripts/smoke-runtime.mjs`  /  `deno run --allow-read scripts/smoke-runtime.mjs`
// (and runnable with `node scripts/smoke-runtime.mjs`).
import * as lib from '../dist/index.js';

function assert(condition, message) {
  if (!condition) throw new Error(`smoke-runtime: ${message}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (const name of [
  'debounce',
  'throttle',
  'asyncDebounce',
  'asyncThrottle',
  'rafThrottle',
  'keyedDebounce',
  'batchDebounce',
  'asyncBatchDebounce',
  'rateLimit'
]) {
  assert(typeof lib[name] === 'function', `${name} is exported`);
}

const calls = [];
const d = lib.debounce((x) => calls.push(x), 5);
d(1);
d(2);
await sleep(30);
assert(calls.length === 1 && calls[0] === 2, 'debounce trailing call');

const t = lib.throttle((x) => calls.push(x), 5);
t(3);
assert(calls.at(-1) === 3, 'throttle leading call');

const search = lib.asyncDebounce(async (signal, q) => {
  await sleep(5);
  if (signal.aborted) throw new Error('aborted');
  return `R:${q}`;
}, 5);
const stale = search('a').catch((error) => error.name);
const fresh = search('ab');
assert((await fresh) === 'R:ab', 'asyncDebounce resolves the latest call');
assert((await stale) === 'AbortError', 'asyncDebounce rejects superseded calls with AbortError');

const batches = [];
const add = lib.batchDebounce((items) => batches.push(items), 5, { maxSize: 2 });
add('x');
add('y');
assert(batches.length === 1 && batches[0].length === 2, 'batchDebounce maxSize flush');

const quota = lib.rateLimit((s) => s, { limit: 10, window: 60_000, cost: (s) => s.length });
assert(quota('abcdef') === 'abcdef', 'rateLimit allows within budget');
assert(quota('abcdef') === undefined, 'rateLimit rejects over budget');
assert(quota.remaining() === 4, 'rateLimit remaining');

const raf = lib.rafThrottle((x) => calls.push(x));
raf('frame');
await sleep(40);
assert(calls.at(-1) === 'frame', 'rafThrottle runs (requestAnimationFrame or setTimeout fallback)');

console.log('runtime smoke test passed');
