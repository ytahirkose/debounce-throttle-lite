# debounce-throttle-lite

[![npm version](https://img.shields.io/npm/v/debounce-throttle-lite.svg)](https://www.npmjs.com/package/debounce-throttle-lite)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-0ea5e9)](https://ytahirkose.github.io/debounce-throttle-lite/)
[![Bundle Size](https://img.shields.io/bundlephobia/minzip/debounce-throttle-lite)](https://bundlephobia.com/package/debounce-throttle-lite)
[![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/LICENSE)

Tiny, zero-dependency TypeScript `debounce`, `asyncDebounce`, and `throttle` utilities (~1 KB gzipped) with race-condition `AbortController` cancellation, `maxWait`, `leading`/`trailing`, `.cancel()`, `.flush()`, and `AbortSignal` support.

**[Live Demo →](https://ytahirkose.github.io/debounce-throttle-lite/)** · **[Full Guide →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md)** · **[Changelog →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/CHANGELOG.md)**

## Install

```bash
npm install debounce-throttle-lite
```

## Quick Start

```ts
import { debounce, asyncDebounce, throttle } from 'debounce-throttle-lite';

const controller = new AbortController();

// Race-safe async search: automatically aborts stale queued OR in-flight requests!
const searchUsers = asyncDebounce(
  async (signal: AbortSignal, query: string) => {
    const res = await fetch(`/api/users?q=${encodeURIComponent(query)}`, { signal });
    return res.json();
  },
  250,
  { maxWait: 1000, signal: controller.signal }
);

// Sync debounce & throttle
const saveDraft = debounce((text: string) => localStorage.setItem('draft', text), 300, {
  signal: controller.signal
});
const onScroll = throttle(() => console.log(window.scrollY), 100, { signal: controller.signal });

saveDraft('hello');
console.log(saveDraft.pending);       // true (sync property)
console.log(searchUsers.pending());   // boolean (async method: queued or in-flight)
controller.abort();                   // aborts all pending & in-flight work
```

## API Reference

| Export / Member | Signature / Type | Description |
|-----------------|------------------|-------------|
| `asyncDebounce(fn, wait, opts?)` | `fn(signal, ...args) => Promise<R>` | Race-safe async debounce aborting stale queued & in-flight `AbortController`s |
| `debounce(fn, wait, opts?)` | `opts?: { leading?, trailing?, maxWait?, signal? }` | Delays execution until `wait` ms after last call |
| `throttle(fn, wait, opts?)` | `opts?: { leading?, trailing?, signal? }` | Limits execution to at most once per `wait` ms |
| `.pending` / `.pending()` | `boolean` / `() => boolean` | Sync property on `debounce`/`throttle`; method on `asyncDebounce` |
| `.flush()` / `.cancel()` | Control methods | Immediately executes pending work or cancels timers & active signals |

## Documentation & Links

- **[Full Guide, Async Race Lab & Framework Examples →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md)**
- **[Interactive 3-Lane Timeline & Race Lab Demo →](https://ytahirkose.github.io/debounce-throttle-lite/)**
- **[Report Issues →](https://github.com/ytahirkose/debounce-throttle-lite/issues)**

## License

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
