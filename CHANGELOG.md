# Changelog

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
