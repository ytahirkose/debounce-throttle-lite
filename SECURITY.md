# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| 1.8.x (latest: 1.8.4) | Yes |
| <= 1.7.x | No (upgrade to `1.8.x`) |

Only the latest `1.8.x` release receives fixes. Node.js support follows `engines` (`>=18`): CI tests Node 18, 20, 22, 24 and 26 (18 and 20 are end-of-life upstream; narrowing `engines` would only happen in a major release), plus Bun, Deno and evergreen browsers (ES2020).

## Reporting a Vulnerability

Please report security vulnerabilities privately using GitHub private vulnerability reporting (Security Advisories):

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
- **Quota integrity on clock rollback:** if the `Date.now()` fallback or a custom `now` goes backwards, sliding and fixed windows restart at the new time and keep the units already used (the fixed window reset its quota before 1.8.1).
- **Listener isolation:** a throwing `.subscribe()` listener cannot strand a call or skip other listeners; its error is rethrown asynchronously (since 1.8.1; in Node.js that is an uncaught exception, as for any throw from a timer). A non-finite `now()` value cannot lock a `rateLimit` either.
- **Supply chain:** zero runtime dependencies; CI tests the exact built output on Node 18, 20, 22, 24 and 26, Bun and Deno; every GitHub Action is pinned to a full commit SHA, workflows run with least-privilege tokens and `persist-credentials: false`, CI installs skip dependency install scripts, and Dependabot waits 7 days (30 for majors) before proposing a release. The release path is the manual `publish.yml` workflow: an unprivileged job builds, packs and tests the tarball (only from `main` or a `v*` tag on `main`), and a separate job in the `npm` environment, with no checkout or dependency install, publishes exactly that tarball (SHA-256 checked) with npm trusted publishing (OIDC), which attaches a provenance attestation; verify a release with `npm view debounce-throttle-lite@<version> dist.attestations` or `npm audit signatures`. 1.8.1 and earlier were published without provenance. A fallback `NPM_TOKEN` secret is deleted after the first successful OIDC publish, because npm silently falls back to an existing token when the OIDC exchange fails.
