// Smoke test for the built package (run after `npm run build`):
//  - ESM, CommonJS and UMD core bundles load and work (incl. batchDebounce/asyncBatchDebounce)
//  - Optional React subpath starts with `"use client";` at byte 0 and exports all 5 hooks
//  - Published declarations contain zero Node-only leaks (`Buffer`, `BufferEncoding`, `NodeJS.`)
//  - Published declarations type-check for ESM + CJS consumers using
//    `moduleResolution: node16`, both WITHOUT (`lib: es2020, dom`, `skipLibCheck: false`)
//    and WITH the `esnext.disposable` lib.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const distPath = fileURLToPath(new URL('dist/', root));
const require = createRequire(import.meta.url);
const names = [
  'debounce',
  'throttle',
  'asyncDebounce',
  'asyncThrottle',
  'rafThrottle',
  'keyedDebounce',
  'batchDebounce',
  'asyncBatchDebounce',
  'rateLimit'
];
const reactNames = [
  'useDebouncedValue',
  'useThrottledValue',
  'useDebouncedCallback',
  'useThrottledCallback',
  'useAsyncDebounce'
];

function check(label, mod) {
  for (const name of names) assert.equal(typeof mod[name], 'function', `${label}: ${name}`);
  const calls = [];
  const d = mod.debounce((x) => calls.push(x), 0);
  d(1);
  d(2);
  assert.equal(d.flush(), 1, `${label}: flush returns the call count`);
  assert.deepEqual(calls, [2], `${label}: debounce`);
  assert.equal(d.isPending(), false, `${label}: isPending`);
  d.dispose();

  const batches = [];
  const b = mod.batchDebounce((items) => {
    batches.push(items);
    return items.length;
  }, 50, { maxSize: 2 });
  assert.equal(b('a'), undefined, `${label}: batchDebounce buffering`);
  assert.equal(b('b'), 2, `${label}: batchDebounce maxSize flush`);
  assert.deepEqual(
    batches.map((items) => Array.from(items)),
    [['a', 'b']],
    `${label}: batchDebounce items`
  );
  assert.equal(b.size(), 0, `${label}: batchDebounce size`);
  b.dispose();

  const ad = mod.asyncDebounce(async (_signal, x) => x, 10);
  assert.equal(typeof ad.getState, 'function', `${label}: asyncDebounce.getState`);
  assert.equal(typeof ad.subscribe, 'function', `${label}: asyncDebounce.subscribe`);
  assert.equal(ad.getState(), ad.getState(), `${label}: referentially stable getState snapshot`);
  ad.dispose();

  const rl = mod.rateLimit((x) => x * 2, { limit: 1, window: 60_000 });
  assert.equal(rl(2), 4, `${label}: rateLimit allows the first call`);
  assert.equal(rl(3), undefined, `${label}: rateLimit rejects over the limit`);
  assert.equal(rl.remaining(), 0, `${label}: rateLimit.remaining`);
  rl.dispose();

  const tokens = mod.rateLimit((s) => s, { limit: 10, window: 60_000, cost: (s) => s.length });
  assert.equal(tokens('abcdef'), 'abcdef', `${label}: rateLimit cost allows`);
  assert.equal(tokens('abcdef'), undefined, `${label}: rateLimit cost rejects`);
  assert.equal(tokens.remaining(), 4, `${label}: rateLimit cost remaining`);
  assert.throws(() => mod.rateLimit(() => 0, { window: 1000 }), (e) => e.name === 'TypeError', `${label}: rateLimit validation`);
  const off = mod.rateLimit(() => 'ran', { limit: 0, window: 1000 });
  assert.equal(off(), undefined, `${label}: rateLimit limit 0 rejects (1.7 semantics)`);
  assert.equal(off.msUntilNextSlot(), Infinity, `${label}: rateLimit limit 0 never fits`);
}

const esm = await import(new URL('dist/index.js', root));
check('esm', esm);
assert.equal(typeof esm.default.debounce, 'function', 'esm default export');
assert.equal(typeof esm.default.batchDebounce, 'function', 'esm default batchDebounce');
assert.equal(typeof esm.default.asyncBatchDebounce, 'function', 'esm default asyncBatchDebounce');
assert.equal(typeof esm.default.rateLimit, 'function', 'esm default rateLimit');

check('cjs', require('../dist/index.cjs'));

// onError marks fire-and-forget rejections as handled; without onError (or when onError throws)
// they stay unhandled exactly as in 1.7.0. Observable only in plain Node (Jest intercepts it).
{
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason.message);
  process.on('unhandledRejection', onUnhandled);
  const failing = async () => {
    throw new Error('fn');
  };
  esm.asyncDebounce(failing, 0, { onError: () => {} })();
  esm.asyncThrottle(failing, 0, { onError: () => {} })();
  esm.asyncBatchDebounce(failing, 0, { onError: () => {} })('item');
  esm.asyncDebounce(failing, 0)();
  esm.asyncDebounce(failing, 0, {
    onError: () => {
      throw new Error('onError');
    }
  })();
  await new Promise((resolve) => setTimeout(resolve, 30));
  await new Promise((resolve) => setImmediate(resolve));
  process.off('unhandledRejection', onUnhandled);
  assert.deepEqual(unhandled.sort(), ['fn', 'onError'], 'unhandled rejections only without a handling onError');
}

