---
name: debounce-throttle-lite
description: Choose and implement the right rate-limiting primitive from debounce-throttle-lite (sync/async debounce, throttle, batchDebounce, asyncBatchDebounce, keyedDebounce, rafThrottle, rateLimit, retry, observable state, and React 18/19 hooks).
---

# debounce-throttle-lite Skill

Use `debounce-throttle-lite` whenever you need lightweight, zero-dependency rate limiting, race-safe async cancellation, burst batching, per-key debouncing, animation-frame throttling, or StrictMode/SSR-safe React hooks.

## Choosing the Right Primitive

| Scenario | Recommended API | Why |
|---|---|---|
| Search input (sync side effect / autosave) | `debounce(fn, wait, { maxWait, signal })` | Delays until idle; `maxWait` prevents starvation |
| Autocomplete / remote API query | `asyncDebounce(fn, wait, { maxWait, retry, onAbort })` | Aborts stale queued & in-flight `AbortController`s |
| Scroll / pointer / resize handler | `throttle(fn, wait, { leading, trailing, signal })` | At most once per `wait` ms |
| Animation / canvas / layout writes | `rafThrottle(fn, { signal })` | Synced to `requestAnimationFrame` (`setTimeout(16)` SSR fallback) |
| Rate-limited API writes (keep all) | `asyncThrottle(fn, wait, { abortPrevious: false, retry })` | Starts at most once per window without aborting in-flight saves |
| LLM token deltas / analytics / bulk writes | `batchDebounce` / `asyncBatchDebounce` | Collects `TItem[]` until `maxSize` or `wait`/`maxWait` ms |
| Multi-entity debouncing (per user/doc ID) | `keyedDebounce(fn, wait, { getKey, maxKeys })` | Independent timers/results, auto-GC `Map`, LRU eviction flushes |
| Hard quota: max N LLM/tool calls per window, drop extras | `rateLimit(fn, { limit, window, windowType, onReject })` | Rejects (never queues) beyond quota; `.remaining()`, `.msUntilNextSlot()` |
| React 18/19 value or callback or async search | `debounce-throttle-lite/react` (`useDebouncedValue`, `useThrottledValue`, `useDebouncedCallback`, `useThrottledCallback`, `useAsyncDebounce`) | `"use client";`, StrictMode/SSR safe, unmount cleanup; `equalityFn` for object values |

## Core Patterns

### 1. Race-safe async request with retry & observable state

```ts
import { asyncDebounce } from 'debounce-throttle-lite';

const search = asyncDebounce(
  async (signal, query: string) => {
    const res = await fetch(`/api/users?q=${encodeURIComponent(query)}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as string[];
  },
  250,
  {
    maxWait: 1000,
    retry: {
      retries: 2,
      delay: (attempt) => attempt * 150,
      shouldRetry: (err) => !(err instanceof TypeError)
    },
    onSuccess: (items, query) => console.log(query, items.length),
    onError: (err) => console.error(err)
  }
);

// useSyncExternalStore-compatible
const unsub = search.subscribe(() => {
  console.log(search.getState()); // { pending, running, executionCount, errorCount, lastError, lastExecutionTime }
});

// Cleanup on teardown
unsub();
search.dispose();
```

### 2. Batching streaming LLM token deltas

```ts
import { asyncBatchDebounce } from 'debounce-throttle-lite';

const persistTokens = asyncBatchDebounce(
  async (signal, tokens: string[]) => {
    await fetch('/api/messages/delta', {
      method: 'POST',
      body: JSON.stringify({ text: tokens.join('') }),
      signal
    });
    return tokens.length;
  },
  80,
  { maxSize: 32, maxWait: 250, onAbort: 'ignore' }
);
```

### 3. React 18/19 hooks (`debounce-throttle-lite/react`)

```tsx
import { useAsyncDebounce, useDebouncedValue } from 'debounce-throttle-lite/react';

export function FilterBox({ query }: { query: string }) {
  const debouncedQuery = useDebouncedValue(query, 250);
  const fetchItems = useAsyncDebounce(
    async (signal, q: string) => (await fetch(`/api/items?q=${encodeURIComponent(q)}`, { signal })).json(),
    250,
    { retry: 1 }
  );
  return (
    <button onClick={() => void fetchItems(debouncedQuery)}>
      {fetchItems.state.running ? 'Loading…' : `Search "${debouncedQuery}"`}
    </button>
  );
}
```

## Common Pitfalls

- **`pending` shape:** boolean property on `debounce`, `throttle`, `rafThrottle`; method on `asyncDebounce`, `asyncThrottle`, `batchDebounce`, `asyncBatchDebounce`, `keyedDebounce`. Prefer `.isPending()` in generic code.
- **Unbound memory:** Always pass `maxKeys` to `keyedDebounce` and `maxSize` + `maxWait` to `batchDebounce` / `asyncBatchDebounce` for untrusted/high-volume streams.
- **Listener leaks:** Call `.dispose()` (or `using x = ...`) when passing a long-lived `AbortSignal`. `.cancel()` keeps the abort listener attached for reuse.
- **`asyncThrottle` default:** `abortPrevious` defaults to `true` (aborts previous in-flight call). Pass `abortPrevious: false` when every started call must finish.
- **`throttle` vs `rateLimit`:** `throttle` keeps the latest call and runs it later; `rateLimit` drops calls over quota. Use `rateLimit` when extra calls must not happen at all.
- **Throwing callbacks:** a throwing `onSuccess`/`onError` rejects that call's promise with the thrown error; it never becomes an unhandled rejection.
- **React subpath imports:** Import hooks from `debounce-throttle-lite/react`, never from the root entrypoint. The root entrypoint stays framework-agnostic and Server-Component safe.
