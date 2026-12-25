import { asyncDebounce, debounce, rateLimit } from 'debounce-throttle-lite';

const d = debounce((x: number) => x, 10);
d[Symbol.dispose]?.();
{
  using save = debounce((x: number) => x, 10);
  using search = asyncDebounce(async (_signal: AbortSignal, q: string) => q, 10);
  using limited = rateLimit((x: number) => x, { limit: 1, window: 10 });
  void [save, search, limited];
}
