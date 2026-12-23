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

// `"use client";` at byte 0 of dist/react.js and dist/react.cjs, added to the emitted code after
// bundling (Rollup drops module-level directives from sources), so the file is never written
// without it. The sourcemap is left as generated (as the former post-build prepend did).
const useClientDirective = '"use client";\n';
const useClient = {
  name: 'use-client-directive',
  generateBundle(_options, bundle) {
    for (const file of ['react.js', 'react.cjs']) {
      const chunk = bundle[file];
      if (chunk && chunk.type === 'chunk' && !chunk.code.startsWith(useClientDirective)) {
        chunk.code = useClientDirective + chunk.code;
      }
    }
  }
};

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
      }),
      useClient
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
      }),
      useClient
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
