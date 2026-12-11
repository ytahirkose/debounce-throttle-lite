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
  if (typeof reason === 'string' && reason.length > 0) {
    return createAbortError(reason);
  }
  return createAbortError(fallbackMessage);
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
  deferred.promise.catch(() => {});
  if (onAbort === 'ignore') {
    deferred.resolve(replacement as T | PromiseLike<T>);
    return;
  }
  deferred.reject(error);
}

export function attachDispose<T extends { dispose: () => void }>(target: T): T {
  if (typeof Symbol !== 'undefined' && 'dispose' in Symbol) {
    (target as unknown as Record<symbol, () => void>)[Symbol.dispose] = target.dispose;
  }
  return target;
}
