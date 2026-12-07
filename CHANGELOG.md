# Changelog

## 1.4.0 - 2026-12-07

### Features
- **`asyncThrottle(fn, wait, options?)`:** Added race-safe throttled async execution passing an `AbortSignal` to `fn`, supporting `leading` (default `true`), `trailing` (default `true`), `signal`, `onAbort` (`'reject' | 'ignore'`), `.cancel()`, `.flush()`, `.pending()`, `.dispose()`, and `[Symbol.dispose]`.
- **`rafThrottle(func, options?)`:** Added animation-frame throttling synchronized with `requestAnimationFrame` (and automatic `setTimeout(..., 16)` fallback in SSR/Node), exposing `.cancel()`, `.flush()`, `.pending`, `.dispose()`, and `[Symbol.dispose]`.
- **`keyedDebounce(func, wait, options)`:** Added per-key debouncing with independent timers, automatic `Map` cleanup after firing/cancelling/flushing (`readonly size`), optional `maxKeys` LRU eviction, `cancel(key?)`, `flush(key?)`, `pending(key?)`, `.dispose()`, and `[Symbol.dispose]`.
- **`dispose()` & `[Symbol.dispose]`:** Added explicit `.dispose()` (and optional `Symbol.dispose`) across `debounce`, `throttle`, `asyncDebounce`, `asyncThrottle`, `rafThrottle`, and `keyedDebounce`.

### Fixes
- **AbortSignal Listener Leak Fix:** Stored a named `onSignalAbort` handler and detached it via `signal.removeEventListener('abort', onSignalAbort)` inside `dispose()`, while keeping `cancel()` reusable across subsequent invocations when the signal has not aborted.

## 1.3.0 - 2026-12-05

### Features
- **Race-Safe `asyncDebounce()`:** Added `asyncDebounce(fn, wait, options?)` (plus `AsyncDebounceOptions` and `AsyncDebouncedFunction` types) that clears pending timers, aborts any queued OR currently in-flight `AbortController` when superseded, prevents stale out-of-order responses, links external `AbortSignal`, and supports `leading`, `trailing`, `maxWait`, `onAbort` (`'reject' | 'ignore'`), `.cancel()`, `.flush()`, and `.pending()`.
- **Unhandled Rejection Protection:** Superseded or `.cancel()`-aborted promises pre-attach silent rejection handlers so unawaited fire-and-forget calls never crash with `UnhandledPromiseRejection`, while awaited callers still receive clean `AbortError` rejections.
- **Interactive Race-Condition Lab (`demo/index.html`):** Added side-by-side Naive `debounce` vs `asyncDebounce` race simulation (`Slow 're' (900ms) -> Fast 'react' (150ms)`).
- **Docs:** Expanded `docs/GUIDE.md` with `asyncDebounce` patterns and slimmed `README.md`.

## 1.2.0 - 2026-12-05

### Improvements & Tooling
- **Memory & Edge-Case Polish:** Avoided retaining stale `lastArgs` / `lastThis` references in `throttle()` when `trailing: false` inside cooldown windows; added unit tests for `leading: true, trailing: false` flush/pending behavior, `debounce({ leading: true, trailing: true })`, and post-abort `throttle()` calls.
- **Interactive Demo:** Added `demo/index.html` with live typing/burst controls, `waitMs`/`maxWait`/`leading`/`trailing` controls, `Flush()`, `Cancel()`, `AbortController.abort()`, live `.pending` status, and a 3-lane Execution Timeline deployed via GitHub Pages.
- **Documentation & CI:** Slimmed `README.md`, moved full framework recipes and options reference to `docs/GUIDE.md`, and added GitHub Actions CI (`ci.yml`) and Pages deployment (`deploy-demo.yml`).

## 1.1.0 - 2026-12-05

### Fixes
- Replaced `require()` in `src/index.ts` default export with standard ES imports so ESM and browser bundlers work cleanly.
- Fixed `"type": "module"` + CJS extension mismatch (`dist/index.js` for ESM, `dist/index.cjs` for CJS, `dist/index.umd.min.js` for UMD) and added proper `exports` map with `"types"` first.
- Replaced `NodeJS.Timeout` with `ReturnType<typeof setTimeout>` so `.d.ts` files do not require `@types/node`.
- Fixed `debounce()` `maxWait` timer leak, `flush()` double-execution risk, `maxWait: 0` handling, and negative `remainingWait` clamping.
- Fixed `throttle({ leading: false, trailing: true })` single-call execution and continuous-call cadence (uses time since last invocation instead of last call).

### Features
- Added optional `signal?: AbortSignal` support to both `debounce()` and `throttle()` for automatic cancellation (e.g. component unmount or request cancellation).
- Upgraded build/test/lint tooling (TypeScript 5.9, Rollup 4, Jest 30, ESLint 9 flat config).
