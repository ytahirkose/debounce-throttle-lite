import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { asyncDebounce } from './asyncDebounce';
import { debounce } from './debounce';
import { throttle } from './throttle';
import type {
  AnyFunction,
  AsyncDebouncedFunction,
  AsyncDebounceOptions,
  AsyncExecutionState,
  DebouncedThrottledFunction,
  DebounceOptions,
  RetryOptions,
  ThrottleOptions
} from './types';
import {
  INITIAL_ASYNC_STATE,
  attachDispose,
  createAbortError,
  createDeferred,
  settleAbortedDeferred
} from './utils';

/**
 * Return type of `useAsyncDebounce`: a callable `AsyncDebouncedFunction` with a
 * reactive `state` snapshot kept in sync via `useSyncExternalStore`.
 */
export interface UseAsyncDebounceResult<TArgs extends unknown[], TResult>
  extends AsyncDebouncedFunction<TArgs, TResult> {
  /** Reactive state snapshot (`useSyncExternalStore`-driven) */
  readonly state: AsyncExecutionState;
}

/**
 * Returns a debounced copy of `value` that updates only after `wait` ms of inactivity.
 * React 18/19 StrictMode and SSR safe; cleans up pending timers on unmount.
 */
export function useDebouncedValue<T>(
  value: T,
  wait: number,
  options: DebounceOptions = {}
): T {
  const { leading, trailing, maxWait, signal } = options;
  const [debouncedValue, setDebouncedValue] = useState<T>(() => value);
  const debouncerRef = useRef<DebouncedThrottledFunction<(next: T) => void> | null>(null);
  const prevValueRef = useRef<T>(value);
  const committedValueRef = useRef<T>(value);

  useEffect(() => {
    const debouncer = debounce(
      (next: T) => {
        committedValueRef.current = next;
        setDebouncedValue(() => next);
      },
      wait,
      { leading, trailing, maxWait, signal }
    );
    debouncerRef.current = debouncer;
    return () => {
      debouncer.dispose();
      if (debouncerRef.current === debouncer) {
        debouncerRef.current = null;
      }
    };
  }, [wait, leading, trailing, maxWait, signal]);

  useEffect(() => {
    if (Object.is(prevValueRef.current, value) && Object.is(committedValueRef.current, value)) {
      return;
    }
    prevValueRef.current = value;
    debouncerRef.current?.(value);
  }, [value, wait, leading, trailing, maxWait, signal]);

  return debouncedValue;
}

/**
 * Returns a throttled copy of `value` that updates at most once per `wait` ms.
 * React 18/19 StrictMode and SSR safe; cleans up pending timers on unmount.
 */
export function useThrottledValue<T>(
  value: T,
  wait: number,
  options: ThrottleOptions = {}
): T {
  const { leading, trailing, signal } = options;
  const [throttledValue, setThrottledValue] = useState<T>(() => value);
  const throttlerRef = useRef<DebouncedThrottledFunction<(next: T) => void> | null>(null);
  const prevValueRef = useRef<T>(value);
  const committedValueRef = useRef<T>(value);

  useEffect(() => {
    const throttler = throttle(
      (next: T) => {
        committedValueRef.current = next;
        setThrottledValue(() => next);
      },
      wait,
      { leading, trailing, signal }
    );
    throttlerRef.current = throttler;
    return () => {
      throttler.dispose();
      if (throttlerRef.current === throttler) {
        throttlerRef.current = null;
      }
    };
  }, [wait, leading, trailing, signal]);

  useEffect(() => {
    if (Object.is(prevValueRef.current, value) && Object.is(committedValueRef.current, value)) {
      return;
    }
    prevValueRef.current = value;
    throttlerRef.current?.(value);
  }, [value, wait, leading, trailing, signal]);

  return throttledValue;
}

/**
 * Returns a stable debounced callback that always calls the latest `callback`
 * without resetting timers on re-render. StrictMode & SSR safe; disposes on unmount.
 */
