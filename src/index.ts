/**
 * debounce-throttle-lite
 *
 * Lightweight debounce and throttle utilities with TypeScript support
 *
 * @author Yasar Tahir Kose
 */

import { debounce } from './debounce';
import { throttle } from './throttle';

export { debounce, throttle };
export type {
  DebounceOptions,
  ThrottleOptions,
  DebouncedThrottledFunction,
  AnyFunction
} from './types';

export default {
  debounce,
  throttle
};
