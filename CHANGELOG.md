# Changelog

## [1.8.8] - 2026-12-25

### Fixed
- `asyncDebounce`: a call made right after `cancel()` inside an abort listener lost its timer, so its promise never settled.
- `asyncDebounce` / `asyncThrottle`: cancelling from `retry.shouldRetry` or `retry.delay` left the retry timer running, which could keep Node.js alive for the whole delay.
- `keyedDebounce` with `leading: true` and `maxWait` ran twice per `maxWait` during a long burst. It now runs as often as `debounce`.
- `throttle` / `asyncThrottle` could run about 1 ms before `wait` was over, because timers can fire early.
- Types: `using fn = debounce(...)` compiles. `[Symbol.dispose]` was declared as optional, which TypeScript rejects.
- Types: `asyncDebounce(async (signal, q: string) => ..., 300, { onSuccess: setResults })` compiles. The arguments were inferred from `onSuccess` / `onError` when `signal` had no annotation.

### Documentation
- Shorter README, guide, `llms.txt`, `AGENTS.md`, `SECURITY.md` and agent skill. Corrected bundle sizes, the release workflow name and the first version with provenance (1.8.7).
- `useAsyncDebounce`: with React Compiler, read `state` at the top level of the component.

## [1.8.7] - 2026-12-25

### Release Integrity
- Fix relative tarball path (`./pkg/$TARBALL`) for npm 11 OIDC Trusted Publishing with SLSA provenance.
- Add `npm audit` / `npm audit signatures` to CI and document releases in `RELEASING.md`.

## [1.8.6] - 2026-12-25

### Documentation
- Streamlined `README.md` for concise scannability.

## [1.8.5] - 2026-12-25

### Fixed
- `rateLimit`: skip quota tracking and `cost > limit` rejection when `window <= 0` or `Infinity` (while preserving `remaining() === limit`).
- Updated `llms.txt` (`6523 bytes` UMD min+gzip, CI Node matrix `18/20/22/24/26`), `AGENTS.md`, and `README.md`.

## [1.8.4] - 2026-12-24

### Fixed
- `batchDebounce` / `asyncBatchDebounce` keep honouring `maxWait` when the system clock is moved back, like the other functions. Under a steady stream of items, nothing was flushed until the clock had caught up.
- `rateLimit().msUntilNextSlot()` could return `Infinity` with fractional costs because of rounding.

## [1.8.3] - 2026-12-24

### Fixes
- **`keyedDebounce`: nothing is scheduled after an abort.** With `maxKeys`, when the `func` of an evicted key aborted the debouncer's own `signal`, the key being added was still scheduled and its `func` ran after the abort.

### Dev dependencies
- `globals` 17.15.0 (the build output is unchanged).

## [1.8.2] - 2026-12-23

### Fixes
- **`useDebouncedValue` with `equalityFn` settles again when equal values are re-rendered while one is pending.** An unrelated re-render during the wait passed the equal value (e.g. a recreated object with the same id) to the debouncer again and restarted the timer, so a component re-rendering more often than `wait` never updated the debounced value. That contradicted the documented "equal values do not (re)start the timer". The bug existed since 1.7.0, when `equalityFn` arrived next to the 1.6.1 committed-value check. Without `equalityFn` nothing changes (`Object.is` never treats a recreated object as equal). An equal value is now skipped while it is committed or still pending; after a timing option change it is still passed on to the new debouncer. When equal values arrive during the wait, the first one is kept (as already happened for values equal to the committed one). `useThrottledValue` was not affected and keeps the latest equal value.
- **`rafThrottle` works with a synchronous `requestAnimationFrame`** (a common test mock, `cb => { cb(0); return 0; }`). Only the first call ran: a stale canceller kept `pending` `true` and every later call was dropped. Each call now runs immediately under such a mock. This also fixes `cancel()` for a frame requested re-entrantly from inside a synchronously run callback: the outer call overwrote its canceller, so that frame could not be cancelled.
- **`keyedDebounce` with `maxKeys` can no longer loop forever** when the evicted key's `func` synchronously calls the debounced function with new keys. Eviction now flushes a number of keys fixed up front; keys added by those flushes are trimmed by one more bounded pass, so the limit holds unless the trimming flushes create keys again. Both passes run before the new key is inserted, so a `func` that throws or calls `cancel()`/`flush()` during eviction behaves as in 1.8.1. A `func` that calls the key being added reuses that entry.

### Build & release
- `"use client";` is now emitted by the rollup build itself and the post-build script writes files atomically, so a pack started during a build can no longer pick up `react.js` without the directive. The published files are byte-identical.
- Release docs: delete the fallback `NPM_TOKEN` after the first successful OIDC publish (npm silently falls back to an existing token).

### Dev dependencies
- `globals` 17.14.0 (ESLint globals only; the build output is unchanged). `npm audit`: 0 vulnerabilities.

## [1.8.1] - 2026-12-22

