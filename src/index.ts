/**
 * debounce-throttle-lite
 *
 * Lightweight debounce and throttle utilities with TypeScript support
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

export {
  debounce,
  throttle,
  asyncDebounce,
  asyncThrottle,
  rafThrottle,
  keyedDebounce,
  batchDebounce,
  asyncBatchDebounce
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
  asyncBatchDebounce
};