export function useDebouncedCallback<T extends AnyFunction>(
  callback: T,
  wait: number,
  options: DebounceOptions = {}
): DebouncedThrottledFunction<T> {
  const { leading, trailing, maxWait, signal } = options;
  const callbackRef = useRef<T>(callback);
  const delegateRef = useRef<DebouncedThrottledFunction<T> | null>(null);
  const wrapperRef = useRef<DebouncedThrottledFunction<T> | null>(null);

  useEffect(() => {
    callbackRef.current = callback;
  });

  useEffect(() => {
    const debouncer = debounce(
      function (this: unknown, ...args: Parameters<T>): ReturnType<T> {
        return callbackRef.current.apply(this, args);
      } as T,
      wait,
      { leading, trailing, maxWait, signal }
    );
    delegateRef.current = debouncer;
    return () => {
      debouncer.dispose();
      if (delegateRef.current === debouncer) {
        delegateRef.current = null;
      }
    };
  }, [wait, leading, trailing, maxWait, signal]);

  if (!wrapperRef.current) {
    const cancel = (): void => {
      delegateRef.current?.cancel();
    };
    const flush = (): ReturnType<T> | undefined => delegateRef.current?.flush();
    const isPending = (): boolean => delegateRef.current?.isPending() ?? false;
    const dispose = (): void => {
      delegateRef.current?.dispose();
    };
    const wrapped = function (this: unknown, ...args: Parameters<T>): ReturnType<T> | undefined {
      return delegateRef.current?.apply(this, args);
    } as DebouncedThrottledFunction<T>;

    wrapped.cancel = cancel;
    wrapped.flush = flush;
    wrapped.isPending = isPending;
    wrapped.dispose = dispose;
    Object.defineProperty(wrapped, 'pending', {
      get: isPending
    });
    wrapperRef.current = attachDispose(wrapped);
  }

  return wrapperRef.current;
}

/**
 * React hook wrapping `asyncDebounce` with reactive `state` via `useSyncExternalStore`.
 * React 18/19 StrictMode & SSR safe; aborts in-flight work and clears retry/debounce timers
 * on unmount. Inline callbacks (`fn`, `onSuccess`, `onError`, `retry.delay`, `retry.shouldRetry`)
 * never reset active timers or cancel in-flight requests.
 */
