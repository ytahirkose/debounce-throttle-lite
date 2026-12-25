# debounce-throttle-lite

Control how often a function runs. This package has debounce and throttle for plain and async functions, plus batching, per-key debounce and rate limiting. It has no dependencies and is written in TypeScript. React hooks are available from a separate entry point.

[![npm](https://img.shields.io/npm/v/debounce-throttle-lite.svg)](https://www.npmjs.com/package/debounce-throttle-lite)
[![CI](https://github.com/ytahirkose/debounce-throttle-lite/actions/workflows/ci.yml/badge.svg)](https://github.com/ytahirkose/debounce-throttle-lite/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/LICENSE)

[Live demo](https://ytahirkose.github.io/debounce-throttle-lite/)

## Install

```bash
npm install debounce-throttle-lite
```

## Example

```ts
import { debounce } from 'debounce-throttle-lite';

const saveDraft = debounce((text: string) => {
  localStorage.setItem('draft', text);
}, 300);

saveDraft('Hel');
saveDraft('Hello'); // only this call runs, 300 ms later
```

`saveDraft.cancel()` drops the waiting call. `saveDraft.flush()` runs it now.

## Which function?

| You want to | Use |
| --- | --- |
| Run once after calls stop (autosave, validation) | `debounce` |
| Search as the user types, without old responses replacing new ones | `asyncDebounce` |
| Run at most once per interval and keep the latest call (scroll, resize) | `throttle`, `asyncThrottle` |
| Run at most once per animation frame | `rafThrottle` |
| Debounce each document or user separately | `keyedDebounce` |
| Collect items and handle them in groups (logs, streamed tokens) | `batchDebounce`, `asyncBatchDebounce` |
| Allow N calls per time window and reject the rest | `rateLimit` |

## Async search

`asyncDebounce` passes an `AbortSignal` as the first argument. A newer call aborts the older request.

```ts
import { asyncDebounce } from 'debounce-throttle-lite';

const search = asyncDebounce(async (signal, query: string) => {
  const res = await fetch(`/api/users?q=${encodeURIComponent(query)}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as string[];
}, 250);

try {
  console.log(await search('ada')); // call it without the signal
} catch (error) {
  // A replaced or cancelled call rejects with an AbortError.
  if ((error as Error).name !== 'AbortError') throw error;
}
```

It can also retry failed calls and report its state. See the [guide](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md).

## Rate limit

`rateLimit` never queues. A call over the limit returns `undefined`.

```ts
import { rateLimit } from 'debounce-throttle-lite';

const sendReport = rateLimit((name: string) => `sent ${name}`, { limit: 5, window: 60_000 });

if (sendReport('weekly') === undefined) {
  console.log(`Try again in ${sendReport.msUntilNextSlot()} ms`);
}
```

Pass `cost` to count something other than calls, such as tokens per minute.

## React

```tsx
import { useState } from 'react';
import { useDebouncedValue } from 'debounce-throttle-lite/react';

export function Search() {
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 250);

  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <p>Searching for: {debouncedQuery}</p>
    </>
  );
}
```

The other hooks are `useThrottledValue`, `useDebouncedCallback`, `useThrottledCallback` and `useAsyncDebounce`. They need React 18 or later and cancel pending work on unmount.

## Size and support

- Importing only `debounce` adds about 0.8 KB (minified and gzipped). The UMD file with everything is 6.7 KB.
- Node.js 18 or later, Bun, Deno, and browsers with ES2020.
- ESM, CommonJS and type declarations are included.

## When to use something else

- You need calls to wait in a queue, priorities or a concurrency limit: use [p-throttle](https://www.npmjs.com/package/p-throttle) or [@tanstack/pacer](https://www.npmjs.com/package/@tanstack/pacer).
- You need one limit shared by several servers: use a limiter backed by a store such as Redis. `rateLimit` counts in memory.
- You only need a plain debounce and already use lodash or es-toolkit: keep using theirs.

## Links

- [Guide](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md): all options, async behaviour, React details
- [Changelog](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/CHANGELOG.md)
- [Security policy](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/SECURITY.md)
- For coding agents: [llms.txt](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/llms.txt) and [SKILL.md](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/skills/debounce-throttle-lite/SKILL.md)

MIT © [Yaşar Tahir Köse](https://github.com/ytahirkose)
