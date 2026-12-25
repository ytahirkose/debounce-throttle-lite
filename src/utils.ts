import type { AsyncExecutionState, RetryOptions, SymbolDisposable } from './types';

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (error: unknown) => void;
  settled: boolean;
}

export function createAbortError(message = 'Aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function toAbortError(reason: unknown, fallbackMessage: string): Error {
  if (reason instanceof Error) {
    return reason;
  }
  if (typeof DOMException !== 'undefined' && reason instanceof DOMException) {
    return createAbortError(reason.message || fallbackMessage);
  }
  if (typeof reason === 'string' && reason.length > 0) {
    return createAbortError(reason);
  }
  return createAbortError(fallbackMessage);
}

/** Promises whose rejection the core marked as handled (aborts, errors `onError` handled). */
const handledPromises = new WeakSet<Promise<unknown>>();

/**
 * Pre-attaches a noop catch so an unawaited rejection of `promise` is not reported as unhandled
 * (awaiting callers still receive it), and remembers `promise` so wrappers that forward its
 * rejection to another promise (the React hooks' replayed calls) can do the same.
 */
export function markRejectionHandled(promise: Promise<unknown>): void {
  promise.catch(() => {});
  handledPromises.add(promise);
}

/** Whether the core marked this promise's rejection as handled. */
export function isRejectionHandled(promise: Promise<unknown>): boolean {
  return handledPromises.has(promise);
}

export function createDeferred<T>(): Deferred<T> {
  let resolveFn!: (value: T | PromiseLike<T>) => void;
  let rejectFn!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });

  const deferred: Deferred<T> = {
    promise,
    settled: false,
    resolve(value: T | PromiseLike<T>) {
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
 * Settles a promise whose call was superseded, dropped, or cancelled.
 *
 * - `'reject'`: rejects with `error` (a noop `catch` is pre-attached so unawaited calls never
 *   raise `UnhandledPromiseRejection`, while awaiting callers still receive the rejection).
 * - `'ignore'`: never rejects with the abort error. The promise adopts `replacement`
 *   (the promise of the call that took its place, so it settles exactly like that call),
 *   or resolves with `replacement` when it is a plain value (`undefined` when there is no
 *   replacement, e.g. `.cancel()` or an external `AbortSignal`).
 */
export function settleAbortedDeferred<T>(
  deferred: Deferred<T>,
  error: Error,
  onAbort: 'reject' | 'ignore',
  replacement?: T | PromiseLike<T>
): void {
  if (deferred.settled) return;
  // Pre-attach a noop catch branch so unawaited intermediate calls do not
  // trigger UnhandledPromiseRejection crashes, while awaited callers still reject.
  markRejectionHandled(deferred.promise);
  if (onAbort === 'ignore') {
    deferred.resolve(replacement as T | PromiseLike<T>);
    return;
  }
  deferred.reject(error);
}

export function attachDispose<T extends { dispose: () => void }>(target: T): T & SymbolDisposable {
  if (
    typeof Symbol !== 'undefined' &&
    'dispose' in Symbol &&
    typeof Symbol.dispose === 'symbol'
  ) {
    (target as unknown as Record<symbol, () => void>)[Symbol.dispose] = target.dispose;
  }
  return target as T & SymbolDisposable;
}

export interface NormalizedRetry {
  retries: number;
  delay?: number | ((attempt: number) => number);
  shouldRetry?: (error: unknown, attempt: number) => boolean;
}

export function normalizeRetry(retry?: number | RetryOptions): NormalizedRetry | undefined {
  if (retry === undefined) {
    return undefined;
  }
  if (typeof retry === 'number') {
    const count = Number.isFinite(retry) ? Math.max(0, Math.floor(retry)) : 0;
    return count > 0 ? { retries: count } : undefined;
  }
  const count = Number.isFinite(retry.retries) ? Math.max(0, Math.floor(retry.retries)) : 0;
  return count > 0
    ? { retries: count, delay: retry.delay, shouldRetry: retry.shouldRetry }
    : undefined;
}

export const INITIAL_ASYNC_STATE: AsyncExecutionState = Object.freeze({
  pending: false,
  running: false,
  executionCount: 0,
  errorCount: 0,
  lastError: undefined,
  lastExecutionTime: undefined
});

export interface AsyncStateStore {
  getState: () => AsyncExecutionState;
  subscribe: (listener: () => void) => () => void;
  update: (patch: Partial<AsyncExecutionState>) => void;
  clearListeners: () => void;
}

export function createAsyncStateStore(): AsyncStateStore {
  let state: AsyncExecutionState = INITIAL_ASYNC_STATE;
  const listeners = new Set<() => void>();

  return {
    getState: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update(patch: Partial<AsyncExecutionState>): void {
      const next: AsyncExecutionState = {
        pending: patch.pending !== undefined ? patch.pending : state.pending,
        running: patch.running !== undefined ? patch.running : state.running,
        executionCount:
          patch.executionCount !== undefined ? patch.executionCount : state.executionCount,
        errorCount: patch.errorCount !== undefined ? patch.errorCount : state.errorCount,
        lastError: 'lastError' in patch ? patch.lastError : state.lastError,
        lastExecutionTime:
          'lastExecutionTime' in patch ? patch.lastExecutionTime : state.lastExecutionTime
      };

      if (
        next.pending === state.pending &&
        next.running === state.running &&
        next.executionCount === state.executionCount &&
        next.errorCount === state.errorCount &&
        Object.is(next.lastError, state.lastError) &&
        next.lastExecutionTime === state.lastExecutionTime
      ) {
        return;
      }

      state = Object.freeze(next);
      if (listeners.size === 0) return;
      // A throwing listener must neither throw into the caller (whose call would be lost) nor
      // interrupt a state transition (leaving a call stuck as running); like EventTarget, the
      // other listeners still run and the error is rethrown asynchronously.
      for (const listener of Array.from(listeners)) {
        try {
          listener();
        } catch (error) {
          reportAsync(error);
        }
      }
    },
    clearListeners(): void {
      listeners.clear();
    }
  };
}

/** Rethrows outside the current call stack, like an uncaught error in a timer callback. */
export function reportAsync(error: unknown): void {
  if (typeof reportError === 'function') {
    reportError(error);
  } else {
    setTimeout(() => {
      throw error;
    }, 0);
  }
}

/**
 * Largest delay `setTimeout` honours (2^31 - 1 ms, ~24.8 days). Larger values overflow
 * and fire after ~1 ms in browsers and Node.js, so every delay is clamped to it.
 */
export const MAX_DELAY = 2147483647;

/**
 * Normalizes a millisecond delay: `NaN`, negative, and non-number values become `0`;
 * values above `MAX_DELAY` (including `Infinity`) are clamped to `MAX_DELAY`.
 */
export function normalizeDelay(ms: number | undefined): number {
  if (typeof ms !== 'number' || Number.isNaN(ms) || ms <= 0) {
    return 0;
  }
  return Math.min(ms, MAX_DELAY);
}

/**
 * Timers can fire up to about a millisecond before the clock reaches their due time. Returns the
 * rest to wait in that case, else `0`. A larger rest means the clock is not the timers' clock
 * (moved back, or a test that fakes only `setTimeout`), so there is nothing to wait for.
 */
export function earlyTimerRest(lastInvokeTime: number | undefined, wait: number, now: number): number {
  const rest = lastInvokeTime === undefined ? 0 : lastInvokeTime + wait - now;
  return rest > 0 && rest <= 2 ? rest : 0;
}
