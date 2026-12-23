# debounce-throttle-lite Full Guide

> Zero-dependency TypeScript debounce & throttle utilities with `leading`, `trailing`, `maxWait`, `.cancel()`, `.flush()`, `.pending`, and `AbortSignal` support.

- **[Live Interactive Demo →](https://ytahirkose.github.io/debounce-throttle-lite/)**
- **[Package README →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/README.md)**

---

## Installation

```bash
npm install debounce-throttle-lite
# or
pnpm add debounce-throttle-lite
# or
yarn add debounce-throttle-lite
```

---

## Debounce vs. Throttle

### Debounce (`debounce(fn, wait, options?)`)
**"Wait until activity stops for `wait` milliseconds."**
- **Best for:** Search inputs, form validation, autosave, resize completion.
- Supports `maxWait` to guarantee execution during continuous bursts.

### Async Race-Safe Debounce (`asyncDebounce(fn, wait, options?)`)
**"Debounce async work AND abort stale queued or in-flight requests automatically."**
- **Best for:** Live autocomplete / typeahead search, remote filter queries, AI streaming prompts, async form validation.
- Passes a fresh `AbortSignal` as the first argument to `fn(signal, ...args)`.
- Whenever a newer call arrives (or `.cancel()` / external `options.signal` fires), any queued timer AND any currently in-flight `AbortController` are immediately aborted with `AbortError`, preventing slow earlier responses from overwriting faster newer responses.
- Pre-attaches internal rejection guards on aborted promises so unawaited fire-and-forget calls (`search('r'); search('re'); await search('react')`) never crash Node/browsers with `UnhandledPromiseRejection`, while explicitly awaited callers still receive `AbortError` cleanly (or set `onAbort: 'ignore'`).

### Throttle (`throttle(fn, wait, options?)`)
**"Run at most once every `wait` milliseconds."**
- **Best for:** Scroll listeners, mousemove/pointer tracking, rate-limited button clicks, telemetry sampling.
- Fires on the leading edge by default (`leading: true`) and schedules a trailing call (`trailing: true`) when invoked inside the cooldown window.

---

## Framework Examples

### React (`debounce-throttle-lite/react`)

Use the hooks: they are StrictMode-safe and clean up on unmount. (Avoid hand-rolling
`useMemo(() => debounce(...))` plus an effect that aborts a controller: under React StrictMode the
memoized function survives the simulated unmount whose cleanup aborted it, so it never runs again.)

```tsx
import { useState } from 'react';
import { useAsyncDebounce } from 'debounce-throttle-lite/react';

export function SearchBox() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<string[]>([]);

  const search = useAsyncDebounce(
    async (signal, q: string) => {
      if (!q.trim()) return [];
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal });
      return (await res.json()) as string[];
    },
    300,
    { onSuccess: setResults, onAbort: 'ignore' }
  );

  return (
    <input
      value={query}
      onChange={(e) => {
        setQuery(e.target.value);
        void search(e.target.value);
      }}
      placeholder={search.state.running ? 'Searching…' : 'Search...'}
    />
  );
}
```

### Vue 3 Composition API

```vue
<template>
  <input v-model="query" @input="handleSearch" />
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { debounce } from 'debounce-throttle-lite';

const query = ref('');
const controller = new AbortController();

const performSearch = debounce(
  async (q: string) => {
    await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
  },
  300,
  { signal: controller.signal }
);

const handleSearch = () => performSearch(query.value);
onUnmounted(() => controller.abort());
</script>
```

### Angular Service

```typescript
import { Injectable, OnDestroy } from '@angular/core';
import { debounce } from 'debounce-throttle-lite';

@Injectable({ providedIn: 'root' })
export class SearchService implements OnDestroy {
  private controller = new AbortController();

  search = debounce(
    async (query: string) => {
      const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`, {
        signal: this.controller.signal
      });
      return response.json();
    },
    300,
    { signal: this.controller.signal }
  );

  ngOnDestroy() {
    this.controller.abort();
  }
}
```

### Vanilla JS & DOM Listeners

```javascript
import { debounce, throttle } from 'debounce-throttle-lite';

