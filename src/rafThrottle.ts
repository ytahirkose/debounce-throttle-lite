import type { AnyFunction, RafThrottledFunction, RafThrottleOptions } from './types';
import { attachDispose } from './utils';

/**
 * Creates a throttled function synchronized to `requestAnimationFrame`
 * (falling back to `setTimeout(..., 16)` in non-browser / SSR environments).
 *
 * @param func - The function to throttle per animation frame
 * @param options - Optional configuration (`signal`)
 * @returns The throttled function, plus `.cancel()`, `.flush()`, `.pending`, `.isPending()`, `.dispose()`
 *
 * @example
 * ```typescript
 * const onPointerMove = rafThrottle((e: PointerEvent) => moveCursor(e.clientX, e.clientY));
 * window.addEventListener('pointermove', onPointerMove);
 * ```
 */
export function rafThrottle<T extends AnyFunction>(
  func: T,
  options: RafThrottleOptions = {}
): RafThrottledFunction<T> {
  const { signal } = options;

  let cancelScheduled: (() => void) | undefined;
  let lastArgs: Parameters<T> | undefined;
  let lastThis: unknown;
  let result: ReturnType<T> | undefined;

  function invoke(): ReturnType<T> | undefined {
    if (lastArgs === undefined) {
      return result;
    }
    const args = lastArgs;
    const thisArg = lastThis;
    lastArgs = undefined;
    lastThis = undefined;
    result = func.apply(thisArg, args);
    return result;
  }

  function schedule(): void {
    // A `requestAnimationFrame` that runs its callback synchronously (a common test mock,
    // `cb => { cb(0); return 0; }`) has already invoked by the time it returns: then nothing is
    // scheduled, otherwise the stale canceller would keep `pending` true and block every later call.
    let ran = false;
    const callback = (): void => {
      ran = true;
      cancelScheduled = undefined;
      invoke();
    };

    if (
      typeof globalThis.requestAnimationFrame === 'function' &&
      typeof globalThis.cancelAnimationFrame === 'function'
    ) {
      const rafId = globalThis.requestAnimationFrame(callback);
      if (ran) return;
      cancelScheduled = () => {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(rafId);
        }
      };
    } else {
      const timerId = setTimeout(callback, 16);
      cancelScheduled = () => {
        clearTimeout(timerId);
      };
    }
  }

  function cancel(): void {
    if (cancelScheduled !== undefined) {
      cancelScheduled();
      cancelScheduled = undefined;
    }
    lastArgs = undefined;
    lastThis = undefined;
  }

  function flush(): ReturnType<T> | undefined {
    if (cancelScheduled === undefined) {
      return result;
    }
    cancelScheduled();
    cancelScheduled = undefined;
    return invoke();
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

  function throttled(this: unknown, ...args: Parameters<T>): ReturnType<T> | undefined {
    if (signal?.aborted) {
      cancel();
      return result;
    }

    lastArgs = args;
    lastThis = this;

    if (cancelScheduled === undefined) {
      schedule();
    }

    return result;
  }

  throttled.cancel = cancel;
  throttled.flush = flush;
  throttled.dispose = dispose;
  const isPending = (): boolean => cancelScheduled !== undefined;
  throttled.isPending = isPending;
  Object.defineProperty(throttled, 'pending', {
    get: isPending
  });

  return attachDispose(throttled as RafThrottledFunction<T>);
}