export function useAsyncDebounce<TArgs extends unknown[], TResult>(
  fn: (signal: AbortSignal, ...args: TArgs) => Promise<TResult>,
  wait: number,
  options: AsyncDebounceOptions<TArgs, TResult> = {}
): UseAsyncDebounceResult<TArgs, TResult> {
  const { leading, trailing, maxWait, signal, onAbort, onSuccess, onError, retry } = options;

  const fnRef = useRef(fn);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  const onAbortRef = useRef(onAbort);
  const hasOnSuccess = onSuccess !== undefined;
  const hasOnError = onError !== undefined;

  const retryRetries = typeof retry === 'number' ? retry : retry?.retries;
  const retryDelayVal =
    typeof retry === 'object' && retry !== null ? retry.delay : undefined;
  const retryDelayKind = typeof retryDelayVal === 'function' ? 'fn' : retryDelayVal;
  const retryDelayFnRef = useRef(
    typeof retryDelayVal === 'function' ? retryDelayVal : undefined
  );
  const retryShouldRetryFnRef = useRef(
    typeof retry === 'object' && retry !== null ? retry.shouldRetry : undefined
  );
  const hasShouldRetry =
    typeof retry === 'object' && retry !== null && typeof retry.shouldRetry === 'function';

  const delegateRef = useRef<AsyncDebouncedFunction<TArgs, TResult> | null>(null);
  const listenersRef = useRef<Set<() => void>>(new Set());
  const wrapperRef = useRef<UseAsyncDebounceResult<TArgs, TResult> | null>(null);

  useEffect(() => {
    fnRef.current = fn;
    onSuccessRef.current = onSuccess;
    onErrorRef.current = onError;
    onAbortRef.current = onAbort;
    retryDelayFnRef.current = typeof retryDelayVal === 'function' ? retryDelayVal : undefined;
    retryShouldRetryFnRef.current =
      typeof retry === 'object' && retry !== null ? retry.shouldRetry : undefined;
  });

  const subscribe = useCallback((listener: () => void): (() => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getState = useCallback(
    (): AsyncExecutionState =>
      delegateRef.current ? delegateRef.current.getState() : INITIAL_ASYNC_STATE,
    []
  );

  const getServerSnapshot = useCallback((): AsyncExecutionState => INITIAL_ASYNC_STATE, []);

  const state = useSyncExternalStore(subscribe, getState, getServerSnapshot);

  useEffect(() => {
    const notify = (): void => {
      for (const listener of Array.from(listenersRef.current)) {
        listener();
      }
    };

    const retryOption: RetryOptions | undefined =
      retryRetries !== undefined
        ? {
            retries: retryRetries,
            delay:
              retryDelayKind === 'fn'
                ? (attempt: number) => retryDelayFnRef.current?.(attempt) ?? 0
                : retryDelayKind,
            shouldRetry: hasShouldRetry
              ? (error: unknown, attempt: number) =>
                  retryShouldRetryFnRef.current?.(error, attempt) ?? true
              : undefined
          }
        : undefined;

    const instance = asyncDebounce<TArgs, TResult>(
      function (this: unknown, abortSignal: AbortSignal, ...args: TArgs) {
        return fnRef.current.apply(this, [abortSignal, ...args]);
      },
      wait,
      {
        leading,
        trailing,
        maxWait,
        signal,
        onAbort,
        onSuccess: hasOnSuccess
          ? (result: TResult, ...args: TArgs) => onSuccessRef.current?.(result, ...args)
          : undefined,
        onError: hasOnError
          ? (error: unknown, ...args: TArgs) => onErrorRef.current?.(error, ...args)
          : undefined,
        retry: retryOption
      }
    );

    delegateRef.current = instance;
    const unsubscribe = instance.subscribe(notify);
    notify();

    return () => {
      unsubscribe();
      instance.dispose();
      if (delegateRef.current === instance) {
        delegateRef.current = null;
      }
      notify();
    };
  }, [
    wait,
    leading,
    trailing,
    maxWait,
    signal,
    onAbort,
    hasOnSuccess,
    hasOnError,
    retryRetries,
    retryDelayKind,
    hasShouldRetry
  ]);

  if (!wrapperRef.current) {
    const cancel = (reason?: unknown): void => {
      delegateRef.current?.cancel(reason);
    };
    const flush = (): Promise<TResult | undefined> =>
      delegateRef.current ? delegateRef.current.flush() : Promise.resolve(undefined);
    const pending = (): boolean => delegateRef.current?.pending() ?? false;
    const dispose = (): void => {
      delegateRef.current?.dispose();
    };

    const wrapped = function (this: unknown, ...args: TArgs): Promise<TResult> {
      if (!delegateRef.current) {
        const deferred = createDeferred<TResult>();
        settleAbortedDeferred(
          deferred,
          createAbortError('Component is not mounted'),
          onAbortRef.current ?? 'reject'
        );
        return deferred.promise;
      }
      return delegateRef.current.apply(this, args);
    } as UseAsyncDebounceResult<TArgs, TResult>;

    wrapped.cancel = cancel;
    wrapped.flush = flush;
    wrapped.pending = pending;
    wrapped.isPending = pending;
    wrapped.getState = getState;
    wrapped.subscribe = subscribe;
    wrapped.dispose = dispose;
    Object.defineProperty(wrapped, 'state', {
      get: getState,
      enumerable: true
    });
    wrapperRef.current = attachDispose(wrapped);
  }

  // Keep lint/runtime honest that `state` subscription drives re-renders.
  void state;
  return wrapperRef.current;
}
