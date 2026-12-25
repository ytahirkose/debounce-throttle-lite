import type {
  AsyncDebouncedFunction,
  AsyncDebounceOptions,
  AsyncExecutionState
} from './types';
import {
  type Deferred,
  attachDispose,
  normalizeDelay,
  createAbortError,
  createAsyncStateStore,
  createDeferred,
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
  retryTimer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Creates a debounced async function that cancels queued timers AND aborts any
 * previously queued or currently in-flight `AbortController` whenever a newer
 * call supersedes it, preventing stale out-of-order responses.
 *
 * `fn` receives an `AbortSignal` as its first argument; pass it to `fetch` / your LLM SDK so
 * superseded requests are really cancelled. Superseded calls' promises reject with an
 * `AbortError` (or settle like the replacing call with `onAbort: 'ignore'`).
 *
 * @param fn - Async function receiving `(signal, ...args)`
 * @param wait - Milliseconds of inactivity before `fn` starts (clamped to `0..2147483647`)
 * @param options - `leading`, `trailing`, `maxWait`, `signal`, `onAbort`, `onSuccess`, `onError`, `retry`
 * @returns A debounced function returning a promise, plus `.cancel()`, `.flush()`, `.pending()`,
 *   `.isPending()`, `.getState()`, `.subscribe()`, `.dispose()`
 *
 * @example
 * ```typescript
 * const search = asyncDebounce(
 *   (signal, q: string) => fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal }).then((r) => r.json()),
 *   300,
 *   { retry: { retries: 2, delay: (n) => 250 * 2 ** n } }
 * );
 * input.addEventListener('input', (e) => {
 *   search((e.target as HTMLInputElement).value).then(render).catch((err) => {
 *     if (err.name !== 'AbortError') throw err; // superseded by a newer keystroke
 *   });
 * });
 * ```
 */
export function asyncDebounce<TArgs extends unknown[], TResult>(
  fn: (signal: AbortSignal, ...args: TArgs) => Promise<TResult>,
  wait: number,
  options: AsyncDebounceOptions<TArgs, TResult> = {}
): AsyncDebouncedFunction<TArgs, TResult> {
  const normalizedWait = normalizeDelay(wait);
  const {
    leading = false,
    trailing = true,
    maxWait,
    signal,
    onAbort = 'reject',
    onSuccess,
    onError,
    retry
  } = options;

  const retryConfig = normalizeRetry(retry);
  const maxing = maxWait !== undefined && maxWait !== Infinity;
  const effectiveMaxWait = maxing
    ? Math.max(normalizeDelay(maxWait), normalizedWait)
    : 0;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let lastCallTime: number | undefined;
  let lastInvokeTime = 0;
  let queued: QueuedCall<TArgs, TResult> | undefined;
  let inFlight: InFlightCall<TResult> | undefined;
  let lastResult: TResult | undefined;
  let executionCount = 0;
  let errorCount = 0;
  let cancelGen = 0;
  let invokeGen = 0;
  let lastCancelError: Error | undefined;
  let latestDeferred: Deferred<TResult> | undefined;
  const stateStore = createAsyncStateStore();

  function pending(): boolean {
    return queued !== undefined || inFlight !== undefined;
  }

  function syncState(patch?: Partial<AsyncExecutionState>): void {
    stateStore.update({
      pending: pending(),
      running: inFlight !== undefined,
      ...patch
    });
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
    if (!inFlight) return;
    const current = inFlight;
    inFlight = undefined;
    clearRetryTimer(current);
    if (!current.controller.signal.aborted) {
      current.controller.abort(error);
    }
    settleAborted(current.deferred, error, replacement);
    if (notify) {
      syncState();
    }
  }

  function startCall(call: QueuedCall<TArgs, TResult>, time: number): Promise<TResult> {
    const gen = cancelGen;
    const callId = invokeGen;
    abortInFlight(createAbortError('Superseded by newer call'), call.deferred.promise, false);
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
      retryTimer: undefined
    };
    inFlight = entry;
    syncState({ executionCount, lastExecutionTime: time });

    const failCall = (err: unknown): void => {
      if (inFlight === entry) {
        inFlight = undefined;
      }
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
        if (inFlight === entry) {
          inFlight = undefined;
        }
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
          if (inFlight === entry) {
            inFlight = undefined;
          }
          clearRetryTimer(entry);
          if (entry.deferred.settled || controller.signal.aborted) {
            syncState();
            return;
          }
          lastResult = value;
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
    cancelGen += 1;
    clearTimer();
    lastInvokeTime = 0;
    lastCallTime = undefined;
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
    if (inFlight) {
      return inFlight.deferred.promise;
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
    const gen = cancelGen;
    const callId = ++invokeGen;
    latestDeferred = deferred;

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
        abortInFlight(createAbortError('Superseded by newer call'), deferred.promise, false);
        if (cancelGen !== gen || signal?.aborted) {
          // The timer belongs to a newer call when the abort listener cancelled and then called again.
          if (invokeGen === callId) clearTimer();
          settleAborted(deferred, lastCancelError ?? toAbortError(signal?.reason, 'Cancelled'));
          syncState();
          return deferred.promise;
        }
        if (invokeGen !== callId) {
          settleAborted(deferred, createAbortError('Superseded by newer call'), latestDeferred?.promise);
          syncState();
          return deferred.promise;
        }
        queued = call;
        syncState();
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
    abortInFlight(createAbortError('Superseded by newer call'), deferred.promise, false);
    if (cancelGen !== gen || signal?.aborted) {
      // The timer belongs to a newer call when the abort listener cancelled and then called again.
      if (invokeGen === callId) clearTimer();
      settleAborted(deferred, lastCancelError ?? toAbortError(signal?.reason, 'Cancelled'));
      syncState();
      return deferred.promise;
    }
    if (invokeGen !== callId) {
      settleAborted(deferred, createAbortError('Superseded by newer call'), latestDeferred?.promise);
      syncState();
      return deferred.promise;
    }
    queued = call;
    timeoutId = setTimeout(timerExpired, nextDelay(time));
    syncState();
    return deferred.promise;
  }

  debounced.cancel = cancel;
  debounced.flush = flush;
  debounced.pending = pending;
  debounced.isPending = pending;
  debounced.getState = stateStore.getState;
  debounced.subscribe = stateStore.subscribe;
  debounced.dispose = dispose;

  return attachDispose(debounced);
}
