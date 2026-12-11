// Smoke test for the built package (run after `npm run build`):
//  - ESM, CommonJS and UMD bundles load and work
//  - published declarations type-check for ESM + CJS consumers using
//    `moduleResolution: node16`, both WITHOUT (`lib: es2020, dom`, `skipLibCheck: false`)
//    and WITH the `esnext.disposable` lib.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const require = createRequire(import.meta.url);
const names = ['debounce', 'throttle', 'asyncDebounce', 'asyncThrottle', 'rafThrottle', 'keyedDebounce'];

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
}

const esm = await import(new URL('dist/index.js', root));
check('esm', esm);
assert.equal(typeof esm.default.debounce, 'function', 'esm default export');

check('cjs', require('../dist/index.cjs'));

const umdSource = readFileSync(new URL('dist/index.umd.min.js', root), 'utf8');
const sandbox = { setTimeout, clearTimeout, AbortController };
sandbox.globalThis = sandbox;
vm.runInNewContext(umdSource, sandbox);
check('umd', sandbox.DebounceThrottle);

const tsc = fileURLToPath(new URL('node_modules/typescript/bin/tsc', root));
for (const project of ['tsconfig.json', 'tsconfig.disposable.json']) {
  const config = fileURLToPath(new URL(`scripts/dts-fixtures/${project}`, root));
  execFileSync(process.execPath, [tsc, '-p', config], { stdio: 'inherit' });
}

console.log('dist smoke test passed (esm, cjs, umd, declarations)');
