import type { AsyncDebouncedFunction, AsyncDebounceOptions } from './types';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
  settled: boolean;
}

interface QueuedCall<TArgs extends unknown[], TResult> {
  args: TArgs;
  thisArg: unknown;
  deferred: Deferred<TResult>;
}

interface InFlightCall<TResult> {
  controller: AbortController;
  deferred: Deferred<TResult>;
}

function createAbortError(message = 'Aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function toAbortError(reason: unknown, fallbackMessage: string): Error {
  if (reason instanceof Error) {
    return reason;
  }
  if (typeof reason === 'string' && reason.length > 0) {
    return createAbortError(reason);
  }
  return createAbortError(fallbackMessage);
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn!: (value: T) => void;
  let rejectFn!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });

  const deferred: Deferred<T> = {
    promise,
    settled: false,
    resolve(value: T) {
      if (!deferred.settled) {
        deferred.settled = true;
        resolveFn(value);
      }
    },
    reject(error: unknown) {
      if (!deferred.settled) {
        deferred.settled = true;
        rejectFn(error);
      }
    }
  };

  return deferred;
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

  function settleAborted(deferred: Deferred<TResult>, error: Error): void {
    if (deferred.settled) return;
    if (onAbort === 'ignore') {
      deferred.settled = true;
      return;
    }
    // Pre-attach a noop catch branch so unawaited intermediate keystroke calls do not
    // cause UnhandledPromiseRejection crashes, while awaited/.catch() callers still reject.
    deferred.promise.catch(() => {});
    deferred.reject(error);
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
    if (queued && trailing) {
      const nextCall = queued;
      queued = undefined;
      void startCall(nextCall, time);
      return;
    }
    if (queued) {
      abortQueued(createAbortError('Superseded before execution'));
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

  if (signal && !signal.aborted) {
    signal.addEventListener('abort', () => cancel(signal.reason), { once: true });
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
          abortQueued(createAbortError('Superseded by newer call'));
          return startCall(call, time);
        }
        abortQueued(createAbortError('Superseded by newer call'));
        abortInFlight(createAbortError('Superseded by newer call'));
        queued = call;
        return deferred.promise;
      }

      if (maxing) {
        abortQueued(createAbortError('Superseded by newer call'));
        timeoutId = setTimeout(timerExpired, normalizedWait);
        return startCall(call, time);
      }
    }

    if (!trailing) {
      // Leading-only cooldown window: preserve active leading request, drop cooldown call
      timeoutId = setTimeout(timerExpired, normalizedWait);
      settleAborted(deferred, createAbortError('Ignored during leading cooldown'));
      return deferred.promise;
    }

    abortQueued(createAbortError('Superseded by newer call'));
    abortInFlight(createAbortError('Superseded by newer call'));
    queued = call;
    timeoutId = setTimeout(timerExpired, nextDelay(time));
    return deferred.promise;
  }

  debounced.cancel = cancel;
  debounced.flush = flush;
  debounced.pending = pending;

  return debounced;
}