// Entry points share one core chunk (no duplicated implementation when both are imported).
{
  const indexEsm = readFileSync(new URL('dist/index.js', root), 'utf8');
  const indexCjs = readFileSync(new URL('dist/index.cjs', root), 'utf8');
  assert.match(indexEsm, /from '\.\/core\.js'/, 'dist/index.js imports ./core.js');
  assert.match(indexCjs, /require\('\.\/core\.cjs'\)/, 'dist/index.cjs requires ./core.cjs');
  assert.doesNotMatch(indexEsm, /function debounce\(/, 'dist/index.js must not inline the implementation');
}

const umdSource = readFileSync(new URL('dist/index.umd.min.js', root), 'utf8');
const sandbox = { setTimeout, clearTimeout, AbortController };
sandbox.globalThis = sandbox;
vm.runInNewContext(umdSource, sandbox);
check('umd', sandbox.DebounceThrottle);
{
  // Browser-like realm without `process`: the development warning must stay silent.
  const warnings = [];
  sandbox.console = { warn: (...a) => warnings.push(a.join(' ')) };
  sandbox.DebounceThrottle.rateLimit(() => 0, { limit: 1, window: 0 });
  assert.deepEqual(warnings, [], 'umd: no rateLimit warning without process');
}

// Verify `"use client";` at byte 0 of React ESM and CJS outputs
const reactEsm = readFileSync(new URL('dist/react.js', root), 'utf8');
const reactCjs = readFileSync(new URL('dist/react.cjs', root), 'utf8');
assert.ok(reactEsm.startsWith('"use client";\n'), 'dist/react.js must start with "use client"; at byte 0');
assert.ok(reactCjs.startsWith('"use client";\n'), 'dist/react.cjs must start with "use client"; at byte 0');
assert.ok(reactEsm.includes("from 'react'"), 'dist/react.js must keep react external');
assert.match(reactEsm, /from '\.\/core\.js'/, 'dist/react.js reuses the shared core chunk');
assert.match(reactCjs, /require\('\.\/core\.cjs'\)/, 'dist/react.cjs reuses the shared core chunk');
assert.doesNotMatch(reactEsm, /function debounce\(/, 'dist/react.js must not inline core code');
assert.ok(!readFileSync(new URL('dist/core.js', root), 'utf8').includes('use client'), 'core chunk has no "use client"');
for (const name of reactNames) {
  assert.ok(reactEsm.includes(name), `dist/react.js exports ${name}`);
}

// Verify CJS React bundle loads cleanly with a stubbed `react` peer
const reactStub = {
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useInsertionEffect: () => {},
  useRef: (init) => ({ current: init }),
  useCallback: (fn) => fn,
  useSyncExternalStore: (_sub, getSnap, getServerSnap) => (getServerSnap ? getServerSnap() : getSnap())
};
const cjsModule = { exports: {} };
const cjsWrapper = new Function(
  'exports',
  'require',
  'module',
  '__filename',
  '__dirname',
  reactCjs
);
cjsWrapper(
  cjsModule.exports,
  (id) => {
    if (id === 'react') return reactStub;
    if (id === './core.cjs') return require('../dist/core.cjs');
    throw new Error(`Unexpected require in dist/react.cjs: ${id}`);
  },
  cjsModule,
  fileURLToPath(new URL('dist/react.cjs', root)),
  distPath
);
for (const name of reactNames) {
  assert.equal(typeof cjsModule.exports[name], 'function', `react cjs: ${name}`);
}
assert.equal(cjsModule.exports.useDebouncedValue('ssr', 100), 'ssr', 'react cjs SSR useDebouncedValue');
assert.equal(cjsModule.exports.useThrottledValue('ssr', 100), 'ssr', 'react cjs SSR useThrottledValue');

// With the real `react` peer installed (devDependency), the ESM React entry loads and shares
// the very same core module instance as the root entry.
{
  let hasReact = true;
  try {
    require.resolve('react');
  } catch {
    hasReact = false;
  }
  if (hasReact) {
    const reactMod = await import(new URL('dist/react.js', root));
    for (const name of reactNames) assert.equal(typeof reactMod[name], 'function', `react esm: ${name}`);
  }
}

// Guard all emitted declarations against Node-only and internal ambient leaks
for (const file of readdirSync(distPath)) {
  if (!file.endsWith('.d.ts') && !file.endsWith('.d.cts')) continue;
  const content = readFileSync(`${distPath}/${file}`, 'utf8');
  assert.doesNotMatch(content, /\bBuffer\b|\bBufferEncoding\b|\bNodeJS\./, `Node-only type leaked in ${file}`);
  assert.doesNotMatch(content, /react-ambient|declare module 'react'/, `Ambient react shim leaked in ${file}`);
}

const tsc = fileURLToPath(new URL('node_modules/typescript/bin/tsc', root));
for (const project of ['tsconfig.json', 'tsconfig.disposable.json']) {
  const config = fileURLToPath(new URL(`scripts/dts-fixtures/${project}`, root));
  execFileSync(process.execPath, [tsc, '-p', config], { stdio: 'inherit' });
}

console.log('dist smoke test passed (esm, cjs, umd, react, shared core chunk, onError handling, declarations)');
