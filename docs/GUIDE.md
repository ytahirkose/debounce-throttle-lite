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

### React Hook (with `AbortController` cleanup)

```tsx
import { useEffect, useMemo, useState } from 'react';
import { debounce } from 'debounce-throttle-lite';

export function SearchBox() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<string[]>([]);

  const search = useMemo(() => {
    const controller = new AbortController();
    const fn = debounce(
      async (q: string) => {
        if (!q.trim()) return setResults([]);
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, {
          signal: controller.signal
        });
        setResults(await res.json());
      },
      300,
      { signal: controller.signal }
    );
    return { fn, controller };
  }, []);

  useEffect(() => () => search.controller.abort(), [search]);

  return (
    <input
      value={query}
      onChange={(e) => {
        setQuery(e.target.value);
        search.fn(e.target.value);
      }}
      placeholder="Search..."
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
**method** on `asyncDebounce`, `asyncThrottle` and `keyedDebounce` (kept for backward
compatibility). `isPending()` is a method on **every** utility and returns the same value, so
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
    disabled) resolves with `undefined` — note this is outside the `Promise<TResult>` type.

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
  trailing call is **flushed** (invoked immediately) instead of being silently dropped.
- Return values are per key: a call returns the latest result for its own key while that key is
  active (e.g. the leading-edge result), otherwise `undefined`. `flush(key)` returns that key's
  result (`undefined` for an inactive key); `flush()` returns the result of the last flushed key.

### `AbortSignal` Lifecycle

- Passing an already-aborted `AbortSignal` ignores all invocations.
- Calling `controller.abort()` cancels any pending timer immediately and ignores future calls.

### Delay limits and `maxWait: Infinity`

Every delay (`wait`, `maxWait`, retry `delay`) is clamped to `0..2147483647` ms. Browsers and
Node.js overflow larger `setTimeout` delays to ~1 ms, so before 1.7.0 a 30-day `wait` fired almost
immediately. `NaN` and negative values mean `0`. `maxWait: Infinity` means "no maximum" (lodash
semantics); before 1.7.0 it behaved like `maxWait: wait`.

### `rateLimit`: hard quotas (LLM / tool calls, paid APIs)

`throttle` keeps the latest call and runs it later; `rateLimit` **drops** calls over the quota.
It creates no timers, so there is nothing pending to flush or cancel.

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

### React hooks (`debounce-throttle-lite/react`)

| Hook | Use it for |
|---|---|
| `useDebouncedValue(value, wait, { equalityFn? })` | Derived state that should settle (search query, filters) |
| `useThrottledValue(value, wait, { equalityFn? })` | Rendering fast-changing values (streamed LLM text, sliders) at a capped rate |
| `useDebouncedCallback(cb, wait, opts?)` | Autosave, resize end, validation |
| `useThrottledCallback(cb, wait, opts?)` | Scroll / pointer / window resize handlers |
| `useAsyncDebounce(fn, wait, opts?)` | Race-safe fetch with reactive `.state` |

Callback hooks return a stable function (safe in dependency arrays) that always calls the latest
callback. `equalityFn` (default `Object.is`) stops objects recreated on every render from restarting
the timer.

---

## Bundle Formats & Runtime Support

- **ESM:** `dist/index.js`
- **CommonJS:** `dist/index.cjs`
- **Browser UMD (minified):** `dist/index.umd.min.js` (`window.DebounceThrottle`), also exported as
  `debounce-throttle-lite/umd` and served by unpkg / jsDelivr (`unpkg`/`jsdelivr` fields).
  Full bundle ≈ 5.5 KB min+gzip (5625 bytes, `gzip -9`); ESM consumers tree-shake to what they import.
- **TypeScript Declarations:** `dist/index.d.ts` (ESM) and `dist/index.d.cts` (CommonJS), with
  explicit file extensions so `moduleResolution: node16/nodenext` works; zero `@types/node`
  dependency. `[Symbol.dispose]` is typed only when your `lib` includes `esnext.disposable`, so the
  declarations also compile with e.g. `lib: ["es2020", "dom"]` and `skipLibCheck: false`.
- **Runtimes:** Chrome 60+, Firefox 55+, Safari 12+, Edge 79+, Node.js 18+, Deno, Bun.

---

## License

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
