import { AnyFunction, ThrottleOptions, DebouncedThrottledFunction } from './types';
import { attachDispose, earlyTimerRest, normalizeDelay } from './utils';

/**
 * Creates a throttled function that only invokes func at most once per every wait milliseconds.
 *
 * @param func - The function to throttle
 * @param wait - The number of milliseconds to throttle invocations to
 * @param options - Configuration options
 * @returns The throttled function
 *
 * @example
 * ```typescript
 * const throttledScroll = throttle(handleScroll, 100);
 * window.addEventListener('scroll', throttledScroll);
 * ```
 */
export function throttle<T extends AnyFunction>(
  func: T,
  wait: number,
  options: ThrottleOptions = {}
): DebouncedThrottledFunction<T> {
  const normalizedWait = normalizeDelay(wait);
  const {
    leading = true,
    trailing = true,
    signal
  } = options;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let lastInvokeTime: number | undefined;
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

  function timerExpired(): void {
    timeoutId = undefined;
    if (trailing && lastArgs !== undefined) {
      const now = Date.now();
      const rest = earlyTimerRest(lastInvokeTime, normalizedWait, now);
      if (rest > 0) {
        timeoutId = setTimeout(timerExpired, rest);
        return;
      }
      invokeFunc(now);
    } else {
      lastArgs = undefined;
      lastThis = undefined;
    }
  }

  function cancel(): void {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    lastInvokeTime = undefined;
    lastArgs = undefined;
    lastThis = undefined;
  }

  function flush(): ReturnType<T> | undefined {
    if (timeoutId === undefined) {
      return result;
    }
    clearTimeout(timeoutId);
    timeoutId = undefined;
    if (trailing && lastArgs !== undefined) {
      return invokeFunc(Date.now());
    }
    lastArgs = undefined;
    lastThis = undefined;
    return result;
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

  function throttled(this: any, ...args: Parameters<T>): ReturnType<T> | undefined {
    if (signal?.aborted) {
      cancel();
      return result;
    }

    if (!leading && !trailing) {
      return result;
    }

    const now = Date.now();
    if (lastInvokeTime === undefined && !leading) {
      lastInvokeTime = now;
    }

    const elapsed = lastInvokeTime === undefined ? normalizedWait : now - lastInvokeTime;
    const remaining = normalizedWait - elapsed;

    if (leading && (remaining <= 0 || remaining > normalizedWait)) {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
      lastArgs = args;
      lastThis = this;
      return invokeFunc(now);
    }

    if (trailing) {
      lastArgs = args;
      lastThis = this;
      if (timeoutId === undefined) {
        const delay = remaining <= 0 || remaining > normalizedWait ? normalizedWait : remaining;
        timeoutId = setTimeout(timerExpired, delay);
      }
    }

    return result;
  }

  throttled.cancel = cancel;
  throttled.flush = flush;
  throttled.dispose = dispose;
  const isPending = (): boolean => timeoutId !== undefined;
  throttled.isPending = isPending;
  Object.defineProperty(throttled, 'pending', {
    get: isPending
  });

  return attachDispose(throttled as DebouncedThrottledFunction<T>);
}
