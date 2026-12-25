# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.8.x (latest: 1.8.8) | Yes |
| 1.7.x and older | No, upgrade to 1.8.x |

Fixes go into a new release of the latest version.

## Reporting a vulnerability

Report it privately through GitHub: https://github.com/ytahirkose/debounce-throttle-lite/security/advisories/new

Include the affected version, the runtime, steps to reproduce and what an attacker could do. If you cannot use that form, open an [issue](https://github.com/ytahirkose/debounce-throttle-lite/issues) that only asks for a private contact, without details.

This project has one maintainer. Expect a first answer within a week. Confirmed problems are fixed in a new release and described in the changelog.

## What the package does and does not do

- It has no runtime dependencies and no install scripts. React is an optional peer dependency.
- It makes no network requests, collects no data, and does not use `eval`, `new Function` or HTML injection. It works under a strict Content Security Policy and with Trusted Types.
- Keys passed to `keyedDebounce` are stored in a `Map`, so a key such as `__proto__` is harmless.
- In development, `rateLimit` may log a warning about unusual options.

## What you need to handle

- **Memory:** set `maxKeys` on `keyedDebounce` when keys come from users. Set `maxSize` and `maxWait` on `batchDebounce` and `asyncBatchDebounce` when items come from the network. Without them, memory use is not limited.
- **Retries:** use `retry.delay` and `retry.shouldRetry` so that failing calls do not flood a service.
- **Rate limits:** `rateLimit` counts in memory, per function and per process. In a browser the user can bypass it. It does not replace a limit on the server.
- **Cleanup:** call `dispose()` on functions that use a long-lived `AbortSignal`.
- **Errors:** pass `onError` or catch the promise of async calls you do not await. In Node.js, an unhandled rejection ends the process.

## Releases

Releases are built by [release.yml](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/.github/workflows/release.yml) from a tag on `main`. One job builds, packs and tests the package. A second job, without a checkout or installed dependencies, checks the SHA-256 of that file and publishes it with a provenance attestation. GitHub Actions are pinned to commit SHAs, and installs in CI do not run dependency scripts.

To verify an installed version, run `npm audit signatures`. 1.8.7 is the first version with a provenance attestation.
