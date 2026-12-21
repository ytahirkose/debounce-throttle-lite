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
 * Options for `useDebouncedValue`.
 */
export interface UseDebouncedValueOptions<T> extends DebounceOptions {
  /**
   * Decides whether two values are equal; equal values do not (re)start the timer.
   * Defaults to `Object.is`. Useful for objects/arrays recreated on every render, e.g.
   * `(a, b) => a.id === b.id`. May be an inline function (it is read from a ref).
   */
  equalityFn?: (prev: T, next: T) => boolean;
}

/**
 * Options for `useThrottledValue`.
 */
export interface UseThrottledValueOptions<T> extends ThrottleOptions {
  /** Same as `UseDebouncedValueOptions.equalityFn` (default `Object.is`). */
  equalityFn?: (prev: T, next: T) => boolean;
}

/**
 * Returns a debounced copy of `value` that updates only after `wait` ms of inactivity.
 * React 18/19 StrictMode and SSR safe; cleans up pending timers on unmount.
 *
 * @example
 * ```tsx
 * const debouncedQuery = useDebouncedValue(query, 300);
 * useEffect(() => { search(debouncedQuery); }, [debouncedQuery]);
 * ```
 */
export function useDebouncedValue<T>(
  value: T,
  wait: number,
  options: UseDebouncedValueOptions<T> = {}
): T {
  const { leading, trailing, maxWait, signal, equalityFn } = options;
  const equalityFnRef = useRef(equalityFn);
  useEffect(() => {
    equalityFnRef.current = equalityFn;
  });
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
    const isEqual = equalityFnRef.current ?? Object.is;
    if (isEqual(prevValueRef.current, value) && isEqual(committedValueRef.current, value)) {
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
 *
 * @example
 * ```tsx
 * // Re-render a streaming LLM answer at most ~10x per second.
 * const visibleText = useThrottledValue(streamedText, 100);
 * ```
 */
export function useThrottledValue<T>(
  value: T,
  wait: number,
  options: UseThrottledValueOptions<T> = {}
): T {
  const { leading, trailing, signal, equalityFn } = options;
  const equalityFnRef = useRef(equalityFn);
  useEffect(() => {
    equalityFnRef.current = equalityFn;
  });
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
    const isEqual = equalityFnRef.current ?? Object.is;
    if (isEqual(prevValueRef.current, value) && isEqual(committedValueRef.current, value)) {
      return;
    }
    prevValueRef.current = value;
    throttlerRef.current?.(value);
  }, [value, wait, leading, trailing, signal]);

  return throttledValue;
}

/**
 * Shared implementation of `useDebouncedCallback` / `useThrottledCallback`: a stable wrapper
 * (same identity across renders) delegating to a limiter that is recreated only when timing
 * options change, always invoking the latest `callback`.
 */
function useLimitedCallback<T extends AnyFunction>(
  callback: T,
  create: (invoke: T) => DebouncedThrottledFunction<T>,
  deps: readonly unknown[]
): DebouncedThrottledFunction<T> {
  const callbackRef = useRef<T>(callback);
  const delegateRef = useRef<DebouncedThrottledFunction<T> | null>(null);
  const wrapperRef = useRef<DebouncedThrottledFunction<T> | null>(null);

  useEffect(() => {
    callbackRef.current = callback;
  });

  useEffect(() => {
    const limiter = create(function (this: unknown, ...args: Parameters<T>): ReturnType<T> {
      return callbackRef.current.apply(this, args);
    } as T);
    delegateRef.current = limiter;
    return () => {
      limiter.dispose();
      if (delegateRef.current === limiter) {
        delegateRef.current = null;
      }
    };
  }, deps);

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
 * Returns a stable debounced callback that always calls the latest `callback`
 * without resetting timers on re-render. StrictMode & SSR safe; disposes on unmount.
 *
 * Calls made before the component has mounted (e.g. during render or on the server) are
 * ignored and return `undefined`.
 *
 * @example
 * ```tsx
 * const save = useDebouncedCallback((text: string) => api.saveDraft(text), 500, { maxWait: 2000 });
 * <textarea onChange={(e) => save(e.target.value)} onBlur={() => save.flush()} />
 * ```
 */
export function useDebouncedCallback<T extends AnyFunction>(
  callback: T,
  wait: number,
  options: DebounceOptions = {}
): DebouncedThrottledFunction<T> {
  const { leading, trailing, maxWait, signal } = options;
  return useLimitedCallback(
    callback,
    (invoke) => debounce(invoke, wait, { leading, trailing, maxWait, signal }),
    [wait, leading, trailing, maxWait, signal]
  );
}

/**
 * Returns a stable throttled callback (at most one call per `wait` ms) that always calls the
 * latest `callback` without resetting timers on re-render. StrictMode & SSR safe; disposes on
 * unmount. Same `.cancel()`, `.flush()`, `.isPending()`, `.dispose()` API as `useDebouncedCallback`.
 *
 * @example
 * ```tsx
 * const onScroll = useThrottledCallback(() => setY(window.scrollY), 100);
 * useEffect(() => {
 *   window.addEventListener('scroll', onScroll, { passive: true });
 *   return () => window.removeEventListener('scroll', onScroll);
 * }, [onScroll]);
 * ```
 */
export function useThrottledCallback<T extends AnyFunction>(
  callback: T,
  wait: number,
  options: ThrottleOptions = {}
): DebouncedThrottledFunction<T> {
  const { leading, trailing, signal } = options;
  return useLimitedCallback(
    callback,
    (invoke) => throttle(invoke, wait, { leading, trailing, signal }),
    [wait, leading, trailing, signal]
  );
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