const controller = new AbortController();

const handleScroll = throttle(
  () => {
    document.querySelector('#scroll-y').textContent = `${window.scrollY}px`;
  },
  100,
  { signal: controller.signal }
);

const saveDraft = debounce(
  (text) => localStorage.setItem('draft', text),
  400,
  { maxWait: 2000, signal: controller.signal }
);

window.addEventListener('scroll', handleScroll, { signal: controller.signal });
```

---

## Advanced Options & Control Methods

### Options

```ts
// Debounce options
const debounced = debounce(fn, 300, {
  leading: false,   // Invoke on leading edge (default: false)
  trailing: true,   // Invoke on trailing edge (default: true)
  maxWait: 1000,    // Guarantee invocation at least every 1000ms
  signal: ac.signal // Cancel pending calls when AbortSignal aborts
});

// Throttle options
const throttled = throttle(fn, 150, {
  leading: true,    // Invoke on leading edge (default: true)
  trailing: true,   // Invoke trailing call after cooldown (default: true)
  signal: ac.signal // Cancel pending calls when AbortSignal aborts
});
```

### Control API (`.cancel()`, `.flush()`, `.pending`, `.isPending()`)

`pending` is a **read-only boolean property** on `debounce`, `throttle` and `rafThrottle`, but a
**method** on `asyncDebounce`, `asyncThrottle`, `batchDebounce`, `asyncBatchDebounce` and
`keyedDebounce` (kept for backward compatibility). `isPending()` is a method on **every** utility and returns the same value, so
prefer it in code that handles several kinds.

```ts
const save = debounce(persistForm, 500);

save({ name: 'Ada' });
console.log(save.pending);     // true (boolean property, not a method)
console.log(save.isPending()); // true (same value, method form available everywhere)

// Execute immediately and clear pending timer
const result = save.flush();

// Or discard pending invocation completely
save.cancel();
```

### `asyncDebounce` Race-Safe Typeahead Recipe

```ts
import { asyncDebounce } from 'debounce-throttle-lite';

const controller = new AbortController();

const fetchSuggestions = asyncDebounce(
  async (signal: AbortSignal, query: string) => {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as string[];
  },
  250,
  {
    maxWait: 1000,
    signal: controller.signal,
    onAbort: 'reject' // default; or 'ignore' (see below)
  }
);

// Even if 're' takes 900ms and 'react' takes 150ms:
// calling fetchSuggestions('react') immediately aborts 're' via `signal`!
input.addEventListener('input', async (e) => {
  try {
    const items = await fetchSuggestions((e.target as HTMLInputElement).value);
    renderResults(items);
  } catch (err) {
    if ((err as Error)?.name !== 'AbortError') throw err;
  }
});

