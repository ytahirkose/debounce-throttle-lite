import typescript from '@rollup/plugin-typescript';
import terser from '@rollup/plugin-terser';

// Every library module except the two entry points goes into one shared `core` chunk, so
// `dist/index.*` and `dist/react.*` reuse the same code: importing both entry points does not
// bundle two copies of debounce/throttle/asyncDebounce.
const manualChunks = (id) => {
  const normalized = id.split('\\').join('/');
  if (!normalized.includes('/src/')) return undefined;
  if (normalized.endsWith('/src/index.ts') || normalized.endsWith('/src/react.ts')) return undefined;
  return 'core';
};

const input = { index: 'src/index.ts', react: 'src/react.ts' };

export default [
  // ES Module build (+ declarations): dist/index.js, dist/react.js, shared dist/core.js
  {
    input,
    external: ['react'],
    output: {
      dir: 'dist',
      format: 'esm',
      entryFileNames: '[name].js',
      chunkFileNames: '[name].js',
      manualChunks,
      sourcemap: true
    },
    plugins: [
      typescript({
        tsconfig: './tsconfig.json',
        declaration: true,
        declarationDir: './dist'
      })
    ]
  },
  // CommonJS build: dist/index.cjs, dist/react.cjs, shared dist/core.cjs
  {
    input,
    external: ['react'],
    output: {
      dir: 'dist',
      format: 'cjs',
      exports: 'named',
      entryFileNames: '[name].cjs',
      chunkFileNames: '[name].cjs',
      manualChunks,
      sourcemap: true
    },
    plugins: [
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false
      })
    ]
  },
  // Minified UMD build for browser CDN usage (self-contained, core only)
  {
    input: 'src/index.ts',
    output: {
      file: 'dist/index.umd.min.js',
      format: 'umd',
      name: 'DebounceThrottle',
      exports: 'named'
    },
    plugins: [
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false
      }),
      terser()
    ]
  }
];
// `"use client";` is prepended to dist/react.js and dist/react.cjs by scripts/fix-dts.mjs.
