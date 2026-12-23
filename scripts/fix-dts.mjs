// Post-build step for TypeScript declarations and React client directive.
//
// `tsc` emits extensionless relative specifiers (`export ... from './debounce'`), which
// break consumers using `moduleResolution: node16/nodenext` (TS2834), and the package is
// `"type": "module"`, so CommonJS consumers resolving `dist/index.d.ts` get ESM-flavoured
// types ("masquerading as ESM", TS1479). This script:
//   1. rewrites relative specifiers in every dist/*.d.ts to `./x.js`,
//   2. writes a CommonJS twin `dist/*.d.cts` using `./x.cjs` specifiers
//      (exposed through the `require` condition of the `exports` map), and
//   3. checks that `"use client";\n` is at byte 0 of `dist/react.js` and `dist/react.cjs`
//      (the rollup config adds it when the files are emitted) and adds it if missing.
// Files are written under a temporary name and renamed, so a concurrent reader (e.g. a pack
// started during a build) never sees a half-processed file.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
function writeAtomic(path, content) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

const specifier = /((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+?)(?:\.js)?(['"])/g;

for (const file of readdirSync(dist)) {
  if (!file.endsWith('.d.ts')) continue;
  const path = join(dist, file);
  const source = readFileSync(path, 'utf8');
  writeAtomic(path.replace(/\.d\.ts$/, '.d.cts'), source.replace(specifier, '$1$2.cjs$3'));
  writeAtomic(path, source.replace(specifier, '$1$2.js$3'));
}

const useClientDirective = '"use client";\n';
for (const entry of ['react.js', 'react.cjs']) {
  const path = join(dist, entry);
  if (!existsSync(path)) continue;
  const source = readFileSync(path, 'utf8');
  if (!source.startsWith(useClientDirective)) {
    writeAtomic(path, useClientDirective + source);
  }
}
