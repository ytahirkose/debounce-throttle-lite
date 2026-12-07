export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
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

export function settleAbortedDeferred<T>(
  deferred: Deferred<T>,
  error: Error,
  onAbort: 'reject' | 'ignore'
): void {
  if (deferred.settled) return;
  if (onAbort === 'ignore') {
    deferred.settled = true;
    return;
  }
  // Pre-attach a noop catch branch so unawaited intermediate calls do not
  // trigger UnhandledPromiseRejection crashes, while awaited callers still reject.
  deferred.promise.catch(() => {});
  deferred.reject(error);
}

export function attachDispose<T extends { dispose: () => void }>(target: T): T {
  if (typeof Symbol !== 'undefined' && 'dispose' in Symbol) {
    (target as unknown as Record<symbol, () => void>)[Symbol.dispose] = target.dispose;
  }
  return target;
}
