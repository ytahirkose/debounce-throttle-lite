# debounce-throttle-lite

[![npm version](https://img.shields.io/npm/v/debounce-throttle-lite.svg)](https://www.npmjs.com/package/debounce-throttle-lite)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-0ea5e9)](https://ytahirkose.github.io/debounce-throttle-lite/)
[![Bundle Size](https://img.shields.io/bundlephobia/minzip/debounce-throttle-lite)](https://bundlephobia.com/package/debounce-throttle-lite)
[![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/LICENSE)

Tiny, zero-dependency TypeScript `debounce` and `throttle` utilities (~1 KB gzipped) with `maxWait`, `leading`/`trailing`, `.cancel()`, `.flush()`, `.pending`, and `AbortSignal` support.

**[Live Demo →](https://ytahirkose.github.io/debounce-throttle-lite/)** · **[Full Guide →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md)** · **[Changelog →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/CHANGELOG.md)**

## Install

```bash
npm install debounce-throttle-lite
```

## Quick Start

```ts
import { debounce, throttle } from 'debounce-throttle-lite';

const controller = new AbortController();

// Wait 300ms after typing stops (or run at least every 1000ms via maxWait)
const search = debounce((query: string) => console.log('Search:', query), 300, {
  maxWait: 1000,
  signal: controller.signal
});

// Run at most once every 100ms during rapid events
const onScroll = throttle(() => console.log('Scrolled:', window.scrollY), 100, {
  leading: true,
  trailing: true,
  signal: controller.signal
});

search('hello');
console.log(search.pending); // true
search.flush();              // executes immediately
search.cancel();             // cancels any pending invocation
controller.abort();          // aborts & ignores subsequent calls
```

## API Reference

| Export / Member | Signature / Type | Description |
|-----------------|------------------|-------------|
| `debounce(fn, wait, opts?)` | `opts?: { leading?, trailing?, maxWait?, signal? }` | Delays execution until `wait` ms after last call |
| `throttle(fn, wait, opts?)` | `opts?: { leading?, trailing?, signal? }` | Limits execution to at most once per `wait` ms |
| `.pending` | `readonly boolean` | `true` while a delayed timer is active |
| `.flush()` | `() => ReturnType<T> \| undefined` | Immediately executes pending invocation and clears timer |
| `.cancel()` | `() => void` | Cancels any pending invocation and clears timer state |

## Documentation & Links

- **[Full Guide & Framework Examples (React, Vue, Angular, Vanilla) →](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md)**
- **[Interactive 3-Lane Timeline Demo →](https://ytahirkose.github.io/debounce-throttle-lite/)**
- **[Report Issues →](https://github.com/ytahirkose/debounce-throttle-lite/issues)**

## License

MIT © [Yasar Tahir Kose](https://github.com/ytahirkose)
