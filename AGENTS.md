# Working on this repository

This file is for coding agents that change `debounce-throttle-lite` itself. To use the package in another project, read [llms.txt](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/llms.txt).

## Commands

Run these before you call a change complete:

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run test:dist     # ESM, CommonJS, UMD, React entry and type declarations
npm run test:runtime  # runtime-neutral import, also used for Bun and Deno
npm run test:pack     # installs the packed tarball in an empty project
```

- The build needs Node.js 20 or later. The published package supports 18.
- `src/__tests__/react.dom.test.ts` uses real React in happy-dom and is skipped on Node.js 18. CI also runs it with React 18. `react.test.ts` uses a mock of React.
- Releases are described in `RELEASING.md`. The workflow is `.github/workflows/release.yml`.

## Source files

| File | Contents |
| --- | --- |
| `src/index.ts` | Main entry, named and default exports |
| `src/types.ts` | All public types |
| `src/utils.ts` | Shared helpers for delays, abort errors, promises, retry and state |
| `src/debounce.ts`, `src/throttle.ts`, `src/rafThrottle.ts` | Sync functions |
| `src/asyncDebounce.ts`, `src/asyncThrottle.ts` | Async functions |
| `src/keyedDebounce.ts`, `src/batchDebounce.ts`, `src/rateLimit.ts` | Per-key, batching, quota |
| `src/react.ts` | Hooks |
| `src/react-ambient.d.ts` | Lets `tsc` build without `@types/react`. Must not reach `dist/` |
| `rollup.config.js`, `scripts/fix-dts.mjs` | Build. Both entries share `dist/core.*`. The script writes file extensions and `.d.cts` files |

## Rules

1. No runtime dependencies. `react` is an optional peer dependency.
2. Do not break the public API. `pending` stays a property on the sync functions and a method on the async, batch and keyed ones.
3. No Node.js types in `dist/*.d.ts`: no `Buffer`, no `NodeJS.Timeout`.
4. `"use client";` is the first line of `dist/react.js` and `dist/react.cjs`, and of no other file.
5. Declarations must compile with `lib: ["es2020", "dom"]` and `skipLibCheck: false`. That is why `SymbolDisposable` is a conditional type.
6. In the async options, callbacks use `UninferredArgs<TArgs>`, so that only `fn` decides the argument types.
7. `dispose()` clears every timer and removes the `AbortSignal` listener. Nothing is retried after an abort.
8. Abort listeners and callbacks can call back into the same function. The `cancelGen` and `invokeGen` counters guard against that. Add a test when you touch them.
9. Every delay goes through `normalizeDelay()`.
10. An error thrown by an async callback becomes the rejection of that call. It must never be an unhandled rejection from inside the library.
11. `throttle` leaves at least `wait` ms between two runs, also when a timer fires early.
12. `rateLimit` creates no timers, costs O(1) amortized per call and does not record calls with cost 0.
13. In `src/react.ts`, do not read or write refs during render, except to create the wrapper once. ESLint checks the React Compiler rules.
14. Do not commit, tag, push or publish unless the maintainer asks.
