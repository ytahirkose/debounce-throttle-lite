import { debounce, asyncThrottle, keyedDebounce, type DebouncedThrottledFunction } from 'debounce-throttle-lite';

const d: DebouncedThrottledFunction<(x: number) => number> = debounce((x: number) => x * 2, 10);
const pending: boolean = d.pending;
const isPending: boolean = d.isPending();
const t = asyncThrottle(async (_signal: AbortSignal, q: string) => q, 10, { abortPrevious: false });
const k = keyedDebounce((id: string) => id, 10, { getKey: (id) => id, maxKeys: 5 });
void [pending, isPending, t, k];
