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
  seq: number;
}

/**
 * Creates a throttled async function that starts `fn` at most once per `wait` milliseconds,
 * providing an `AbortSignal` to `fn`. Superseded queued calls are always dropped; a still
 * running call is aborted when the next invocation starts unless `abortPrevious: false`.
 *
 * @param fn - Async function receiving `(signal, ...args)`
 * @param wait - Minimum interval in milliseconds between invocations
 * @param options - Configuration options (`leading`, `trailing`, `signal`, `onAbort`, `abortPrevious`)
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
    onAbort = 'reject',
    abortPrevious = true
  } = options;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let lastInvokeTime: number | undefined;
  let queued: QueuedCall<TArgs, TResult> | undefined;
  // Running calls, oldest first. Holds at most one entry unless `abortPrevious: false`.
  const inFlight = new Set<InFlightCall<TResult>>();
  let lastResult: TResult | undefined;
  let callSeq = 0;
  let lastResultSeq = 0;

  function latestInFlight(): InFlightCall<TResult> | undefined {
    let latest: InFlightCall<TResult> | undefined;
    for (const entry of inFlight) latest = entry;
    return latest;
  }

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
    const running = Array.from(inFlight);
    inFlight.clear();
    for (const current of running) {
      if (!current.controller.signal.aborted) {
        current.controller.abort(error);
      }
      settleAborted(current.deferred, error, replacement);
    }
  }

  function clearTimer(): void {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
  }

  function startCall(call: QueuedCall<TArgs, TResult>, time: number): Promise<TResult> {
    if (abortPrevious) {
      abortInFlight(createAbortError('Superseded by newer call'), call.deferred.promise);
    }
    lastInvokeTime = time;

    const controller = new AbortController();
    const entry: InFlightCall<TResult> = {
      controller,
      deferred: call.deferred,
      seq: ++callSeq
    };
    inFlight.add(entry);

    let work: Promise<TResult>;
    try {
      work = Promise.resolve(fn.apply(call.thisArg, [controller.signal, ...call.args]));
    } catch (syncError) {
      work = Promise.reject(syncError);
    }

    work.then(
      (value) => {
        inFlight.delete(entry);
        if (entry.deferred.settled || controller.signal.aborted) {
          return;
        }
        // With `abortPrevious: false` calls may finish out of order; keep the newest result.
        if (entry.seq > lastResultSeq) {
          lastResultSeq = entry.seq;
          lastResult = value;
        }
        entry.deferred.resolve(value);
      },
      (err) => {
        inFlight.delete(entry);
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
    // A call is only ever queued when `trailing` is enabled.
    if (queued) {
      const nextCall = queued;
      queued = undefined;
      void startCall(nextCall, Date.now());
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
      return startCall(nextCall, Date.now());
    }
    const latest = latestInFlight();
    if (latest) {
      return latest.deferred.promise;
    }
    return Promise.resolve(lastResult);
  }

  function pending(): boolean {
    return timeoutId !== undefined || queued !== undefined || inFlight.size > 0;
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
      abortQueued(createAbortError('Superseded by newer call'), deferred.promise);
      return startCall(call, now);
    }

    if (!trailing) {
      const latest = latestInFlight();
      settleAborted(
        deferred,
        createAbortError('Ignored during leading cooldown'),
        latest ? latest.deferred.promise : lastResult
      );
      return deferred.promise;
    }

    abortQueued(createAbortError('Superseded by newer call'), deferred.promise);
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
  throttled.isPending = pending;
  throttled.dispose = dispose;

  return attachDispose(throttled);
}
