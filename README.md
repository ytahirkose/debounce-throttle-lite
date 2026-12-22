# debounce-throttle-lite

[![npm version](https://img.shields.io/npm/v/debounce-throttle-lite.svg)](https://www.npmjs.com/package/debounce-throttle-lite)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-0ea5e9)](https://ytahirkose.github.io/debounce-throttle-lite/)
[![Bundle Size](https://img.shields.io/bundlephobia/minzip/debounce-throttle-lite)](https://bundlephobia.com/package/debounce-throttle-lite)
[![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/LICENSE)

Zero-dependency TypeScript `debounce`, `throttle`, `asyncDebounce`, `asyncThrottle`, `batchDebounce`, `asyncBatchDebounce`, `keyedDebounce`, `rafThrottle`, and `rateLimit` utilities (~6 KB min+gzip for the full UMD bundle; tree-shakeable ESM, e.g. `debounce` alone ≈ 0.7 KB), plus optional zero-dep React 18/19 hooks (`debounce-throttle-lite/react`). Features race-condition `AbortController` cancellation, `AbortSignal`-aware retries, `useSyncExternalStore`-compatible observable state, `maxWait`, `leading`/`trailing`, `.cancel()`, `.flush()`, `.dispose()`, `[Symbol.dispose]`, and `llms.txt`.

**[Live Demo →](https://ytahirkose.github.io/debounce-throttle-lite/)** · **[Full Guide →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md)** · **[llms.txt →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/llms.txt)** · **[Changelog →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/CHANGELOG.md)**

## Which one do I need?

| You want to… | Use |
|---|---|
| Run once after calls stop (search box, autosave, resize end) | `debounce` (`asyncDebounce` for fetch/LLM calls: aborts stale requests) |
| Run at most once per interval, keeping the latest call (scroll, pointer, streaming UI) | `throttle` / `rafThrottle` (`asyncThrottle` for async work) |
| Enforce a hard quota and **drop** extra calls (paid APIs, agent tool calls, tokens per minute) | `rateLimit` (with `cost` for weighted budgets) |
| Keep every item but process them in groups (token deltas, analytics, bulk writes) | `batchDebounce` / `asyncBatchDebounce` |
| Debounce independently per id (per document, per user) | `keyedDebounce` |
| The same in React components | `debounce-throttle-lite/react` hooks |

Need a queue that delays (never drops) work, priorities or concurrency limits? Use `p-throttle` or `@tanstack/pacer` instead; this package intentionally stays small.

## Install

```bash
npm install debounce-throttle-lite
```

## Quick Start

```ts
import { debounce, asyncDebounce, throttle } from 'debounce-throttle-lite';

const controller = new AbortController();

// Race-safe async search: aborts stale queued OR in-flight requests + AbortSignal-aware retry!
const searchUsers = asyncDebounce(
  async (signal: AbortSignal, query: string) => {
    const res = await fetch(`/api/users?q=${encodeURIComponent(query)}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },
  250,
  {
    maxWait: 1000,
    signal: controller.signal,
    retry: { retries: 2, delay: (attempt) => attempt * 150 },
    onSuccess: (data, query) => console.log('Loaded', query, data),
    // With onError, failures of calls you do not await are handled (no unhandled rejection);
    // awaiting callers still receive the error.
    onError: (err) => console.error('Search failed', err)
  }
);

// useSyncExternalStore-compatible observable state
const unsubscribe = searchUsers.subscribe(() => {
  console.log(searchUsers.getState());
  // { pending, running, executionCount, errorCount, lastError, lastExecutionTime }
});

// Sync debounce & throttle
const saveDraft = debounce((text: string) => localStorage.setItem('draft', text), 300, {
  signal: controller.signal
});
const onScroll = throttle(() => console.log(window.scrollY), 100, { signal: controller.signal });

saveDraft('hello');
console.log(saveDraft.pending);       // true (sync property)
console.log(searchUsers.pending());   // boolean (async method: queued or in-flight)
console.log(saveDraft.isPending());   // isPending() is a method on every utility
unsubscribe();
controller.abort();                   // aborts all pending, retrying & in-flight work
```

## AI Token Batching & Bulk Writes

```ts
import { asyncBatchDebounce } from 'debounce-throttle-lite';

const sendTokens = asyncBatchDebounce(
  async (signal: AbortSignal, tokens: string[]) => {
    await fetch('/api/stream-log', {
      method: 'POST',
      body: JSON.stringify({ text: tokens.join('') }),
      signal
    });
    return tokens.length;
  },
  80,
  {
    maxSize: 32,   // flush immediately once 32 token deltas accumulate
    maxWait: 250,  // guarantee flush at least every 250ms during continuous streams
    onAbort: 'ignore',
    onSuccess: (count) => console.log(`flushed ${count} tokens`),
    onError: (err, batch) => console.error(`failed ${batch.length} tokens`, err)
  }
);

sendTokens('Hello');
sendTokens(' world');
```

## Rate-Limiting LLM / Tool Calls

`throttle` delays and coalesces calls; `rateLimit` **rejects** calls beyond a quota (no timers, no queue), which is what you want for client-side guards on paid APIs or agent tool calls. Windows are measured with the monotonic `performance.now()` clock, so system clock changes cannot lock or reset the quota.

```ts
import { rateLimit } from 'debounce-throttle-lite';

const callTool = rateLimit(runTool, {
  limit: 5,          // at most 5 executions...
  window: 10_000,    // ...per sliding 10 s window ('fixed' also available)
  onReject: (name) => console.warn(`${name} rate limited; retry in ${callTool.msUntilNextSlot()} ms`)
});

callTool('search'); // returns runTool's result, or undefined when rejected
callTool.remaining(); // executions left in the current window

// Weighted budget, e.g. LLM tokens per minute: each call consumes `cost` units.
const complete = rateLimit(callModel, {
  limit: 90_000,   // tokens...
  window: 60_000,  // ...per minute
  cost: (prompt: string) => Math.ceil(prompt.length / 4) // rough token estimate
});
complete.msUntilNextSlot(2_000); // ms until a 2 000-token call would fit (Infinity if it never can)
```

`limit` and `window` must be numbers (a missing, non-number or `NaN` value throws a `TypeError`). `limit: 0` (or negative) rejects every call, `limit: Infinity` allows every call, and without `cost` a fractional `limit` is floored, so `remaining()` stays an integer. `window` should be a positive finite number of ms: a `window` `<= 0` or `Infinity` does not limit anything (1.7 behaviour; a one-time warning is logged when `process.env.NODE_ENV` is readable and not `"production"`, so production bundles and plain `<script>`/UMD use stay silent). A cost function is validated on every call, also with `limit: 0` or `Infinity`. `msUntilNextSlot()` is rounded up to whole milliseconds, so waiting that long with `setTimeout` never retries too early. An invalid `cost` or `windowType` also throws. A call that costs more than `limit` is rejected immediately. Zero-cost calls always run and are not recorded. A call that runs consumes its units even if it throws. Once the `signal` aborts, `remaining()` is `0` and `msUntilNextSlot()` is `Infinity`.

**Fake timers:** `rateLimit` reads `performance.now()`, not `Date.now()`. Jest's modern fake timers fake both by default; if your fake-timer setup only fakes `Date`/`setTimeout` (check your Vitest or Sinon `toFake` list), either fake `performance` too or pass a clock: `rateLimit(fn, { limit, window, now: () => Date.now() })`.

## Optional React 18/19 Hooks (`debounce-throttle-lite/react`)

`"use client";` is prepended at byte 0 of both ESM and CJS outputs. The core entrypoint remains 100% framework-agnostic and Server-Component safe; `react >= 18` is an optional peer dependency.

```tsx
import { useState } from 'react';
import { useAsyncDebounce, useDebouncedValue } from 'debounce-throttle-lite/react';
// Also: useDebouncedCallback, useThrottledCallback, useThrottledValue

export function SearchBox() {
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 250);

  const search = useAsyncDebounce(
    async (signal, q: string) => {
      const res = await fetch(`/api/users?q=${encodeURIComponent(q)}`, { signal });
      return res.json();
    },
    250,
    { retry: { retries: 2, delay: (a) => a * 100 } }
  );

  return (
    <div>
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          void search(e.target.value);
        }}
      />
      <span>{search.state.running ? 'Searching…' : `Idle (${debouncedQuery})`}</span>
    </div>
  );
}
```

The callback hooks return a stable function. Calls are honoured from the first commit on, including from a child's mount effect, a layout effect or a ref callback; calls during server rendering or after unmount are ignored (`useAsyncDebounce` rejects them with an `AbortError`).

`useDebouncedValue` / `useThrottledValue` accept `equalityFn` (default `Object.is`) for objects recreated on every render: `useDebouncedValue(filters, 300, { equalityFn: (a, b) => a.key === b.key })`.

## Comparison

| Feature | `debounce-throttle-lite` | `@tanstack/pacer` (beta) | `@tanstack/pacer-lite` | `es-toolkit` |
|---|---|---|---|---|
| Runtime dependencies | Zero | 2 (`@tanstack/store`, devtools client) | Zero | Zero |
| Scope | Dedicated timing package (~6 KB min+gzip UMD all-in) | Full rate-limiting/queueing suite | Sync subset of Pacer for libraries | Broad general utility library |
| Sync `debounce` / `throttle` + `AbortSignal` | Built-in | Built-in | Debounce/throttle (no `AbortSignal`) | Built-in |
| `throttle` never fires sooner than `wait` (property-tested) | Yes | — | — | — |
| Race-safe `asyncDebounce` / `asyncThrottle` (per-call `AbortController`) | Built-in | Built-in | — | — |
| `AbortSignal`-aware retry + backoff | Built-in | Built-in | — | `retry` utility (separate) |
| Rate limiting (fixed / sliding window) | `rateLimit` (+ weighted `cost`) | Built-in (+ async, queueing) | Built-in | — |
| `useSyncExternalStore` state (`.getState()` / `.subscribe()`) | Built-in | Built-in (Store) | — | — |
| `batchDebounce` / `asyncBatchDebounce` | Built-in | Batcher classes | Batcher | — |
| `keyedDebounce` (auto-GC `Map` + LRU flush) | Built-in | — | — | — |
| `rafThrottle` (with SSR fallback) | Built-in | — | — | — |
| React 18/19 hooks | Optional `./react` subpath | Separate `@tanstack/react-pacer` (+ many frameworks) | — | — |
| Queueing, priority, persistence | — | Built-in | Queuer | — |
| Explicit Resource Management (`[Symbol.dispose]`) | Built-in (lib-safe conditional type) | — | — | — |
| Agent docs shipped in the package (`llms.txt`, `AGENTS.md`, `SKILL.md`) | Built-in | Docs site `llms.txt` | — | — |

Checked against the published packages in December 2026 (`@tanstack/pacer` 0.23, `@tanstack/pacer-lite` 0.3, `es-toolkit` 1.54). For a delaying queue with per-call weights, `p-throttle` is also a good fit.

## API Reference

| Export / Member | Signature / Type | Description |
|-----------------|------------------|-------------|
| `debounce(fn, wait, opts?)` | `opts?: { leading?, trailing?, maxWait?, signal? }` | Delays execution until `wait` ms after last call |
| `throttle(fn, wait, opts?)` | `opts?: { leading?, trailing?, signal? }` | Limits execution to at most once per `wait` ms |
| `asyncDebounce(fn, wait, opts?)` | `fn(signal, ...args) => Promise<R>` | Race-safe async debounce with `onAbort`, `onSuccess`, `onError`, `retry`, `.getState()`, `.subscribe()` |
| `asyncThrottle(fn, wait, opts?)` | `fn(signal, ...args) => Promise<R>` | Race-safe async throttle with `abortPrevious` (default `true`), `onAbort`, `onSuccess`, `onError`, `retry`, `.getState()`, `.subscribe()` |
| `batchDebounce(fn, wait, opts?)` | `fn(items: T[]) => R` | Sync burst batcher (`maxSize`, `maxWait`, `signal`, `onSuccess`, `onError`, `.size()`) |
| `asyncBatchDebounce(fn, wait, opts?)` | `fn(signal, items: T[]) => Promise<R>` | Async burst batcher (`maxSize`, `maxWait`, `signal`, `onAbort`, `onSuccess`, `onError`, `.size()`) |
| `keyedDebounce(fn, wait, opts)` | `opts: { getKey, maxKeys?, ...DebounceOptions }` | Per-key debounce with auto-GC `Map` & LRU eviction flush |
| `rafThrottle(fn, opts?)` | `opts?: { signal? }` | Coalesces calls once per `requestAnimationFrame` (`setTimeout(..., 16)` SSR fallback) |
| `rateLimit(fn, opts)` | `opts: { limit, window, windowType?, cost?, now?, onReject?, signal? }` | Runs at most `limit` units (calls, or `cost` units) per `window` ms and rejects the rest; `.remaining()`, `.msUntilNextSlot(units?)`, `.reset()` |
| `debounce-throttle-lite/react` | `useDebouncedValue`, `useThrottledValue`, `useDebouncedCallback`, `useThrottledCallback`, `useAsyncDebounce` | Optional React 18/19 StrictMode & SSR-safe hooks (`"use client";`) |
| `.pending` / `.pending(key?)` | `boolean` / `() => boolean` | Property on `debounce`/`throttle`/`rafThrottle`; method on async, batch & keyed variants |
| `.isPending()` / `.isPending(key?)` | `() => boolean` | Method form available on every utility |
| `.flush()` / `.cancel()` / `.dispose()` | Control & cleanup methods | Flush, cancel, or dispose timers + detach `AbortSignal` listeners (`[Symbol.dispose]`) |

Delays are clamped to `0..2147483647` ms (the `setTimeout` limit; larger values would otherwise fire after ~1 ms), and `maxWait: Infinity` means "no maximum".

`throttle` guarantees at least `wait` ms between two invocations (lodash's `throttle` can fire sooner right after a trailing call). With `onAbort: 'ignore'`, calls dropped with no replacement (`.cancel()`, an aborted `signal`) resolve with `undefined` even though the promise type is `Promise<TResult>`; check for it.

## CDN / UMD

```html
<script src="https://unpkg.com/debounce-throttle-lite"></script>
<script>const { debounce, batchDebounce } = window.DebounceThrottle;</script>
```

The UMD file (also exposed as `debounce-throttle-lite/umd`) is meant for `<script>` tags and CDNs only: it registers `window.DebounceThrottle` and has no module exports. In bundlers and Node.js, import from `debounce-throttle-lite`.

Runs in browsers with ES2020 support (Chrome/Edge 80+, Firefox 74+, Safari 13.1+), Node.js 18+, Bun and Deno (all checked in CI: Node 18, 20, 22, 24 and 26; 18 and 20 are end-of-life upstream and stay tested because `engines` declares `>=18`).

## AI & Security Resources

- **[llms.txt →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/llms.txt)** (also exported at `debounce-throttle-lite/llms.txt`)
- **[AGENTS.md →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/AGENTS.md)**
- **[Agent Skill (`SKILL.md`) →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/skills/debounce-throttle-lite/SKILL.md)**
- **[Security Policy →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/SECURITY.md)**

## Documentation & Links

- **[Full Guide, Async Race Lab & Framework Examples →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md)**
- **[Interactive Timeline & Race Lab Demo →](https://ytahirkose.github.io/debounce-throttle-lite/)**
- **[Report Issues →](https://github.com/ytahirkose/debounce-throttle-lite/issues)**

## License

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
