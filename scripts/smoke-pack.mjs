// Packs the package exactly as it would be published, installs the tarball into a throwaway
// project and imports it there (ESM import, CJS require, `/react` entry wiring, llms.txt export).
// Run after `npm run build`:  node scripts/smoke-pack.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const work = mkdtempSync(join(tmpdir(), 'dtl-pack-'));

try {
  // npm 11 prints an array, npm 12 an object keyed by package name.
  const [packed] = Object.values(
    JSON.parse(execFileSync(npm, ['pack', '--json', '--pack-destination', work], { cwd: root, encoding: 'utf8' }))
  );
  const tarball = join(work, packed.filename);
  const files = packed.files.map((f) => f.path);
  for (const required of ['dist/index.js', 'dist/index.cjs', 'dist/core.js', 'dist/core.cjs', 'dist/react.js', 'dist/react.cjs', 'dist/index.umd.min.js', 'llms.txt', 'AGENTS.md', 'SECURITY.md']) {
    assert.ok(files.includes(required), `tarball contains ${required}`);
  }
  assert.ok(!files.some((f) => f.startsWith('src/') || f.startsWith('demo/')), 'tarball excludes sources/demo');

  const app = join(work, 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'app', private: true, type: 'module' }));
  execFileSync(npm, ['install', '--no-audit', '--no-fund', '--ignore-scripts', tarball], { cwd: app, stdio: 'ignore' });

  const esm = `
    import { debounce, rateLimit } from 'debounce-throttle-lite';
    import def from 'debounce-throttle-lite';
    if (typeof debounce !== 'function' || typeof def.throttle !== 'function') throw new Error('esm');
    if (rateLimit((x) => x, { limit: 1, window: 1000 })(5) !== 5) throw new Error('rateLimit');
    console.log('esm ok');`;
  const cjs = `
    const lib = require('debounce-throttle-lite');
    if (typeof lib.asyncDebounce !== 'function') throw new Error('cjs');
    console.log('cjs ok');`;
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', esm], { cwd: app, encoding: 'utf8' }).trim(), 'esm ok');
  assert.equal(execFileSync(process.execPath, ['-e', cjs], { cwd: app, encoding: 'utf8' }).trim(), 'cjs ok');

  const installed = join(app, 'node_modules', 'debounce-throttle-lite');
  const reactEntry = readFileSync(join(installed, 'dist', 'react.js'), 'utf8');
  assert.ok(reactEntry.startsWith('"use client";\n'), 'installed react.js starts with "use client"');
  const resolved = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', "console.log(import.meta.resolve('debounce-throttle-lite/llms.txt'))"],
    { cwd: app, encoding: 'utf8' }
  ).trim();
  assert.ok(resolved.endsWith('/llms.txt'), 'llms.txt export resolves');
  console.log(`packed tarball smoke test passed (${files.length} files)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
