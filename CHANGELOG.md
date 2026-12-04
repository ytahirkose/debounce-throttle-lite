# Changelog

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
