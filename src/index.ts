/**
 * debounce-throttle-lite
 *
 * Lightweight, zero-dependency debounce, throttle, rate-limit and batching utilities
 * (sync + async with AbortSignal) with TypeScript support
 *
 * @author Yasar Tahir Kose
 */

import { debounce } from './debounce';
import { throttle } from './throttle';
import { asyncDebounce } from './asyncDebounce';
import { asyncThrottle } from './asyncThrottle';
import { rafThrottle } from './rafThrottle';
import { keyedDebounce } from './keyedDebounce';
import { batchDebounce, asyncBatchDebounce } from './batchDebounce';
import { rateLimit } from './rateLimit';

export {
  debounce,
  throttle,
  asyncDebounce,
  asyncThrottle,
  rafThrottle,
  keyedDebounce,
  batchDebounce,
  asyncBatchDebounce,
  rateLimit
};
export type {
  DebounceOptions,
  ThrottleOptions,
  DebouncedThrottledFunction,
  RetryOptions,
  AsyncExecutionState,
  AsyncDebounceOptions,
  AsyncDebouncedFunction,
  AsyncThrottleOptions,
  AsyncThrottledFunction,
  RafThrottleOptions,
  RafThrottledFunction,
  KeyedDebounceOptions,
  KeyedDebouncedFunction,
  BatchDebounceOptions,
  BatchDebouncedFunction,
  AsyncBatchDebounceOptions,
  AsyncBatchDebouncedFunction,
  RateLimitOptions,
  RateLimitedFunction,
  AnyFunction,
  DisposeSymbol,
  SymbolDisposable
} from './types';

export default {
  debounce,
  throttle,
  asyncDebounce,
  asyncThrottle,
  rafThrottle,
  keyedDebounce,
  batchDebounce,
  asyncBatchDebounce,
  rateLimit
};
