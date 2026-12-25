# debounce-throttle-lite guide

Options, async behaviour, React details and runtime support. For a short introduction, see the [README](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/README.md). There is also a [live demo](https://ytahirkose.github.io/debounce-throttle-lite/).

- [Debounce and throttle](#debounce-and-throttle)
- [Async functions](#async-functions)
- [Per-key debounce](#per-key-debounce)
- [Batching](#batching)
- [Rate limiting](#rate-limiting)
- [React](#react)
- [Vue, Angular and plain DOM](#vue-angular-and-plain-dom)
- [Cleanup](#cleanup)
- [Files and runtime support](#files-and-runtime-support)

## Debounce and throttle

`debounce` waits until calls stop for `wait` milliseconds, then runs once with the latest arguments. `throttle` runs at most once per `wait` milliseconds. By default it runs the first call immediately and the latest one at the end of the interval.

```ts
import { debounce, throttle } from 'debounce-throttle-lite';

const controller = new AbortController();

const save = debounce((text: string) => localStorage.setItem('draft', text), 300, {
  leading: false, // default: do not run on the first call
  trailing: true, // default: run after calls stop
  maxWait: 1000, // while calls keep coming, still run every 1000 ms
  signal: controller.signal // aborting cancels pending work and ignores later calls
});

const onScroll = throttle(() => console.log(window.scrollY), 100, {
  leading: true, // default
  trailing: true, // default
  signal: controller.signal
});

save('hello');
save.isPending(); // true
save.flush(); // run now and return the result
save.cancel(); // drop the waiting call
window.addEventListener('scroll', onScroll, { signal: controller.signal });
```

A call returns the result of the most recent run, or `undefined` before the first one.

**`pending` and `isPending()`.** `isPending()` is a method on everything except `rateLimit`. `pending` is a boolean property on `debounce`, `throttle` and `rafThrottle`, but a method on the async, batch and keyed functions. It stays that way for backward compatibility, so prefer `isPending()`.

**Delays.** `wait`, `maxWait` and retry delays are limited to 0..2147483647 ms, the largest delay `setTimeout` supports. `NaN` and negative values count as 0. `maxWait: Infinity` means no maximum. A `maxWait` below `wait` is raised to `wait`.

**Compared with lodash.** `debounce` follows lodash's timing. `throttle` differs on purpose: it leaves at least `wait` ms between two runs, while lodash can run again sooner right after a trailing call. With both `leading` and `trailing` set to `false`, nothing runs.

## Async functions

`asyncDebounce` and `asyncThrottle` pass an `AbortSignal` as the first argument of your function. Callers do not pass it. Hand it to `fetch` or your SDK so that a replaced request is really cancelled.

```ts
import { asyncDebounce } from 'debounce-throttle-lite';

const suggest = asyncDebounce(
  async (signal, query: string) => {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as string[];
  },
  250,
  {
    maxWait: 1000,
    retry: { retries: 2, delay: (attempt) => attempt * 150 }
  }
);

input.addEventListener('input', async () => {
  try {
    renderResults(await suggest(input.value));
  } catch (error) {
    if ((error as Error).name !== 'AbortError') throw error;
  }
});
```

- `suggest.isPending()` is `true` while a call waits, runs or is about to retry.
- `suggest.flush()` starts the waiting call now. If none is waiting, it returns the promise of the running call.
- `suggest.cancel(reason?)` drops the waiting call and aborts the running one.

### Replaced and cancelled calls

`onAbort` decides what happens to the promise of a call that was replaced, dropped or cancelled.

With `'reject'`, the default, it rejects with an `AbortError`. If you did not await the promise, this does not cause an unhandled rejection. If you cancel or abort with your own `Error`, the promise rejects with that error instead. For example, `AbortSignal.timeout()` gives a `TimeoutError`.

With `'ignore'`, it does not reject because of the abort:

- A replaced call settles like the call that replaced it.
- A call ignored during a leading-only cooldown settles like the running call, or resolves with the last result.
- A call with no replacement (`cancel()`, an aborted `signal`) resolves with `undefined`. The return type does not show this, so check for it.

### Errors

A failed call rejects its promise. If you do not await the promise, either catch it or pass `onError`. When `onError` returns normally, the rejection counts as handled and Node.js does not exit because of it. Code that awaits the promise still gets the error. If `onSuccess` or `onError` throws, the promise rejects with that error.

### Retry

`retry` is a number, or `{ retries, delay, shouldRetry }`. Attempts are counted from 1. `NaN`, negative and infinite counts mean no retries. A replaced or cancelled call is never retried.

### Observable state

`getState()` returns `{ pending, running, executionCount, errorCount, lastError, lastExecutionTime }`. It returns the same object until something changes, so it works with `useSyncExternalStore`. `subscribe(listener)` returns a function that unsubscribes.

If a listener throws, the call and the other listeners continue. The error is reported with `reportError`, or thrown from a timer where that does not exist. In Node.js that ends the process, like any uncaught error in a timer.

### `asyncThrottle` and running calls

By default, starting a new call aborts the one that is still running. Set `abortPrevious: false` when every started call must finish, for example when saving. Calls that are still waiting are replaced by newer ones either way.

```ts
import { asyncThrottle } from 'debounce-throttle-lite';

const sync = asyncThrottle(
  async (signal, payload: { id: string }) => {
    await fetch('/api/sync', { method: 'POST', body: JSON.stringify(payload), signal });
  },
  1000,
  { abortPrevious: false }
);
```

## Per-key debounce

`keyedDebounce` keeps a separate timer for each key and removes the key when its work is done.

```ts
import { keyedDebounce } from 'debounce-throttle-lite';

const saveDocument = keyedDebounce(
  (doc: { id: string; body: string }) => localStorage.setItem(doc.id, doc.body),
  1000,
  { getKey: (doc) => doc.id, maxKeys: 500 }
);

saveDocument({ id: 'a', body: 'one' });
saveDocument({ id: 'b', body: 'two' });
saveDocument.flush('a'); // only document a
saveDocument.cancel(); // all remaining documents
```

- `cancel`, `flush` and `isPending` take a key. Without an argument they apply to all keys. Passing `undefined` explicitly means the key `undefined`.
- Set `maxKeys` when keys come from users. A new key above the limit pushes out the least recently called key, whose waiting call runs immediately. If that call throws, the error reaches the caller of the new key and the new call is not scheduled.
- If your function adds keys while it is being pushed out, the number of keys can go above `maxKeys` for a short time.
- Return values belong to the key: you get the latest result for that key while it is active, otherwise `undefined`.

## Batching

`batchDebounce` collects items and passes them to your function as an array. It flushes after `wait` ms without a new item, after `maxWait`, or when `maxSize` items are waiting.

```ts
import { asyncBatchDebounce, batchDebounce } from 'debounce-throttle-lite';

const appendTokens = batchDebounce(
  (tokens: string[]) => document.body.append(tokens.join('')),
  16,
  { maxWait: 50 }
);
appendTokens('Hel');
appendTokens('lo');
appendTokens.flush(); // for example at the end of a stream

const sendEvents = asyncBatchDebounce(
  async (signal, events: string[]) => {
    await fetch('/api/events', { method: 'POST', body: JSON.stringify(events), signal });
    return events.length;
  },
  200,
  { maxSize: 50, maxWait: 1000 }
);
const sent = await sendEvents('page-view'); // the result of the whole batch
```

A new async batch does not abort earlier ones. `cancel()` drops waiting items and aborts all running batches.

`batchDebounce` calls `onSuccess` and `onError` synchronously. If your function throws and there is no `onError`, the error goes to whoever triggered the flush, or is thrown from the timer.

## Rate limiting

`throttle` keeps the latest call and runs it later. `rateLimit` rejects calls over the limit: they return `undefined` and trigger `onReject`. It creates no timers and keeps its count in memory.

```ts
import { rateLimit } from 'debounce-throttle-lite';

const ask = rateLimit((prompt: string) => llm.complete(prompt), {
  limit: 3,
  window: 60_000,
  onReject: () => console.warn('Too many questions')
});

const answer = ask('Summarize this page'); // a promise, or undefined if rejected
ask.remaining(); // calls left
ask.msUntilNextSlot(); // 0 when a call is allowed now
ask.reset(); // forget all counted calls
```

- `windowType: 'sliding'` is the default: no period of `window` ms contains more than `limit` calls. With `'fixed'`, the count resets `window` ms after the first call, so two bursts can happen close together.
- `limit: 0` rejects every call. `limit: Infinity` allows every call.
- A `window` of 0, a negative number or `Infinity` turns limiting off and logs a warning in development.
- A missing or `NaN` `limit` or `window` throws a `TypeError`. So does an invalid `cost`.
- A call counts even if your function throws.
- Time comes from `performance.now()`, so changing the system clock has no effect. Some fake timers do not replace it. In that case pass `now: () => Date.now()`.

### Token budgets

`cost` is a number or a function of the arguments. `limit`, `remaining()` and `msUntilNextSlot(units)` then use the same unit. A call that costs more than `limit` is always rejected. Use whole numbers for units: with fractions such as 0.1, rounding can reject the last call that should just fit.

```ts
import { rateLimit } from 'debounce-throttle-lite';

const estimateTokens = (prompt: string) => Math.ceil(prompt.length / 4);

const complete = rateLimit((prompt: string) => llm.complete(prompt), {
  limit: 90_000,
  window: 60_000,
  cost: estimateTokens
});

// Wait for a free slot, but give up when the signal aborts.
async function completeWhenAllowed(prompt: string, signal = AbortSignal.timeout(120_000)) {
  for (;;) {
    signal.throwIfAborted();
    const result = complete(prompt);
    if (result !== undefined) return result;

    const wait = complete.msUntilNextSlot(estimateTokens(prompt));
    if (wait === Infinity) throw new Error('The prompt is larger than the whole budget');
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, wait);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
```

Keep the loop. Another caller may take the slot first, and `setTimeout` can fire up to a millisecond early.

## React

Import the hooks from `debounce-throttle-lite/react`. The file starts with `"use client"`.

| Hook | Use it for |
| --- | --- |
| `useDebouncedValue(value, wait, options?)` | A value that should settle first, such as a search query |
| `useThrottledValue(value, wait, options?)` | A value that changes quickly, such as streamed text |
| `useDebouncedCallback(callback, wait, options?)` | Autosave, validation |
| `useThrottledCallback(callback, wait, options?)` | Scroll, pointer and resize handlers |
| `useAsyncDebounce(fn, wait, options?)` | Requests, with a `state` you can render |

```tsx
import { useState } from 'react';
import { useAsyncDebounce } from 'debounce-throttle-lite/react';

export function SearchBox() {
  const [results, setResults] = useState<string[]>([]);

  const search = useAsyncDebounce(
    async (signal, query: string) => {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
      return (await res.json()) as string[];
    },
    300,
    { onSuccess: setResults, onError: console.error }
  );
  const { state } = search;

  return (
    <>
      <input onChange={(e) => void search(e.target.value)} />
      <p>{state.running ? 'Searching…' : `${results.length} results`}</p>
    </>
  );
}
```

**React Compiler.** Read `state` at the top level of the component, as above. `search` is the same function on every render. If you only read `search.state` inside a condition, the compiler can treat it as unchanged and keep showing the old value.

**Stable functions.** The callback hooks and `useAsyncDebounce` return a function that keeps its identity, so it is safe in dependency arrays. It always calls your latest callback. Inline callbacks do not reset timers. Changing a timing option such as `wait` or `leading` does, and cancels waiting work.

**Mount and unmount.** You can call the returned function from effects, layout effects and ref callbacks. Unmounting cancels everything. Calls during server rendering or after unmount do nothing, and `useAsyncDebounce` rejects them with an `AbortError`.

**While effects re-run.** React can detach and re-attach effects, for example in StrictMode, after an option change or when an `<Activity>` becomes visible. Calls made in between are kept and run once the hook is attached again. If the component is really gone, they are dropped. In development, StrictMode simulates an unmount, so a "save on unmount" call in a child's cleanup runs once there. This does not happen in production.

**Without `window`.** In renderers without a global `window`, such as Ink, calls made before the component's first effect are ignored.

**`equalityFn`.** `useDebouncedValue` and `useThrottledValue` compare values with `Object.is`. Pass `equalityFn` when you create a new object on each render, and compare something like an id. When several equal values arrive while one is waiting, `useDebouncedValue` keeps the first and `useThrottledValue` keeps the latest.

Avoid `useMemo(() => debounce(...))` together with an effect that aborts its signal. In StrictMode the memoized function outlives the simulated unmount and stays aborted.

## Vue, Angular and plain DOM

```vue
<template>
  <input v-model="query" @input="search(query)" />
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { asyncDebounce } from 'debounce-throttle-lite';

const query = ref('');
const results = ref<string[]>([]);

const search = asyncDebounce(
  async (signal, q: string) => {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal });
    return (await res.json()) as string[];
  },
  300,
  { onSuccess: (items) => (results.value = items), onError: console.error }
);

onUnmounted(search.dispose);
</script>
```

```typescript
import { Injectable, OnDestroy } from '@angular/core';
import { asyncDebounce } from 'debounce-throttle-lite';

@Injectable()
export class SearchService implements OnDestroy {
  readonly search = asyncDebounce(async (signal, query: string) => {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
    return (await res.json()) as string[];
  }, 300);

  ngOnDestroy() {
    this.search.dispose();
  }
}
```

```javascript
import { rafThrottle } from 'debounce-throttle-lite';

const move = rafThrottle((event) => {
  document.querySelector('#cursor').style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
});
window.addEventListener('pointermove', move);
```

`rafThrottle` uses `requestAnimationFrame`, which browsers pause in background tabs. The waiting call then runs when the tab is visible again. Without `requestAnimationFrame` it uses a 16 ms timer.

## Cleanup

Every function has `dispose()`. It cancels waiting work and removes the listener from the `signal` you passed. Call it when the signal lives longer than the function. `cancel()` keeps the listener, so you can go on using the function.

Where the runtime has `Symbol.dispose`, you can use `using`. TypeScript needs `esnext.disposable` in `lib`.

```ts
import { debounce } from 'debounce-throttle-lite';

{
  using log = debounce((message: string) => console.log(message), 100);
  log('hello');
  log.flush();
} // disposed here
```

## Files and runtime support

| Import | File |
| --- | --- |
| `debounce-throttle-lite` | `dist/index.js` (ESM), `dist/index.cjs` (CommonJS) |
| `debounce-throttle-lite/react` | `dist/react.js`, `dist/react.cjs` |
| `debounce-throttle-lite/umd` | `dist/index.umd.min.js`, for `<script>` tags only |

The first two share `dist/core.*`, so importing both does not duplicate code. The UMD file sets `window.DebounceThrottle` and has no module exports. unpkg and jsDelivr serve it. It is 6.7 KB minified and gzipped.

- **Browsers:** Chrome and Edge 80, Firefox 74, Safari 13.1 or later (ES2020).
- **Node.js:** 18 or later. CI tests 18, 20, 22, 24 and 26. Versions 18 and 20 no longer get updates from the Node.js project.
- **Bun and Deno:** covered by a smoke test in CI.
- **TypeScript:** works with `moduleResolution` set to `bundler`, `node16` or `nodenext`. `@types/node` is not needed.

MIT © [Yaşar Tahir Köse](https://github.com/ytahirkose)