// Control API on asyncDebounce:
console.log(fetchSuggestions.pending()); // true while queued OR in-flight (method!)
await fetchSuggestions.flush();          // runs queued work immediately (or awaits in-flight)
fetchSuggestions.cancel();               // clears timer AND aborts in-flight AbortController
```

### `onAbort: 'reject' | 'ignore'`

- `'reject'` (default): superseded, dropped, cancelled or aborted calls reject with an `AbortError`
  (unawaited calls never cause unhandled-rejection crashes).
- `'ignore'`: those promises never reject with an `AbortError` and never hang:
  - a **superseded** call settles exactly like the call that replaced it (lodash-like: it resolves
    with the newer call's result, or rejects with the newer call's genuine error);
  - a call **ignored during a leading-only cooldown** settles like the active leading call (or
    resolves with the last result once that call finished);
  - a call dropped with **no replacement** (`.cancel()`, external `signal` abort, both edges
    disabled) resolves with `undefined` — note this is outside the `Promise<TResult>` type, so
    check for `undefined` before using the value.

### `onError` and unawaited calls

Async utilities (`asyncDebounce`, `asyncThrottle`, `asyncBatchDebounce`) reject a failed call's
promise with the error. If you pass `onError` and it returns normally, the rejection is marked
as handled, so fire-and-forget calls (`search(q)` without `await`) do not trigger
`unhandledRejection` (which terminates Node.js by default); callers that `await` still receive the
error. Without `onError`, catch the promise yourself. If `onError` throws, that error becomes the
rejection. The **sync** `batchDebounce` is different: `fn`, `onSuccess` and `onError` run
synchronously, so a throw propagates to the caller of `flush()` / the enqueuing call, or is
thrown from the timer callback.

### `asyncThrottle` and in-flight work

```ts
const sync = asyncThrottle(
  async (signal: AbortSignal, payload: Payload) => api.save(payload, { signal }),
  1000,
  { leading: true, trailing: true, abortPrevious: false }
);
```

`asyncThrottle` starts `fn` at most once per `wait` ms. By default (`abortPrevious: true`, the
1.4.0 behaviour) starting a new invocation aborts a call that is still running, which prevents
stale out-of-order results. Pass `abortPrevious: false` to let in-flight work finish (e.g. saves
that must all complete): every started call then resolves with its own result. Queued calls that
have not started are always superseded by newer calls.

### `keyedDebounce` keys, eviction and results

- `cancel()`, `flush()`, `pending()` / `isPending()` with **no argument** target all keys; an
  explicitly passed `undefined` targets the `undefined` key.
- With `maxKeys`, the least-recently-called key is evicted when a new key arrives, and its pending
  trailing call is **flushed** (invoked immediately) instead of being silently dropped. Eviction
  does a bounded amount of work per call: if the flushed `func` itself adds keys synchronously,
  they are trimmed once more, and the map can exceed `maxKeys` only by keys those flushes create
  in turn until the next new key arrives (before 1.8.2 such a `func` could loop forever).
- Return values are per key: a call returns the latest result for its own key while that key is
  active (e.g. the leading-edge result), otherwise `undefined`. `flush(key)` returns that key's
  result (`undefined` for an inactive key); `flush()` returns the result of the last flushed key.

### `AbortSignal` Lifecycle

- Sync utilities (`debounce`, `throttle`, `rafThrottle`, `keyedDebounce`, `batchDebounce`): an
  aborted signal cancels pending work immediately and ignores future calls.
- Async utilities: queued and in-flight calls are aborted; later calls settle per `onAbort`
  (reject with `AbortError`, or resolve `undefined` with `'ignore'`).
- `rateLimit`: every later call is rejected (`onReject` runs), `remaining()` is `0` and
  `msUntilNextSlot()` is `Infinity`.

### Delay limits and `maxWait: Infinity`

Every delay (`wait`, `maxWait`, retry `delay`) is clamped to `0..2147483647` ms. Browsers and
Node.js overflow larger `setTimeout` delays to ~1 ms, so before 1.7.0 a 30-day `wait` fired almost
immediately. `NaN` and negative values mean `0`. `maxWait: Infinity` means "no maximum" (lodash
semantics); before 1.7.0 it behaved like `maxWait: wait`.
`retry` / `retry.retries` is floored; `0`, negative, `NaN` and non-finite values (including
`Infinity`) mean no retries, so a retry storm cannot be configured by accident.

A `.subscribe()` listener that throws does not break the call that changed the state nor the other
listeners: its error is rethrown asynchronously (`reportError`, else from a `setTimeout`), like an
error in an `EventTarget` listener (since 1.8.1; before, it was thrown into the caller and could
leave the call running forever). This includes listeners added with `useAsyncDebounce(...).subscribe()`.
In Node.js, which has no global `reportError`, the error surfaces as an uncaught exception from a
timer and terminates the process by default, like any error thrown from a timer callback.

### `throttle` timing guarantee

`throttle` never invokes `fn` sooner than `wait` ms after the previous invocation (verified by a
seeded property test over hundreds of random call schedules). lodash's `throttle` can fire sooner
right after a trailing call because it is built on `debounce` with `maxWait`.

### `rateLimit`: hard quotas (LLM / tool calls, paid APIs)

`throttle` keeps the latest call and runs it later; `rateLimit` **drops** calls over the quota.
It creates no timers, so there is nothing pending to flush or cancel. Time is measured with the
monotonic `performance.now()` (falling back to `Date.now()`), so changing the system clock cannot
lock or reset the quota (pass `now: () => number` to use another clock, e.g. under fake timers that
leave `performance` real); if the fallback or a custom clock goes backwards, the window restarts at
the new time and keeps the units already used (sliding and, since 1.8.1, fixed). `limit` and `window` must be numbers (a missing, non-number or `NaN` value throws a `TypeError`). `limit: 0` (or negative) rejects every call, `limit: Infinity` allows every call, and without `cost` a fractional `limit` is floored, so `remaining()` stays an integer. `window` should be a positive finite number of ms: a `window` `<= 0` or `Infinity` does not limit anything (1.7 behaviour; a one-time warning is logged when `process.env.NODE_ENV` is readable and not `"production"`, so production bundles and plain `<script>`/UMD use stay silent). A cost function is validated on every call, also with `limit: 0` or `Infinity`. `msUntilNextSlot()` is rounded up to whole milliseconds, so waiting that long with `setTimeout` never retries too early. An invalid `cost`/`windowType`/`now` throws a
`TypeError` too. A call that runs consumes its units even if it throws; a zero-cost call always
runs and is not recorded.

```ts
import { rateLimit } from 'debounce-throttle-lite';

