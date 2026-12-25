/**
 * debounce-throttle-lite: debounce, throttle, batching and rate limiting for sync and async functions.
 *
 * @author Yaşar Tahir Köse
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
