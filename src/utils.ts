import type { AsyncExecutionState, RetryOptions } from './types';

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

/** Rejection reasons the core marked as handled (aborts, errors `onError` handled). */
const handledReasons = new WeakSet<object>();

/**
 * Pre-attaches a noop catch so an unawaited rejection with `reason` is not reported as unhandled
 * (awaiting callers still receive it), and remembers `reason` so wrappers that forward the
 * rejection to another promise (the React hooks' replayed calls) can do the same.
 */
export function markRejectionHandled(promise: Promise<unknown>, reason: unknown): void {
  promise.catch(() => {});
  if ((typeof reason === 'object' && reason !== null) || typeof reason === 'function') {
    handledReasons.add(reason as object);
  }
}

/**
 * Whether the core marked a rejection with `reason` as handled. Primitive reasons cannot be
 * tracked; `fallback` decides for them.
 */
export function isRejectionHandled(reason: unknown, fallback: boolean): boolean {
  if ((typeof reason === 'object' && reason !== null) || typeof reason === 'function') {
    return handledReasons.has(reason as object);
  }
  return fallback;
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
  markRejectionHandled(deferred.promise, error);
  if (onAbort === 'ignore') {
    deferred.resolve(replacement as T | PromiseLike<T>);
    return;
  }
  deferred.reject(error);
}

export function attachDispose<T extends { dispose: () => void }>(target: T): T {
  if (
    typeof Symbol !== 'undefined' &&
    'dispose' in Symbol &&
    typeof Symbol.dispose === 'symbol'
  ) {
    (target as unknown as Record<symbol, () => void>)[Symbol.dispose] = target.dispose;
  }
  return target;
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
      for (const listener of Array.from(listeners)) {
        listener();
      }
    },
    clearListeners(): void {
      listeners.clear();
    }
  };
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