const ask = rateLimit((prompt: string) => llm.complete(prompt), {
  limit: 3,             // at most 3 executions
  window: 60_000,       // per minute
  windowType: 'sliding', // default; 'fixed' resets one window after the first execution
  onReject: () => toast(`Slow down: next slot in ${Math.ceil(ask.msUntilNextSlot() / 1000)} s`)
});

const answer = ask('Summarize this page'); // the promise from llm.complete, or undefined if rejected
ask.remaining();   // executions left now
ask.reset();       // e.g. after the user upgrades their plan
```

Weighted budgets (tokens per minute): pass `cost` (a number, or a function of the call's
arguments). `remaining()` then reports units, and `msUntilNextSlot(units)` tells you when a call of
that size fits. A call costing more than `limit` is rejected immediately (it can never fit).

```ts
const complete = rateLimit((prompt: string) => llm.complete(prompt), {
  limit: 90_000,
  window: 60_000,
  cost: (prompt) => Math.ceil(prompt.length / 4) // rough token estimate
});

// Wait-and-retry recipe (no internal queue): back off for the reported time, with a deadline.
async function completeWithBackoff(prompt: string, signal = AbortSignal.timeout(120_000)) {
  for (;;) {
    signal.throwIfAborted(); // respect the deadline before every attempt
    const result = complete(prompt);
    if (result !== undefined) return result;
    const wait = complete.msUntilNextSlot(Math.ceil(prompt.length / 4));
    if (!Number.isFinite(wait)) throw new Error('Prompt exceeds the per-minute token budget');
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort); // no listener piles up per retry
        resolve();
      }, wait);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
