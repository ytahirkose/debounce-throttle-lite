import type { AsyncDebouncedFunction, AsyncDebounceOptions } from './types';
import {
  type Deferred,
  attachDispose,
  createAbortError,
  createDeferred,
  settleAbortedDeferred,
  toAbortError
} from './utils';

interface QueuedCall<TArgs extends unknown[], TResult> {
  args: TArgs;
  thisArg: unknown;
  deferred: Deferred<TResult>;
}

interface InFlightCall<TResult> {
  controller: AbortController;
  deferred: Deferred<TResult>;
}

/**
 * Creates a debounced async function that cancels queued timers AND aborts any
 * previously queued or currently in-flight `AbortController` whenever a newer
 * call supersedes it, preventing stale out-of-order responses.
 */
export function asyncDebounce<TArgs extends unknown[], TResult>(
  fn: (signal: AbortSignal, ...args: TArgs) => Promise<TResult>,
  wait: number,
  options: AsyncDebounceOptions = {}
): AsyncDebouncedFunction<TArgs, TResult> {
  const normalizedWait = Number.isFinite(wait) ? Math.max(0, wait) : 0;
  const {
    leading = false,
    trailing = true,
    maxWait,
    signal,
    onAbort = 'reject'
  } = options;

  const maxing = maxWait !== undefined;
  const effectiveMaxWait = maxing
    ? Math.max(Number.isFinite(maxWait) ? maxWait : 0, normalizedWait)
    : 0;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let lastCallTime: number | undefined;
  let lastInvokeTime = 0;
  let queued: QueuedCall<TArgs, TResult> | undefined;
  let inFlight: InFlightCall<TResult> | undefined;
  let lastResult: TResult | undefined;

  /**
   * `replacement` is the promise of the call that took this call's place (or a fallback
   * value); with `onAbort: 'ignore'` the aborted promise settles with it instead of hanging.
   */
  function settleAborted(
    deferred: Deferred<TResult>,
    error: Error,
    replacement?: TResult | PromiseLike<TResult>
  ): void {
    settleAbortedDeferred(deferred, error, onAbort, replacement);
  }

  function abortQueued(error: Error, replacement?: Promise<TResult>): void {
    if (!queued) return;
    const current = queued;
    queued = undefined;
    settleAborted(current.deferred, error, replacement);
  }

  function abortInFlight(error: Error, replacement?: Promise<TResult>): void {
    if (!inFlight) return;
    const current = inFlight;
    inFlight = undefined;
    if (!current.controller.signal.aborted) {
      current.controller.abort(error);
    }
    settleAborted(current.deferred, error, replacement);
  }

  function startCall(call: QueuedCall<TArgs, TResult>, time: number): Promise<TResult> {
    abortInFlight(createAbortError('Superseded by newer call'), call.deferred.promise);
    lastInvokeTime = time;

    const controller = new AbortController();
    const entry: InFlightCall<TResult> = {
      controller,
      deferred: call.deferred
    };
    inFlight = entry;

    let work: Promise<TResult>;
    try {
      work = Promise.resolve(fn.apply(call.thisArg, [controller.signal, ...call.args]));
    } catch (syncError) {
      work = Promise.reject(syncError);
    }

    work.then(
      (value) => {
        if (inFlight === entry) {
          inFlight = undefined;
        }
        if (entry.deferred.settled || controller.signal.aborted) {
          return;
        }
        lastResult = value;
        entry.deferred.resolve(value);
      },
      (err) => {
        if (inFlight === entry) {
          inFlight = undefined;
        }
        if (entry.deferred.settled) {
          return;
        }
        if (controller.signal.aborted) {
          settleAborted(
            entry.deferred,
            toAbortError(controller.signal.reason, 'Aborted')
          );
          return;
        }
        entry.deferred.reject(err);
      }
    );

    return entry.deferred.promise;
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

  function nextDelay(time: number): number {
    if (!maxing) {
      return normalizedWait;
    }
    const timeSinceLastInvoke = time - lastInvokeTime;
    return Math.max(0, Math.min(normalizedWait, effectiveMaxWait - timeSinceLastInvoke));
  }

  function clearTimer(): void {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
  }

  function timerExpired(): void {
    timeoutId = undefined;
    const time = Date.now();
    // A call is only ever queued when `trailing` is enabled.
    if (queued) {
      const nextCall = queued;
      queued = undefined;
      void startCall(nextCall, time);
    }
  }

  function cancel(reason?: unknown): void {
    clearTimer();
    lastInvokeTime = 0;
    lastCallTime = undefined;
    const abortError = toAbortError(reason, 'Cancelled');
    abortQueued(abortError);
    abortInFlight(abortError);
  }

  function flush(): Promise<TResult | undefined> {
    if (queued) {
      clearTimer();
      const nextCall = queued;
      queued = undefined;
      return startCall(nextCall, Date.now());
    }
    if (inFlight) {
      return inFlight.deferred.promise;
    }
    return Promise.resolve(lastResult);
  }

  function pending(): boolean {
    return queued !== undefined || inFlight !== undefined;
  }

  const onSignalAbort = (): void => {
    cancel(signal?.reason);
  };

  if (signal && !signal.aborted) {
    signal.addEventListener('abort', onSignalAbort, { once: true });
  }

  function dispose(): void {
    cancel();
    if (signal) {
      signal.removeEventListener('abort', onSignalAbort);
    }
  }

  function debounced(this: unknown, ...args: TArgs): Promise<TResult> {
    if (signal?.aborted) {
      cancel(signal.reason);
      const aborted = createDeferred<TResult>();
      settleAborted(aborted, toAbortError(signal.reason, 'Aborted'));
      return aborted.promise;
    }

    if (!leading && !trailing) {
      const disabled = createDeferred<TResult>();
      settleAborted(disabled, createAbortError('Both leading and trailing are disabled'));
      return disabled.promise;
    }

    const time = Date.now();
    const isInvoking = shouldInvoke(time);
    const hadActiveTimer = timeoutId !== undefined;
    const deferred = createDeferred<TResult>();
    const call: QueuedCall<TArgs, TResult> = { args, thisArg: this, deferred };

    clearTimer();
    lastCallTime = time;

    if (isInvoking) {
      if (!hadActiveTimer) {
        lastInvokeTime = time;
        timeoutId = setTimeout(timerExpired, normalizedWait);
        if (leading) {
          abortQueued(createAbortError('Superseded by newer call'), deferred.promise);
          return startCall(call, time);
        }
        abortQueued(createAbortError('Superseded by newer call'), deferred.promise);
        abortInFlight(createAbortError('Superseded by newer call'), deferred.promise);
        queued = call;
        return deferred.promise;
      }

      if (maxing) {
        abortQueued(createAbortError('Superseded by newer call'), deferred.promise);
        timeoutId = setTimeout(timerExpired, normalizedWait);
        return startCall(call, time);
      }
    }

    if (!trailing) {
      // Leading-only cooldown window: preserve active leading request, drop cooldown call
      timeoutId = setTimeout(timerExpired, normalizedWait);
      settleAborted(
        deferred,
        createAbortError('Ignored during leading cooldown'),
        inFlight ? inFlight.deferred.promise : lastResult
      );
      return deferred.promise;
    }

    abortQueued(createAbortError('Superseded by newer call'), deferred.promise);
    abortInFlight(createAbortError('Superseded by newer call'), deferred.promise);
    queued = call;
    timeoutId = setTimeout(timerExpired, nextDelay(time));
    return deferred.promise;
  }

  debounced.cancel = cancel;
  debounced.flush = flush;
  debounced.pending = pending;
  debounced.isPending = pending;
  debounced.dispose = dispose;

  return attachDispose(debounced);
}
