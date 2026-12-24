# debounce-throttle-lite

Zero-dependency TypeScript utilities for debouncing, throttling, batching, per-key debouncing, `requestAnimationFrame` throttling, and quota-based rate limiting (~6.4 KB min+gzip UMD; tree-shakeable ESM, `debounce` alone ≈ 0.7 KB). Includes optional React 18/19 hooks at `debounce-throttle-lite/react`.

[![npm](https://img.shields.io/npm/v/debounce-throttle-lite.svg)](https://www.npmjs.com/package/debounce-throttle-lite)
[![CI](https://github.com/ytahirkose/debounce-throttle-lite/actions/workflows/ci.yml/badge.svg)](https://github.com/ytahirkose/debounce-throttle-lite/actions/workflows/ci.yml)
[![Demo](https://img.shields.io/badge/demo-live-0ea5e9)](https://ytahirkose.github.io/debounce-throttle-lite/)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/LICENSE)

[Demo](https://ytahirkose.github.io/debounce-throttle-lite/) · [Guide](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md) · [Changelog](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/CHANGELOG.md) · [llms.txt](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/llms.txt)

## Install

```bash
npm install debounce-throttle-lite
```

## Which function?

| Need | Use |
| --- | --- |
| Run once after calls pause (search, autosave) | `debounce` / `asyncDebounce` |
| Run at most once per interval, keeping latest (scroll, streaming UI) | `throttle` / `asyncThrottle` / `rafThrottle` |
| Enforce a hard quota and reject extra calls (API/token budgets) | `rateLimit` (sliding or fixed window, optional `cost`) |
| Collect every item and flush in groups (logs, token deltas) | `batchDebounce` / `asyncBatchDebounce` |
| Independent timer per key (per document or user) | `keyedDebounce` |
| React 18/19 hooks (`"use client"`) | `debounce-throttle-lite/react` |

## Quick Start

```ts
import { asyncDebounce, debounce, rateLimit } from 'debounce-throttle-lite';

const controller = new AbortController();

const saveDraft = debounce((text: string) => localStorage.setItem('draft', text), 300, {
  signal: controller.signal,
});

const search = asyncDebounce(
  async (signal: AbortSignal, q: string) => {
    const res = await fetch(`/api/users?q=${encodeURIComponent(q)}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },
  250,
  { maxWait: 1000, signal: controller.signal, retry: { retries: 2, delay: (a) => a * 150 } },
);

const callModel = rateLimit(runModel, {
  limit: 90_000,
  window: 60_000,
  cost: (prompt: string) => Math.ceil(prompt.length / 4),
});
callModel.msUntilNextSlot(2_000);
```

All utilities support `.cancel()`, `.flush()` (where applicable), `.dispose()`, and `[Symbol.dispose]`. `rateLimit` uses monotonic `performance.now()` with no timers; `limit <= 0` rejects all calls and `window <= 0` or `Infinity` disables limiting while keeping `remaining()` equal to `limit`.

## React Hooks (`debounce-throttle-lite/react`)

```tsx
import { useAsyncDebounce, useDebouncedValue } from 'debounce-throttle-lite/react';

const debouncedQuery = useDebouncedValue(query, 250);
const search = useAsyncDebounce(async (signal, q: string) => {
  const res = await fetch(`/api/users?q=${encodeURIComponent(q)}`, { signal });
  return res.json();
}, 250);
```

Also exports `useThrottledValue`, `useDebouncedCallback`, and `useThrottledCallback` (optional peer `react >= 18`).

## When to use

Use `p-throttle` or `@tanstack/pacer` if you need queued rate limiting, task priorities, or concurrency pools. Use `es-toolkit` if you already import it for general utilities. Pick `debounce-throttle-lite` for small, zero-dependency timing helpers with `AbortController` cancellation, retry, batching, and hard-quota `rateLimit`.

## Docs

- [Full Guide](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/docs/GUIDE.md) · [Changelog](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/CHANGELOG.md) · [SECURITY.md](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/SECURITY.md)
- [AGENTS.md](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/AGENTS.md) · [llms.txt](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/llms.txt) · [SKILL.md](https://github.com/ytahirkose/debounce-throttle-lite/blob/main/skills/debounce-throttle-lite/SKILL.md)

MIT © [Yaşar Tahir Köse](https://github.com/ytahirkose)