```

### React hooks (`debounce-throttle-lite/react`)

| Hook | Use it for |
|---|---|
| `useDebouncedValue(value, wait, { equalityFn? })` | Derived state that should settle (search query, filters) |
| `useThrottledValue(value, wait, { equalityFn? })` | Rendering fast-changing values (streamed LLM text, sliders) at a capped rate |
| `useDebouncedCallback(cb, wait, opts?)` | Autosave, resize end, validation |
| `useThrottledCallback(cb, wait, opts?)` | Scroll / pointer / window resize handlers |
| `useAsyncDebounce(fn, wait, opts?)` | Race-safe fetch with reactive `.state` |

Callback hooks return a stable function (safe in dependency arrays) that always calls the latest
callback. Calls are honoured from the first commit on, including calls from a child's mount effect,
a layout effect or a ref callback; calls during server rendering or after unmount are ignored
(`useAsyncDebounce` rejects them with an `AbortError`). A call made while the hook's effect is
detached (between cleanup and re-run: React StrictMode's simulated remount, a timing option change,
or an `<Activity>` becoming visible again) is queued and replayed on the re-attached limiter in the
same commit; if the effect has not re-attached by the next microtask the component is gone, and the
call is dropped (`useAsyncDebounce` settles it as aborted, without unhandled rejections), so e.g. a
call from a child's unmount cleanup never runs. In development, StrictMode's simulated unmount runs
child cleanups once, so a "save on unmount" call from a child cleanup is replayed once there;
production never does this. Queued calls count for `isPending()`/`pending()`; `cancel()` and
`dispose()` drop them (async ones reject with `AbortError`), and `flush()` flushes them right after
they replay on re-attach (in the same commit), or not at all if the component is gone, so
`save(x); save.flush()` in a child's unmount cleanup never saves after a real unmount. If
a replayed callback throws, the other queued calls still run, the hook stays intact, and the first
error is rethrown asynchronously via `reportError` (or a `setTimeout`), like an error thrown from a
debounce timer. The latest callback is published in `useInsertionEffect`, so a
child's layout or passive effect always calls the current one. Early calls (before the hook's own
effect) need a browser-like global `window`; in non-DOM renderers or environments without it
(React Native without a `window` shim, Ink, Web Workers, Deno without `window`) such calls are
ignored like server-render calls, and calls from the first commit on work normally. Changing a timing option (`wait`,
`leading`, …) recreates the limiter and cancels its pending call. `equalityFn` (default `Object.is`) stops objects recreated on every render from restarting
the timer, also while a value is pending (since 1.8.2). It must behave like an equality: symmetric
and transitive (e.g. compare ids or keys, not `<=`), otherwise which value ends up committed is
unspecified. When several equal values arrive during the wait, `useDebouncedValue` keeps the
**first** one (they do not restart its timer), while `useThrottledValue` commits the **latest** one at
its next trailing edge.

---

## Bundle Formats & Runtime Support

- **ESM:** `dist/index.js`
- **CommonJS:** `dist/index.cjs`
- **Shared chunk:** `dist/core.js` / `dist/core.cjs` hold the implementation used by both the root
  entry and the React entry, so importing both does not duplicate code.
- **Browser UMD (minified):** `dist/index.umd.min.js` (`window.DebounceThrottle`), also exported as
  `debounce-throttle-lite/umd` (for `<script>`/CDN use only: it has no module exports, so bundlers
  and Node.js should import the package root) and served by unpkg / jsDelivr.
  Full bundle ≈ 6 KB min+gzip (6360 bytes, `gzip -9`); ESM consumers tree-shake to what they import.
- **TypeScript Declarations:** `dist/index.d.ts` (ESM) and `dist/index.d.cts` (CommonJS), with
  explicit file extensions so `moduleResolution: node16/nodenext` works; zero `@types/node`
  dependency. `[Symbol.dispose]` is typed only when your `lib` includes `esnext.disposable`, so the
  declarations also compile with e.g. `lib: ["es2020", "dom"]` and `skipLibCheck: false`.
- **Runtimes:** browsers with ES2020 support (Chrome/Edge 80+, Firefox 74+, Safari 13.1+; the
  build keeps `?.` and `??`), Node.js 18+ (CI tests 18, 20, 22, 24 and 26 against the published build; 18 and 20 are end-of-life
  upstream but stay tested because `engines` declares `>=18`),
  Bun and Deno (CI smoke tests).

---

## License

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
