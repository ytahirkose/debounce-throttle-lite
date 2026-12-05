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

export { debounce, throttle, asyncDebounce };
export type {
  DebounceOptions,
  ThrottleOptions,
  DebouncedThrottledFunction,
  AsyncDebounceOptions,
  AsyncDebouncedFunction,
  AnyFunction
} from './types';

export default {
  debounce,
  throttle,
  asyncDebounce
};
