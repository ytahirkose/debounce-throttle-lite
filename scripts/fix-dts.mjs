// Post-build step for TypeScript declarations.
//
// `tsc` emits extensionless relative specifiers (`export ... from './debounce'`), which
// break consumers using `moduleResolution: node16/nodenext` (TS2834), and the package is
// `"type": "module"`, so CommonJS consumers resolving `dist/index.d.ts` get ESM-flavoured
// types ("masquerading as ESM", TS1479). This script:
//   1. rewrites relative specifiers in every dist/*.d.ts to `./x.js`, and
//   2. writes a CommonJS twin `dist/*.d.cts` using `./x.cjs` specifiers
//      (exposed through the `require` condition of the `exports` map).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname;
const specifier = /((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+?)(?:\.js)?(['"])/g;

for (const file of readdirSync(dist)) {
  if (!file.endsWith('.d.ts')) continue;
  const path = join(dist, file);
  const source = readFileSync(path, 'utf8');
  writeFileSync(path, source.replace(specifier, '$1$2.js$3'));
  writeFileSync(path.replace(/\.d\.ts$/, '.d.cts'), source.replace(specifier, '$1$2.cjs$3'));
}
