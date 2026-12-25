import type {
  AsyncExecutionState,
  AsyncThrottledFunction,
  AsyncThrottleOptions
} from './types';
import {
  type Deferred,
  attachDispose,
  normalizeDelay,
  createAbortError,
  createAsyncStateStore,
  createDeferred,
  earlyTimerRest,
  normalizeRetry,
  markRejectionHandled,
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
  retryTimer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Creates a throttled async function that starts `fn` at most once per `wait` milliseconds,
 * providing an `AbortSignal` to `fn`. Superseded queued calls are always dropped; a still
 * running call is aborted when the next invocation starts unless `abortPrevious: false`.
 *
 * @param fn - Async function receiving `(signal, ...args)`
 * @param wait - Minimum interval in milliseconds between invocations
 * @param options - Configuration options (`leading`, `trailing`, `signal`, `onAbort`, `abortPrevious`, `onSuccess`, `onError`, `retry`)
 */
export function asyncThrottle<TArgs extends unknown[], TResult>(
  fn: (signal: AbortSignal, ...args: TArgs) => Promise<TResult>,
  wait: number,
  options: AsyncThrottleOptions<TArgs, TResult> = {}
): AsyncThrottledFunction<TArgs, TResult> {
  const normalizedWait = normalizeDelay(wait);
  const {
    leading = true,
    trailing = true,
    signal,
    onAbort = 'reject',
    abortPrevious = true,
    onSuccess,
    onError,
    retry
  } = options;

  const retryConfig = normalizeRetry(retry);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let lastInvokeTime: number | undefined;
  let queued: QueuedCall<TArgs, TResult> | undefined;
  // Running calls, oldest first. Holds at most one entry unless `abortPrevious: false`.
  const inFlight = new Set<InFlightCall<TResult>>();
  let lastResult: TResult | undefined;
  let callSeq = 0;
  let lastResultSeq = 0;
  let executionCount = 0;
  let errorCount = 0;
  let cancelGen = 0;
  let invokeGen = 0;
  let lastCancelError: Error | undefined;
  let latestDeferred: Deferred<TResult> | undefined;
  const stateStore = createAsyncStateStore();

  function pending(): boolean {
    return timeoutId !== undefined || queued !== undefined || inFlight.size > 0;
  }

  function syncState(patch?: Partial<AsyncExecutionState>): void {
    stateStore.update({
      pending: pending(),
      running: inFlight.size > 0,
      ...patch
    });
  }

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

  function clearRetryTimer(entry: InFlightCall<TResult>): void {
    if (entry.retryTimer !== undefined) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = undefined;
    }
  }

  function abortQueued(error: Error, replacement?: Promise<TResult>): void {
    if (!queued) return;
    const current = queued;
    queued = undefined;
    settleAborted(current.deferred, error, replacement);
  }

  function abortInFlight(
    error: Error,
    replacement?: Promise<TResult>,
    notify = true
  ): void {
    const running = Array.from(inFlight);
    inFlight.clear();
    for (const current of running) {
      clearRetryTimer(current);
      if (!current.controller.signal.aborted) {
        current.controller.abort(error);
      }
      settleAborted(current.deferred, error, replacement);
    }
    if (notify && running.length > 0) {
      syncState();
    }
  }

  function clearTimer(): void {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
  }

  function startCall(call: QueuedCall<TArgs, TResult>, time: number): Promise<TResult> {
    const gen = cancelGen;
    const callId = invokeGen;
    if (abortPrevious) {
      abortInFlight(createAbortError('Superseded by newer call'), call.deferred.promise, false);
    }
    // Abort listeners from the previous call may synchronously cancel or supersede this call.
    if (call.deferred.settled) {
      syncState();
      return call.deferred.promise;
    }
    if (cancelGen !== gen || signal?.aborted) {
      settleAborted(call.deferred, lastCancelError ?? toAbortError(signal?.reason, 'Cancelled'));
      syncState();
      return call.deferred.promise;
    }
    if (invokeGen !== callId) {
      settleAborted(
        call.deferred,
        createAbortError('Superseded by newer call'),
        latestDeferred?.promise
      );
      syncState();
      return call.deferred.promise;
    }

    lastInvokeTime = time;
    executionCount += 1;

    const controller = new AbortController();
    const entry: InFlightCall<TResult> = {
      controller,
      deferred: call.deferred,
      seq: ++callSeq,
      retryTimer: undefined
    };
    inFlight.add(entry);
    syncState({ executionCount, lastExecutionTime: time });

    const failCall = (err: unknown): void => {
      inFlight.delete(entry);
      clearRetryTimer(entry);
      if (entry.deferred.settled) {
        syncState();
        return;
      }
      if (controller.signal.aborted) {
        syncState();
        settleAborted(
          entry.deferred,
          toAbortError(controller.signal.reason, 'Aborted')
        );
        return;
      }
      errorCount += 1;
      syncState({ errorCount, lastError: err });
      // A throwing `onError` must not escape as an unhandled rejection / uncaught timer
      // exception; like a throwing `onSuccess`, its error becomes the promise rejection.
      // When `onError` handled the error (returned normally), the rejection is marked as
      // handled so fire-and-forget calls do not crash Node.js; awaiting callers still reject.
      let rejection: unknown = err;
      let handled = false;
      if (onError) {
        try {
          onError(err, ...call.args);
          handled = true;
        } catch (cbErr) {
          rejection = cbErr;
        }
      }
      if (handled) {
        markRejectionHandled(entry.deferred.promise);
      }
      entry.deferred.reject(rejection);
    };

    const runAttempt = (attempt: number): void => {
      if (entry.deferred.settled || controller.signal.aborted) {
        inFlight.delete(entry);
        clearRetryTimer(entry);
        syncState();
        return;
      }

      let work: Promise<TResult>;
      try {
        work = Promise.resolve(fn.apply(call.thisArg, [controller.signal, ...call.args]));
      } catch (syncError) {
        work = Promise.reject(syncError);
      }

      work.then(
        (value) => {
          inFlight.delete(entry);
          clearRetryTimer(entry);
          if (entry.deferred.settled || controller.signal.aborted) {
            syncState();
            return;
          }
          // With `abortPrevious: false` calls may finish out of order; keep the newest result.
          if (entry.seq > lastResultSeq) {
            lastResultSeq = entry.seq;
            lastResult = value;
          }
          syncState({ lastError: undefined });
          try {
            onSuccess?.(value, ...call.args);
          } catch (cbErr) {
            entry.deferred.reject(cbErr);
            return;
          }
          entry.deferred.resolve(value);
        },
        (err) => {
          if (entry.deferred.settled || controller.signal.aborted) {
            failCall(err);
            return;
          }
          if (retryConfig && attempt < retryConfig.retries) {
            const nextAttempt = attempt + 1;
            let allowed = true;
            let delayMs = 0;
            try {
              allowed = retryConfig.shouldRetry
                ? retryConfig.shouldRetry(err, nextAttempt)
                : true;
              if (allowed) {
                const rawDelay =
                  typeof retryConfig.delay === 'function'
                    ? retryConfig.delay(nextAttempt)
                    : (retryConfig.delay ?? 0);
                delayMs = normalizeDelay(rawDelay);
              }
            } catch (hookError) {
              failCall(hookError);
              return;
            }
            // The hooks may have cancelled this call: never arm a timer that nothing would clear.
            if (entry.deferred.settled) {
              return;
            }
            if (allowed) {
              if (delayMs === 0) {
                runAttempt(nextAttempt);
              } else {
                entry.retryTimer = setTimeout(() => {
                  entry.retryTimer = undefined;
                  runAttempt(nextAttempt);
                }, delayMs);
              }
              return;
            }
          }
          failCall(err);
        }
      );
    };

    runAttempt(0);
    return entry.deferred.promise;
  }

  function timerExpired(): void {
    timeoutId = undefined;
    // A call is only ever queued when `trailing` is enabled.
    if (queued) {
      const now = Date.now();
      const rest = earlyTimerRest(lastInvokeTime, normalizedWait, now);
      if (rest > 0) {
        timeoutId = setTimeout(timerExpired, rest);
        return;
      }
      const nextCall = queued;
      queued = undefined;
      void startCall(nextCall, now);
    } else {
      syncState();
    }
  }

  function cancel(reason?: unknown): void {
    cancelGen += 1;
    clearTimer();
    lastInvokeTime = undefined;
    const abortError = toAbortError(reason, 'Cancelled');
    lastCancelError = abortError;
    abortQueued(abortError);
    abortInFlight(abortError, undefined, false);
    syncState();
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

  const onSignalAbort = (): void => {
    cancel(signal?.reason);
  };

  if (signal && !signal.aborted) {
    signal.addEventListener('abort', onSignalAbort, { once: true });
  }

  function dispose(): void {
    cancel();
    lastResult = undefined;
    lastCancelError = undefined;
    latestDeferred = undefined;
    stateStore.clearListeners();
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
    invokeGen += 1;
    latestDeferred = deferred;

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
    syncState();

    return deferred.promise;
  }

  throttled.cancel = cancel;
  throttled.flush = flush;
  throttled.pending = pending;
  throttled.isPending = pending;
  throttled.getState = stateStore.getState;
  throttled.subscribe = stateStore.subscribe;
  throttled.dispose = dispose;

  return attachDispose(throttled);
}
