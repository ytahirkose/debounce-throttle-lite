# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| 1.8.x   | Yes       |
| <= 1.7.x | No (upgrade to `1.8.x`) |

## Reporting a Vulnerability

Please report security vulnerabilities privately using GitHub Security Advisories:

- https://github.com/ytahirkose/debounce-throttle-lite/security/advisories/new

If you cannot access advisories, open a minimal issue without exploit payloads or secrets at:

- https://github.com/ytahirkose/debounce-throttle-lite/issues

Please include the affected version, runtime (Node/browser/Deno/Bun), reproduction steps, and impact assessment.

## Security Model

- **Zero runtime dependencies:** Minimal supply-chain attack surface; `react` is an optional peer dependency used only by the `debounce-throttle-lite/react` subpath.
- **No unsafe primitives:** Does not use `eval`, `new Function`, dynamic code execution, filesystem APIs, network calls, or DOM HTML injection.
- **Prototype-pollution resistance:** `keyedDebounce` stores entries in a `Map` (never a plain object indexed by untrusted keys).
- **Resource & DoS hardening:**
  - Always bound `keyedDebounce` with `maxKeys` when keys derive from user or network input (`NaN` / negative / `-Infinity` clamp to `0`; only `undefined` and `Infinity` are unbounded).
  - Bound `batchDebounce` / `asyncBatchDebounce` with `maxSize` and `maxWait` when ingesting untrusted event streams or LLM token bursts.
  - Configure `retry.delay` (exponential backoff) and `retry.shouldRetry` to avoid retry storms against downstream services.
  - Call `.dispose()` (or use `Symbol.dispose`) and pass `AbortSignal` to avoid retaining timers, event listeners, or large result references in memory.
- **Abort safety:** Superseded or cancelled async promises pre-attach silent rejection handlers so fire-and-forget cancellations do not crash processes with `UnhandledPromiseRejection`. Genuine errors propagate normally; when your `onError` handles one (returns normally) the rejection is marked handled as well, so pass `onError` or `.catch()` unawaited calls.
- **Quota integrity:** `rateLimit` measures windows with the monotonic `performance.now()` clock (system clock changes cannot lock or reset a quota), costs `O(1)` amortized per call even for very large limits, and rejects invalid options with a `TypeError` instead of silently allowing or blocking everything.
- **Supply chain:** zero runtime dependencies; CI tests the exact built output on Node 18-24, Bun and Deno; an optional manual publish workflow uses npm provenance.
