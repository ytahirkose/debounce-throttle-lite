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
npm run test:dist   # node scripts/smoke-dist.mjs (ESM/CJS/UMD/React + dts node16 fixtures)
```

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
- `src/rateLimit.ts` — `rateLimit` (sliding/fixed window, rejects over-quota calls, no timers).
- `src/react.ts` — Optional `debounce-throttle-lite/react` hooks (`useDebouncedValue`, `useThrottledValue`, `useDebouncedCallback`, `useThrottledCallback`, `useAsyncDebounce`).
- `src/react-ambient.d.ts` — Internal ambient `declare module 'react'` shim so `tsc` builds without installing `@types/react`. Never emit or reference this file in `dist/`.
- `rollup.config.js` — Builds `dist/index.{js,cjs,umd.min.js}` and `dist/react.{js,cjs}` (`external: ['react']`).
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
9. **User callbacks (`onSuccess`, `onError`) must never produce unhandled rejections**; a throwing callback's error becomes the call's rejection.
