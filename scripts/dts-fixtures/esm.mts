import {
  debounce,
  asyncDebounce,
  asyncThrottle,
  keyedDebounce,
  batchDebounce,
  asyncBatchDebounce,
  rateLimit,
  type RateLimitedFunction,
  type DebouncedThrottledFunction,
  type AsyncExecutionState
} from 'debounce-throttle-lite';
import {
  useDebouncedValue,
  useThrottledValue,
  useDebouncedCallback,
  useThrottledCallback,
  useAsyncDebounce
} from 'debounce-throttle-lite/react';

const d: DebouncedThrottledFunction<(x: number) => number> = debounce((x: number) => x * 2, 10);
const pending: boolean = d.pending;
const isPending: boolean = d.isPending();
const t = asyncThrottle(async (_signal: AbortSignal, q: string) => q, 10, {
  abortPrevious: false,
  retry: { retries: 2, delay: (a) => a * 10, shouldRetry: () => true },
  onSuccess: () => {},
  onError: () => {}
});
const st: AsyncExecutionState = t.getState();
const unsub: () => void = t.subscribe(() => {});
const k = keyedDebounce((id: string) => id, 10, { getKey: (id) => id, maxKeys: 5 });
const b = batchDebounce((items: string[]) => items.join(''), 10, { maxSize: 4, maxWait: 50 });
const ab = asyncBatchDebounce(async (_signal: AbortSignal, items: number[]) => items.length, 10, {
  maxSize: 5,
  onAbort: 'ignore'
});
const v1: string = useDebouncedValue('a', 10, { equalityFn: (a, b) => a === b });
const v2: number = useThrottledValue(1, 10);
const cb = useDebouncedCallback((x: string) => x.length, 10);
const ad = useAsyncDebounce(async (_signal: AbortSignal, q: string) => q, 10);
const adState: AsyncExecutionState = ad.state;
const rl: RateLimitedFunction<(x: number) => number> = rateLimit((x: number) => x, {
  limit: 3,
  window: 1000,
  windowType: 'fixed',
  onReject: (x) => void x.toFixed()
});
const left: number = rl.remaining();
const tcb = useThrottledCallback((x: number) => x, 10);
// `fn` alone decides the arguments, also when `signal` is not annotated and a callback takes fewer.
declare const setItems: (items: string[]) => void;
const cb1 = asyncDebounce(async (signal, q: string) => [q, String(signal.aborted)], 10, { onSuccess: setItems });
const cb2 = asyncThrottle(async (signal, q: string) => [q, String(signal.aborted)], 10, { onSuccess: setItems });
const cb3 = useAsyncDebounce(async (signal, q: string) => [q, String(signal.aborted)], 10, {
  onSuccess: setItems,
  onError: (_error, q) => void q.length
});
void [cb1('a'), cb2('a'), cb3('a')];
void [pending, isPending, st, unsub, k, b, ab, v1, v2, cb, adState, left, tcb];
