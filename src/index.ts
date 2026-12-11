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

export {
  debounce,
  throttle,
  asyncDebounce,
  asyncThrottle,
  rafThrottle,
  keyedDebounce
};
export type {
  DebounceOptions,
  ThrottleOptions,
  DebouncedThrottledFunction,
  AsyncDebounceOptions,
  AsyncDebouncedFunction,
  AsyncThrottleOptions,
  AsyncThrottledFunction,
  RafThrottleOptions,
  RafThrottledFunction,
  KeyedDebounceOptions,
  KeyedDebouncedFunction,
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
  keyedDebounce
};