### Fixes
- **A throwing `.subscribe()` listener no longer breaks `asyncDebounce` / `asyncThrottle`.** The error used to be thrown into the caller (losing the returned promise) or out of the timer before `fn` ran, leaving the call stuck with `pending()` `true` forever. Listeners now run isolated: the others are still notified and the error is rethrown asynchronously (`reportError`, else from a `setTimeout`), like an `EventTarget` listener error. The same applies to listeners added with `useAsyncDebounce(...).subscribe()`: a throwing one no longer skips the other listeners (including React's own), and no longer throws out of the hook's mount effect, its unmount or the call. Behaviour change (bug fix): listener errors are no longer thrown synchronously into whoever triggered the state change. In Node.js (no global `reportError`) such an error surfaces as an uncaught exception from a timer, which terminates the process by default, as a throw from a timer callback always did; it is reported once per state change.
- **`rateLimit` fixed window keeps its quota when the clock goes backwards** (a custom `now`, or the `Date.now()` fallback in runtimes without `performance`). It used to reset the window, allowing a fresh `limit` immediately; it now restarts at the new time and keeps the units already used, like the sliding window. The default `performance.now()` clock is monotonic and was not affected.
- **`rateLimit` with a custom `now` returning `NaN` (or another non-finite value)** no longer locks the limiter forever (a `NaN` window start made every comparison false). Such a value now counts as "no time passed".

### Docs
- `retry` / `retry.retries`: `0`, negative, `NaN` and non-finite values (including `Infinity`) mean no retries (unchanged behaviour, now documented).
- Supported Node.js lines and release process (npm trusted publishing with provenance) in `SECURITY.md`, `README.md`, `docs/GUIDE.md`, `AGENTS.md`.

### CI & supply chain
- All GitHub Actions pinned to full commit SHAs, on current majors that run on the node24 action runtime; `persist-credentials: false`; least-privilege job permissions (Pages write and OIDC only in the deploy job); job timeouts; `npm ci --ignore-scripts`.
- Node matrix 18, 20, 22, 24 and 26 (build on Node 24).
- Publish workflow: Node 24 / npm >= 11.5.1 for npm trusted publishing (OIDC) with provenance, no dependency cache, workflow input passed via `env`; `NPM_TOKEN` is only a documented fallback.
- Dependabot: 7-day cooldown (30 days for majors); minor/patch updates grouped, majors as separate PRs.
- Publish workflow split into an unprivileged build job (ref check: `main` or a `v*` tag on `main` matching `package.json`; build, `npm pack` and upload with SHA-256 before any test runs; checks; dry run) and a publish job (`npm` environment, OIDC, no checkout or install) that re-checks the SHA-256, skips versions already on npm and publishes prereleases with `--tag next`.
- Dependabot ignores majors that need a coordinated migration (TypeScript, ESLint, typescript-eslint, Jest/ts-jest).
- Dev dependencies: `rollup` 4.71.1, `@rollup/plugin-typescript` 12.4.0, `typescript-eslint` 8.76.0 (lockfile regenerated so that every resolved version was published at least 7 days earlier). `npm audit`: 0 vulnerabilities.

## [1.8.0] - 2026-12-22

### Fixes
- **React callback hooks no longer drop early calls** (`useDebouncedCallback`, `useThrottledCallback`, `useAsyncDebounce`). Calls made from a child's mount effect, a layout effect or a ref callback ran before the hook's own effect had created the limiter, so they were silently ignored (`useAsyncDebounce` rejected them with "Component is not mounted"). The limiter is now created lazily on the first call (never on the server), adopted by the hook's effect, and still disposed synchronously on unmount; calls after unmount stay ignored, including calls from a child's unmount cleanup. Calls made while the effect is detached (StrictMode's simulated remount, a timing option change, an `<Activity>` becoming visible again) are queued and replayed on the re-attached limiter in the same commit, or dropped at the next microtask if the component is gone (`useAsyncDebounce` settles them as aborted, with no unhandled rejection). `isPending()`, `cancel()`, `flush()` and `dispose()` take queued calls into account (`flush()` takes effect when they replay on re-attach, never after a real unmount). A callback that throws during replay no longer stops the other queued calls; the error is rethrown asynchronously (`reportError`). In development only, StrictMode replays a call made from a child's cleanup during its simulated unmount. Under React StrictMode the simulated unmount cancels pending work and the re-run effects call again, as React intends. Early (pre-effect) calls need a global `window`; in Web Workers, Ink or other non-DOM renderers they are ignored until the first commit, as before. Cost: `useDebouncedCallback` alone is now about 1.7 KB min+gzip.
- **React callback hooks call the latest callback from child effects.** The callback refs are updated in `useInsertionEffect` instead of a passive effect, so a child's layout effect in the same commit no longer calls the previous render's callback.
- **`onError` now prevents unhandled rejections for calls you do not await** (`asyncDebounce`, `asyncThrottle`, `asyncBatchDebounce`). The README's own fire-and-forget examples could terminate Node.js. When `onError` returns normally the call's rejection is marked handled; awaiting callers still receive the error. Without `onError`, or when `onError` throws, behaviour is unchanged.
- **`rateLimit` uses a monotonic clock** (`performance.now()`, falling back to `Date.now()` with a rollback guard). Setting the system clock back used to block a sliding-window limiter for as long as the jump (e.g. one hour).
- **`rateLimit` sliding window is O(1) amortized per call** (head index with periodic compaction). It copied the whole timestamp array on every call: 68.7 µs per call at `limit: 50_000`, now 0.05 µs.
- **`rateLimit` after `signal` abort:** `remaining()` returns `0` and `msUntilNextSlot()` returns `Infinity` (they reported a full quota / "allowed now" while every call was rejected).
- **Behaviour change (bug fix): `rateLimit` validates its options.** A missing, non-number or `NaN` `limit` or `window` (which never worked meaningfully: a missing `limit` silently rejected every call and a missing `window` silently allowed everything), an unknown `windowType`, or an invalid `cost`/`now` now throws a `TypeError` at creation. Values that worked in 1.7 keep their behaviour: `limit: 0` or negative rejects every call (now with `remaining()` `0` and `msUntilNextSlot()` `Infinity`), fractional limits are floored when no `cost` is set, and a `window` `<= 0` or `Infinity` limits nothing (a one-time `console.warn` only when `process.env.NODE_ENV` is readable and not `"production"`; never in plain browsers or the UMD bundle). A `cost` function is validated on every call, including with `limit: 0` or `Infinity`. The one intentional difference: `msUntilNextSlot()` is rounded up to whole milliseconds (next item).
- `msUntilNextSlot()` returns whole milliseconds, rounded up (1.7 could return fractions such as `9999.87` from the monotonic clock). `setTimeout` truncates fractional delays, so retrying after the reported time could land just before the slot frees up and be rejected again.

### Features
- **`rateLimit` `cost` option** (number, or function of the call's arguments; default `1`) for weighted budgets such as LLM tokens per minute. `remaining()` reports units (fractional only if you use fractional costs or limits with `cost`); `msUntilNextSlot(units?)` tells when a call of that size fits. A call costing more than `limit` is rejected immediately and `msUntilNextSlot` reports `Infinity` for it. Zero-cost calls always run and are not recorded.
- **`rateLimit` `now` option** (`() => number`, default `performance.now()` with a `Date.now()` fallback): inject a clock, e.g. when fake timers leave `performance` real.

### Build & packaging
- `dist/index.*` and `dist/react.*` now share one `dist/core.{js,cjs}` chunk, so importing both entry points no longer bundles two copies of the implementation (`dist/react.js`: 40 771 → 21 559 bytes raw). The UMD bundle stays self-contained.
- The React subpath is linted with `eslint-plugin-react-hooks` (incl. React Compiler rules) and has no render-phase ref access.

### Tests & CI
- Real React 19 (and React 18 in CI) + Testing Library suite in happy-dom, incl. StrictMode and `react-dom/server`.
- Seeded property tests: `throttle` never invokes sooner than `wait` after the previous invocation (a lodash difference, now documented); `rateLimit` sliding decisions match a naive reference implementation.
- CI builds once on Node 22 (the build toolchain needs Node >= 20) and tests that exact output on Node 18, 20, 22 and 24 (unit tests, dist smoke, runtime-agnostic smoke, packed-tarball install), plus React 18, Bun and Deno jobs. Coverage thresholds enforced.
- Dependabot (dev dependencies and actions, monthly, grouped) and a manual npm publish workflow with provenance (dry run by default; verification runs once, the publish step skips the duplicate `prepublishOnly`).
- Dev tooling: `@rollup/plugin-terser` 1.1 and overrides for `glob`/`minimatch`; `npm audit` reports 0 vulnerabilities (none of them ever affected the published package).

### Docs & demo
- README: "Which one do I need?" table, `rateLimit` `cost` / validation / monotonic clock, React early-call semantics, `onAbort: 'ignore'` `undefined` caveat, throttle timing guarantee, corrected UMD (`<script>` only) and browser support (ES2020: Chrome/Edge 80+, Firefox 74+, Safari 13.1+) statements, comparison table with `@tanstack/pacer-lite`.
- GUIDE: replaced the React example that never ran under StrictMode with `useAsyncDebounce`; `onError` vs unawaited calls, sync `batchDebounce` error semantics, per-family `AbortSignal` lifecycle, token budget + wait-and-retry recipe (checks its deadline every attempt and removes its abort listener), fake-timer note, non-DOM environments.
- `llms.txt`, `AGENTS.md`, `SKILL.md`, `SECURITY.md`: same updates plus LLM SDK cancellation, tokens-per-minute, streaming and agent/MCP tool recipes, "when not to use" guidance.
- Demo: token-budget buttons in the quota lab, capped logs, 1.8.0 version strings, inline fallback `maxWait: Infinity` semantics.

### Verification
- Full UMD bundle: 21 089 bytes raw / 6 360 bytes `gzip -9` (was 19 256 / 5 625). Tree-shaken (rollup + terser, `gzip -9`): `debounce` 726 B, `throttle` 585 B, `rateLimit` 1 281 B, `asyncDebounce` 2 172 B, `useDebouncedCallback` 1 697 B.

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
