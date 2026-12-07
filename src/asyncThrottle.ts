import type { AsyncThrottledFunction, AsyncThrottleOptions } from './types';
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
 * Creates a throttled async function that executes at most once per `wait` milliseconds,
 * providing an `AbortSignal` to `fn` and aborting stale in-flight or superseded queued calls.
 *
 * @param fn - Async function receiving `(signal, ...args)`
 * @param wait - Minimum interval in milliseconds between invocations
 * @param options - Configuration options (`leading`, `trailing`, `signal`, `onAbort`)
 */
export function asyncThrottle<TArgs extends unknown[], TResult>(
  fn: (signal: AbortSignal, ...args: TArgs) => Promise<TResult>,
  wait: number,
  options: AsyncThrottleOptions = {}
): AsyncThrottledFunction<TArgs, TResult> {
  const normalizedWait = Number.isFinite(wait) ? Math.max(0, wait) : 0;
  const {
    leading = true,
    trailing = true,
    signal,
    onAbort = 'reject'
  } = options;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let lastInvokeTime: number | undefined;
  let queued: QueuedCall<TArgs, TResult> | undefined;
  let inFlight: InFlightCall<TResult> | undefined;
  let lastResult: TResult | undefined;

  function settleAborted(deferred: Deferred<TResult>, error: Error): void {
    settleAbortedDeferred(deferred, error, onAbort);
  }

  function abortQueued(error: Error): void {
    if (!queued) return;
    const current = queued;
    queued = undefined;
    settleAborted(current.deferred, error);
  }

  function abortInFlight(error: Error): void {
    if (!inFlight) return;
    const current = inFlight;
    inFlight = undefined;
    if (!current.controller.signal.aborted) {
      current.controller.abort(error);
    }
    settleAborted(current.deferred, error);
  }

  function clearTimer(): void {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
  }

  function startCall(call: QueuedCall<TArgs, TResult>, time: number): Promise<TResult> {
    abortInFlight(createAbortError('Superseded by newer call'));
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

  function timerExpired(): void {
    timeoutId = undefined;
    if (trailing && queued) {
      const nextCall = queued;
      queued = undefined;
      void startCall(nextCall, Date.now());
      return;
    }
    if (queued) {
      abortQueued(createAbortError('Superseded before execution'));
    }
  }

  function cancel(reason?: unknown): void {
    clearTimer();
    lastInvokeTime = undefined;
    const abortError = toAbortError(reason, 'Cancelled');
    abortQueued(abortError);
    abortInFlight(abortError);
  }

  function flush(): Promise<TResult | undefined> {
    if (queued) {
      clearTimer();
      const nextCall = queued;
      queued = undefined;
      if (trailing) {
        return startCall(nextCall, Date.now());
      }
      settleAborted(nextCall.deferred, createAbortError('Trailing disabled'));
      return Promise.resolve(lastResult);
    }
    if (inFlight) {
      return inFlight.deferred.promise;
    }
    return Promise.resolve(lastResult);
  }

  function pending(): boolean {
    return timeoutId !== undefined || queued !== undefined || inFlight !== undefined;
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

  function throttled(this: unknown, ...args: TArgs): Promise<TResult> {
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

    const now = Date.now();
    if (lastInvokeTime === undefined && !leading) {
      lastInvokeTime = now;
    }

    const elapsed = lastInvokeTime === undefined ? normalizedWait : now - lastInvokeTime;
    const remaining = normalizedWait - elapsed;
    const deferred = createDeferred<TResult>();
    const call: QueuedCall<TArgs, TResult> = { args, thisArg: this, deferred };

    if (leading && (remaining <= 0 || remaining > normalizedWait)) {
      clearTimer();
      abortQueued(createAbortError('Superseded by newer call'));
      return startCall(call, now);
    }

    if (!trailing) {
      settleAborted(deferred, createAbortError('Ignored during leading cooldown'));
      return deferred.promise;
    }

    abortQueued(createAbortError('Superseded by newer call'));
    queued = call;
    if (timeoutId === undefined) {
      const delay = remaining <= 0 || remaining > normalizedWait ? normalizedWait : remaining;
      timeoutId = setTimeout(timerExpired, delay);
    }

    return deferred.promise;
  }

  throttled.cancel = cancel;
  throttled.flush = flush;
  throttled.pending = pending;
  throttled.dispose = dispose;

  return attachDispose(throttled);
}
