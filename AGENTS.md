# AGENTS.md — Repository Guide for Coding Agents

## Overview

`debounce-throttle-lite` is a zero-runtime-dependency TypeScript utility library providing sync/async debounce, throttle, batching, per-key debouncing, `requestAnimationFrame` throttling, quota-based `rateLimit`, and an optional React 18/19 hooks subpath (`debounce-throttle-lite/react`).

## Verification Commands

Always run all five checks before considering a change complete:

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # eslint "src/**/*.ts" scripts
npm test            # jest (ts-jest, node testEnvironment)
npm run build       # rollup -c && node scripts/fix-dts.mjs
npm run test:dist   # node scripts/smoke-dist.mjs (ESM/CJS/UMD/React, shared core chunk, dts node16 fixtures)
```

Extra checks (CI runs them on Node 18/20/22/24/26 against the Node 24 build, plus Bun and Deno):

```bash
npm run test:runtime  # scripts/smoke-runtime.mjs: runtime-agnostic import of dist/index.js
npm run test:pack     # scripts/smoke-pack.mjs: npm pack -> install tarball -> ESM/CJS import
```

Notes: the build toolchain (`@rollup/plugin-terser` 1.x) needs Node >= 20; the published package
supports Node >= 18. `src/__tests__/react.dom.test.ts` runs against real React (19 by default; CI
also installs React 18) in happy-dom and is skipped on Node < 20. `src/__tests__/react.test.ts`
uses a mock React.

Releases go through `.github/workflows/publish.yml` (manual, dry run by default, only from `main`
or a `v<version>` tag on `main`): an unprivileged job builds, packs (SHA-256 recorded) and tests; a
separate `npm`-environment job with no checkout/install publishes that exact tarball with npm trusted
publishing (OIDC, npm >= 11.5.1 on Node 24) and a provenance attestation; an `NPM_TOKEN` secret is
only a fallback until trusted publishing is configured on npmjs.com, and must be deleted after the
first successful OIDC publish (npm silently falls back to an existing token when OIDC fails). CI installs with
`npm ci --ignore-scripts` and every GitHub Action is pinned to a full commit SHA.

To inspect what will be published:

```bash
npm pack --dry-run --json --cache /tmp/npm-cache
```

## Architecture

- `src/index.ts` — Core framework-agnostic entrypoint (named + default exports).
- `src/types.ts` — Public interfaces and `SymbolDisposable` conditional type.
- `src/utils.ts` — Internal helpers (`normalizeDelay`/`MAX_DELAY`, `createAbortError`, `toAbortError`, `createDeferred`, `settleAbortedDeferred`, `attachDispose`, `normalizeRetry`, `createAsyncStateStore`).
- `src/debounce.ts` — Sync `debounce`.
- `src/throttle.ts` — Sync `throttle`.
- `src/asyncDebounce.ts` — Race-safe `asyncDebounce` with retry & observable state.
- `src/asyncThrottle.ts` — Race-safe `asyncThrottle` (`abortPrevious`, retry & observable state).
- `src/batchDebounce.ts` — `batchDebounce` & `asyncBatchDebounce`.
- `src/keyedDebounce.ts` — Per-key `keyedDebounce` with `Map` auto-GC & LRU eviction flush.
- `src/rafThrottle.ts` — `rafThrottle` with `setTimeout(..., 16)` fallback.
- `src/rateLimit.ts` — `rateLimit` (sliding/fixed window, weighted `cost`, monotonic clock, O(1) amortized head-index queue, rejects over-quota calls, no timers, `TypeError` only for non-number/`NaN` `limit`/`window` and invalid `cost`/`windowType`/`now`; `limit <= 0` rejects all and `window <= 0` or `Infinity` limits nothing, as in 1.7).
- `src/react.ts` — Optional `debounce-throttle-lite/react` hooks (`useDebouncedValue`, `useThrottledValue`, `useDebouncedCallback`, `useThrottledCallback`, `useAsyncDebounce`). Callback hooks use lazy wrapper-ref initialization (`if (!wrapperRef.current)`) via `useLazyLimiter`: limiter created lazily on first call (never on the server), options and callback refs published in `useInsertionEffect`, disposed synchronously on cleanup; calls while detached/unmounted are queued (replayed on re-attach, aborted after a microtask), replay errors are reported asynchronously so the effect always returns its cleanup, and `cancel`/`flush`/`isPending`/`dispose` include queued calls. Linted with `eslint-plugin-react-hooks` (incl. React Compiler rules): no render-phase ref access.
- `src/react-ambient.d.ts` — Internal ambient `declare module 'react'` shim so `tsc` builds without installing `@types/react`. Never emit or reference this file in `dist/`.
- `rollup.config.js` — Code-split ESM/CJS builds: entries `dist/index.{js,cjs}` and `dist/react.{js,cjs}` share one `dist/core.{js,cjs}` chunk (`external: ['react']`); self-contained `dist/index.umd.min.js`.
- `scripts/fix-dts.mjs` — Post-build script that rewrites relative `.d.ts` specifiers to `.js`, emits `.d.cts` twins with `.cjs`, and prepends `"use client";\n` at byte 0 of `dist/react.js` and `dist/react.cjs`.
- `scripts/smoke-dist.mjs` — Verifies ESM/CJS/UMD/React outputs, `"use client";` byte-0 directive, zero Node-only declaration leaks, and `tsc -p` against `scripts/dts-fixtures/` (`moduleResolution: node16`, with & without `esnext.disposable`).

## Hard Invariants

1. **Zero runtime dependencies.** `react` is strictly an optional `peerDependency` (`>=18.0.0`).
2. **100% backwards compatibility** for existing public APIs (keep `pending` as a property on sync utilities and a method on async/batch/keyed utilities; keep `isPending()` on every scheduling utility; `rateLimit` schedules nothing and intentionally has no `pending`).
3. **No Node-only types in public declarations (`dist/*.d.ts`, `dist/*.d.cts`).** Never leak `Buffer`, `BufferEncoding`, or `NodeJS.Timeout`. Use `Uint8Array`, `string`, and `ReturnType<typeof setTimeout>`.
4. **`"use client";` at byte 0 of `dist/react.js` and `dist/react.cjs` ONLY.** Do not add `"use client";` to `dist/index.*`.
5. **Conditional `[Symbol.dispose]` typing.** Keep `SymbolDisposable` so declarations compile cleanly with `lib: ["es2020", "dom"]` and `skipLibCheck: false`.
6. **Abort & timer hygiene.** Clear debounce/throttle/retry timers and detach `AbortSignal` listeners in `.dispose()`; never retry after abort/cancel; increment `cancelGen`/`invokeGen` guards against re-entrant abort listeners.
7. **Do not commit, tag, push, or publish** unless explicitly requested by the maintainer.
8. **Timer delays go through `normalizeDelay()`** (clamps to `0..2147483647`); `maxWait: Infinity` means no maximum.
9. **Async user callbacks (`onSuccess`, `onError`) must never produce unhandled rejections from inside the library**; a throwing callback's error becomes the call's rejection, and a rejection already handled by a normally-returning `onError` is marked handled. Sync `batchDebounce` callbacks throw synchronously by design.
10. **`throttle` never invokes sooner than `wait` after the previous invocation** (property test in `src/__tests__/secondPass.test.ts`).
11. **`rateLimit` uses `performance.now()`** (fallback `Date.now()`, or the `now` option); keep it O(1) amortized per call and never record zero-cost calls.
