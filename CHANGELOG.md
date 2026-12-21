# Changelog

## [Unreleased]

## [1.7.0] - 2026-12-21

### Fixes
- **Throwing `onError` no longer causes unhandled rejections** (`asyncDebounce`, `asyncThrottle`, `asyncBatchDebounce`). Previously the callback's error escaped from an internal promise chain (or a retry timer), which terminates Node.js by default. The thrown error now becomes the call's rejection, matching how a throwing `onSuccess` already behaved.
- **`maxWait: Infinity` now means "no maximum"** (`debounce`, `keyedDebounce`, `asyncDebounce`, `batchDebounce`, `asyncBatchDebounce`), matching lodash. It was previously normalized to `0` and then raised to `wait`, so continuous calls were forced through every `wait` ms.
- **Delays above `2147483647` ms are clamped** (`wait`, `maxWait`, retry `delay`, including `Infinity`). `setTimeout` overflows larger values and fires after ~1 ms, so e.g. a 30-day debounce previously fired almost immediately.
- **Tooling:** the `lint` script's unquoted glob was expanded by `sh` to `src/__tests__/*.ts` only, so library sources were never linted. It now lints `"src/**/*.ts"` and `scripts/`.

### Features
- **`rateLimit(fn, { limit, window, windowType?, onReject?, signal? })`:** hard quota (sliding window by default, or fixed) that rejects calls over the limit instead of delaying them. No timers. `.remaining()`, `.msUntilNextSlot()`, `.reset()`, `.dispose()`, `[Symbol.dispose]`. Aimed at client-side guards for LLM/tool calls and paid APIs.
- **`useThrottledCallback(callback, wait, options?)`** in `debounce-throttle-lite/react` (stable identity, latest-closure, StrictMode/SSR safe, disposed on unmount).
- **`equalityFn` option** for `useDebouncedValue` / `useThrottledValue` (default `Object.is`), exported as `UseDebouncedValueOptions` / `UseThrottledValueOptions`.
- TSDoc `@param` / `@returns` / `@example` added to `asyncDebounce`, `batchDebounce`, `asyncBatchDebounce`, `rafThrottle`, `keyedDebounce`, and the React hooks.

### Docs & demo
- README, `docs/GUIDE.md`, `llms.txt`, `AGENTS.md`, and `skills/debounce-throttle-lite/SKILL.md` document `rateLimit`, `useThrottledCallback`, `equalityFn`, delay clamping, and throwing-callback semantics. The README comparison table now lists `@tanstack/pacer`'s runtime dependencies and built-in retry correctly.
- Demo: new `rateLimit` "LLM tool-call quota" lab; version strings updated to 1.7.0.
- CI: Node 18/20/22/24 matrix and `npm ci`.

### Verification
- Full UMD bundle: 19256 bytes raw / 5625 bytes `gzip -9` (was 18449 / 5234).

## [1.6.1] - 2026-12-21

### Fixes
- **`useDebouncedValue` & `useThrottledValue` (`debounce-throttle-lite/react`):** Track `committedValueRef` so changing `wait`, `leading`, `trailing`, `maxWait`, or `signal` while a value update is pending re-schedules the pending value on the recreated debouncer/throttler instead of stranding state permanently at the old value.
- **Packaging:** Included `SECURITY.md` in published npm tarball `files`.
- **Demo:** Updated stale fallback version comment and version badges to `v1.6.1`.

## [1.6.0] - 2026-12-21

### Features
- **`batchDebounce(fn, wait, options?)` & `asyncBatchDebounce(fn, wait, options?)` (`src/batchDebounce.ts`):** Collects rapid bursts (LLM token deltas, analytics events, WebSocket frames, bulk API writes) and flushes as `TItem[]` when `maxSize` is reached or `wait` / `maxWait` ms elapse. Supports `.flush()`, `.cancel()`, `.pending()`, `.isPending()`, `.size()`, `AbortSignal`, `[Symbol.dispose]`, `onSuccess` / `onError`, and `onAbort: 'reject' | 'ignore'` for `asyncBatchDebounce`. Distinct flushed async batches run independently without aborting earlier batches.
- **Observable state & async lifecycle hooks (`asyncDebounce`, `asyncThrottle`):**
  - Added optional `onSuccess(result, ...args)`, `onError(error, ...args)`, and `AbortSignal`-aware `retry` (`number | { retries, delay?, shouldRetry? }`). Never retries after supersede, `.cancel()`, external `signal` abort, or `.dispose()`, and clears pending retry timers immediately.
  - Added `.getState()` returning a frozen, referentially stable `AsyncExecutionState` snapshot (`{ pending, running, executionCount, errorCount, lastError, lastExecutionTime }`) and `.subscribe(listener): () => void` (`useSyncExternalStore`-compatible).
- **Optional zero-dep React subpath (`debounce-throttle-lite/react`):** Added `useDebouncedValue`, `useThrottledValue`, `useDebouncedCallback`, and `useAsyncDebounce` (React 18/19 StrictMode & SSR safe, cleaning up timers/listeners/in-flight calls on unmount). Prepends `"use client";\n` at byte 0 of `dist/react.js` and `dist/react.cjs` post-build; `react >= 18.0.0` is an optional peer dependency so the core entrypoint stays 100% framework-agnostic.
- **AI discoverability & trust files:** Added `llms.txt` (exported as `./llms.txt`), `AGENTS.md`, `SECURITY.md`, and `skills/debounce-throttle-lite/SKILL.md`; updated `README.md` with competitor comparison table and AI/React recipes.

