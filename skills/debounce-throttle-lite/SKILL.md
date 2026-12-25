---
name: debounce-throttle-lite
description: Write debounce, throttle, batching and rate-limit code with the debounce-throttle-lite npm package. Use when a project has this package installed, or when code needs cancellable search-as-you-type requests, autosave, throttled scroll handlers, batched events or tokens, a call or token quota, or React debounce and throttle hooks.
---

# debounce-throttle-lite

Install with `npm install debounce-throttle-lite`. If the project already uses lodash or es-toolkit and only needs a plain debounce, keep using that.

## Pick the function

| Need | Function |
| --- | --- |
| Autosave, validation: run once after calls stop | `debounce(fn, wait, { maxWait })` |
| Search as you type: abort the older request | `asyncDebounce(fn, wait, { retry })` |
| Scroll, resize: at most once per interval | `throttle(fn, wait)` |
| Pointer moves, canvas: once per frame | `rafThrottle(fn)` |
| Saves that must all finish, at most one start per interval | `asyncThrottle(fn, wait, { abortPrevious: false })` |
| One timer per document or user | `keyedDebounce(fn, wait, { getKey, maxKeys })` |
| Logs, events, streamed tokens in groups | `batchDebounce`, `asyncBatchDebounce` with `{ maxSize, maxWait }` |
| At most N calls per window, reject the rest | `rateLimit(fn, { limit, window })` |
| Tokens per minute | `rateLimit(fn, { limit, window, cost: (prompt) => tokens })` |
| React | `useDebouncedValue`, `useThrottledValue`, `useDebouncedCallback`, `useThrottledCallback`, `useAsyncDebounce` from `debounce-throttle-lite/react` |

It has no queue, priorities or concurrency limit. Use `p-throttle` or `@tanstack/pacer` for those. Limits are kept in memory, so use a store such as Redis for a limit across servers.

## Examples

```ts
import { asyncDebounce } from 'debounce-throttle-lite';

// `signal` is the first parameter. Callers pass only the query.
const search = asyncDebounce(
  async (signal, query: string) => {
    const res = await fetch(`/api/users?q=${encodeURIComponent(query)}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as string[];
  },
  250,
  {
    onSuccess: (users) => console.log(users),
    onError: (error) => console.error(error)
  }
);

void search('ada');
// Later, when it is no longer needed: search.dispose();
```

```tsx
import { useState } from 'react';
import { useDebouncedCallback } from 'debounce-throttle-lite/react';

export function Editor({ save }: { save: (text: string) => void }) {
  const [text, setText] = useState('');
  const saveSoon = useDebouncedCallback(save, 500, { maxWait: 5000 });

  return (
    <textarea
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        saveSoon(e.target.value);
      }}
      onBlur={() => saveSoon.flush()}
    />
  );
}
```

```ts
import { rateLimit } from 'debounce-throttle-lite';

const complete = rateLimit(async (prompt: string) => prompt.toUpperCase(), {
  limit: 90_000,
  window: 60_000,
  cost: (prompt) => Math.ceil(prompt.length / 4)
});

const result = complete('hello'); // a promise, or undefined when over the budget
if (result === undefined) console.log(`Retry in ${complete.msUntilNextSlot(2)} ms`);
```

## Check before you finish

- An async call that is not awaited has `onError` or `.catch()`. Aborted calls do not need it.
- Awaited calls ignore errors named `AbortError`, unless `onAbort: 'ignore'` is set. With `'ignore'`, a cancelled call resolves with `undefined`.
- Code uses `isPending()`. `pending` is a property on some functions and a method on others.
- Functions created outside React are disposed when their owner goes away.
- In React, `const { state } = search` is at the top level of the component. Reading `search.state` only inside a condition can show an old value with React Compiler.
- `keyedDebounce` has `maxKeys`, and batches have `maxSize` and `maxWait`, when input comes from users or the network.
- Tests with fake timers that do not replace `performance` pass `now: () => Date.now()` to `rateLimit`.
