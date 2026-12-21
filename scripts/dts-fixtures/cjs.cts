import {
  debounce,
  asyncDebounce,
  batchDebounce,
  asyncBatchDebounce,
  rateLimit
} from 'debounce-throttle-lite';
import {
  useDebouncedValue,
  useThrottledCallback,
  useAsyncDebounce
} from 'debounce-throttle-lite/react';

const d = debounce((x: number) => x * 2, 10);
const ad = asyncDebounce(async (_signal: AbortSignal, q: string) => q, 10, { retry: 1 });
const p: Promise<string> = ad('x');
const b = batchDebounce((items: string[]) => items.length, 10);
const ab = asyncBatchDebounce(async (_s: AbortSignal, items: string[]) => items.length, 10);
const rv: string = useDebouncedValue('ok', 10);
const rad = useAsyncDebounce(async (_s: AbortSignal, q: string) => q, 10);
const rl = rateLimit((x: number) => x, { limit: 1, window: 10 });
const tc = useThrottledCallback((x: number) => x, 10);
void [d.isPending(), p, ad.getState(), b.size(), ab.size(), rv, rad.state, rl.msUntilNextSlot(), tc.isPending()];
