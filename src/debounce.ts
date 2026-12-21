import { AnyFunction, DebounceOptions, DebouncedThrottledFunction } from './types';
import { attachDispose, normalizeDelay } from './utils';

/**
 * Creates a debounced function that delays invoking func until after wait milliseconds
 * have elapsed since the last time the debounced function was invoked.
 *
 * @param func - The function to debounce
 * @param wait - The number of milliseconds to delay
 * @param options - Configuration options
 * @returns The debounced function
 *
 * @example
 * ```typescript
 * const debouncedSearch = debounce(searchFunction, 300);
 * debouncedSearch('query'); // Will only execute after 300ms of inactivity
 * ```
 */
export function debounce<T extends AnyFunction>(
  func: T,
  wait: number,
  options: DebounceOptions = {}
): DebouncedThrottledFunction<T> {
  const normalizedWait = normalizeDelay(wait);
  const {
    leading = false,
    trailing = true,
    maxWait,
    signal
  } = options;

  const maxing = maxWait !== undefined && maxWait !== Infinity;
  const effectiveMaxWait = maxing
    ? Math.max(normalizeDelay(maxWait), normalizedWait)
    : 0;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let lastCallTime: number | undefined;
  let lastInvokeTime = 0;
  let lastArgs: Parameters<T> | undefined;
  let lastThis: any;
  let result: ReturnType<T> | undefined;

  function invokeFunc(time: number): ReturnType<T> | undefined {
    const args = lastArgs!;
    const thisArg = lastThis;

    lastArgs = undefined;
    lastThis = undefined;
    lastInvokeTime = time;
    result = func.apply(thisArg, args);
    return result;
  }

  function leadingEdge(time: number): ReturnType<T> | undefined {
    lastInvokeTime = time;
    timeoutId = setTimeout(timerExpired, normalizedWait);
    return leading ? invokeFunc(time) : result;
  }

  function remainingWait(time: number): number {
    const timeSinceLastCall = time - (lastCallTime ?? 0);
    const timeSinceLastInvoke = time - lastInvokeTime;
    const timeWaiting = normalizedWait - timeSinceLastCall;

    return Math.max(
      0,
      maxing ? Math.min(timeWaiting, effectiveMaxWait - timeSinceLastInvoke) : timeWaiting
    );
  }

  function shouldInvoke(time: number): boolean {
    if (lastCallTime === undefined) {
      return true;
    }
    const timeSinceLastCall = time - lastCallTime;
    const timeSinceLastInvoke = time - lastInvokeTime;

    return (
      timeSinceLastCall >= normalizedWait ||
      timeSinceLastCall < 0 ||
      (maxing && timeSinceLastInvoke >= effectiveMaxWait)
    );
  }

  function timerExpired(): ReturnType<T> | undefined {
    const time = Date.now();
    if (shouldInvoke(time)) {
      return trailingEdge(time);
    }
    timeoutId = setTimeout(timerExpired, remainingWait(time));
    return undefined;
  }

  function trailingEdge(time: number): ReturnType<T> | undefined {
    timeoutId = undefined;

    if (trailing && lastArgs !== undefined) {
      return invokeFunc(time);
    }
    lastArgs = undefined;
    lastThis = undefined;
    return result;
  }

  function cancel(): void {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    lastInvokeTime = 0;
    lastCallTime = undefined;
    lastArgs = undefined;
    lastThis = undefined;
    timeoutId = undefined;
  }

  function flush(): ReturnType<T> | undefined {
    if (timeoutId === undefined) {
      return result;
    }
    clearTimeout(timeoutId);
    timeoutId = undefined;
    return trailingEdge(Date.now());
  }

  const onSignalAbort = (): void => {
    cancel();
  };

  if (signal && !signal.aborted) {
    signal.addEventListener('abort', onSignalAbort, { once: true });
  }

  function dispose(): void {
    cancel();
    result = undefined;
    if (signal) {
      signal.removeEventListener('abort', onSignalAbort);
    }
  }

  function debounced(this: any, ...args: Parameters<T>): ReturnType<T> | undefined {
    if (signal?.aborted) {
      cancel();
      return result;
    }

    if (!leading && !trailing) {
      return result;
    }

    const time = Date.now();
    const isInvoking = shouldInvoke(time);
    const willInvokeNow = isInvoking && (timeoutId === undefined ? leading : maxing);

    // Avoid retaining args/this during a leading-only cooldown when they will never run.
    if (trailing || willInvokeNow) {
      lastArgs = args;
      lastThis = this;
    }
    lastCallTime = time;

    if (isInvoking) {
      if (timeoutId === undefined) {
        return leadingEdge(lastCallTime);
      }
      if (maxing) {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(timerExpired, normalizedWait);
        return invokeFunc(lastCallTime);
      }
    }
    if (timeoutId === undefined) {
      timeoutId = setTimeout(timerExpired, normalizedWait);
    }
    return result;
  }

  debounced.cancel = cancel;
  debounced.flush = flush;
  debounced.dispose = dispose;
  const isPending = (): boolean => timeoutId !== undefined;
  debounced.isPending = isPending;
  Object.defineProperty(debounced, 'pending', {
    get: isPending
  });

  return attachDispose(debounced as DebouncedThrottledFunction<T>);
}