### Fixes
- **`debounce` & `keyedDebounce`:** Return early when both `leading: false` and `trailing: false` instead of scheduling phantom timers, adding map entries, or invoking on `maxWait`.
- **`debounce` & `keyedDebounce`:** Avoid retaining `lastArgs` / `lastThis` during leading-only cooldown calls that will never run.
- **`keyedDebounce`:** Normalize `maxKeys` so `NaN` / `-Infinity` cannot cause unbounded `Map` growth (`Infinity` explicitly remains unbounded).
- **`asyncDebounce` & `asyncThrottle`:** Guard against re-entrant `.cancel()` or newer invocations triggered synchronously inside the previous call's `abort` event listener using generation counters (`cancelGen` / `invokeGen`); notify subscribers when `asyncThrottle` cooldown timers expire without a queued call; avoid `running: false` flicker when superseding in-flight work.
- **`debounce`, `throttle`, `rafThrottle`, `asyncDebounce`, `asyncThrottle`:** Clear retained `result` / `lastResult` references (and state subscribers) in `.dispose()` to prevent post-disposal memory leaks.
- **`rafThrottle`:** Guard `globalThis.cancelAnimationFrame` availability when cancelling scheduled frames during environment teardown.
- **`utils`:** Handle non-`Error` `DOMException` instances in `toAbortError` and check `typeof Symbol.dispose === 'symbol'` in `attachDispose`.
- **`scripts/fix-dts.mjs`:** Use `fileURLToPath` instead of URL `.pathname`, prepend `"use client";\n` to React outputs post-build, and verify zero Node-only/internal-ambient leaks in `scripts/smoke-dist.mjs`.

### Verification
- Full UMD bundle measured at `18449` bytes raw / `5234` bytes `gzip -9` (~5.1 KB min+gzip); ESM `index.js` is tree-shakeable.
- Smoke-tested `dist/index.{js,cjs,umd.min.js}`, `dist/react.{js,cjs}` (`"use client";` at byte 0), and `node16` ESM + CJS declarations (with and without `esnext.disposable`).

## [1.5.0] - 2026-12-13

### Fixes
- **`onAbort: 'ignore'` no longer leaves promises pending forever** (`asyncDebounce`, `asyncThrottle`). A superseded call's promise now settles exactly like the call that replaced it (lodash-like: resolves with its result, or rejects with its genuine error); a call ignored during a leading-only cooldown settles like the active leading call (or with the last result); calls dropped without a replacement (`.cancel()`, external `signal` abort, both edges disabled) resolve with `undefined`.
- **`keyedDebounce`:** `maxKeys` eviction now flushes (invokes) the evicted key's pending trailing call instead of silently dropping it; return values are tracked per key instead of leaking another key's last result; `cancel(undefined)`, `flush(undefined)`, `pending(undefined)` now target the `undefined` key (argument count decides "all keys").
- **Type declarations:** `[Symbol.dispose]` is declared through a conditional type (`SymbolDisposable`), so the `.d.ts` files compile for consumers whose `lib` lacks `esnext.disposable` (e.g. `lib: ["es2020", "dom"]`, `skipLibCheck: false`).
- **Type declarations:** relative specifiers now carry explicit extensions and a CommonJS twin (`dist/*.d.cts`) is emitted and exposed via the `require` condition, fixing `moduleResolution: node16/nodenext` consumers (TS2834 for ESM, TS1479 "masquerading as ESM" for CJS).
- **`asyncThrottle` / `asyncDebounce`:** removed unreachable "trailing disabled" branches in `flush()` / timer handling (a call is only ever queued when `trailing` is enabled).

### Features
- **`asyncThrottle({ abortPrevious })`:** `true` by default (unchanged, documented 1.4.0 behaviour: starting a new invocation aborts a still-running one); `false` lets in-flight work finish so every started call resolves with its own result, and `.flush()` awaits the most recent call.
- **`isPending()`** method on every utility (same value as the `pending` property / method, which is unchanged).
- **Package:** `exports["./umd"]` (`dist/index.umd.min.js`), `unpkg` and `jsdelivr` fields, `exports["./package.json"]`.
- **Tooling:** `npm run test:dist` smoke-tests the built ESM/CJS/UMD bundles and type-checks the published declarations (node16 ESM + CJS, with and without `esnext.disposable`); added to CI and `prepublishOnly`.

### Behaviour changes
- `onAbort: 'ignore'` promises now settle (see above) instead of staying pending.
- `keyedDebounce`: evicted keys' pending calls are invoked; a call returns its own key's latest result (or `undefined`) rather than the globally last result; `flush()` (all keys) returns the last flushed key's result; an explicit `undefined` argument no longer means "all keys".

### Docs
- README bundle size corrected from "~1.5 KB" to ~3.3 KB min+gzip (measured: `gzip -9 -c dist/index.umd.min.js | wc -c` = 3295 bytes).
- Documented the `pending` property-vs-method difference, `onAbort` semantics, `asyncThrottle` in-flight behaviour, `keyedDebounce` eviction/results, and the CDN/UMD entry.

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
