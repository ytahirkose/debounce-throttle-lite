import {
  useCallback,
  useEffect,
  useInsertionEffect,
  useRef,
  useState,
  useSyncExternalStore
} from 'react';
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

type LimiterLifecycle = 'pre-mount' | 'mounted' | 'detached' | 'unmounted';

interface LazyLimiter<L> {
  /** Returns the live limiter, creating it on first use when allowed (see `useLazyLimiter`). */
  get(): L | null;
  /** Returns the live limiter without creating one. */
  peek(): L | null;
  /**
   * While the owning effect is detached (between its cleanup and either its re-run or a real
   * unmount), queues `task` and returns `true`: it runs with the re-attached limiter, or with
   * `null` once the unmount is confirmed. Returns `false` (nothing queued) otherwise.
   */
  defer(task: (limiter: L | null) => void): boolean;
}

function depsEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

interface LimiterBox<L> {
  create: (() => L) | undefined;
  deps: readonly unknown[];
  onAttach: ((limiter: L) => () => void) | undefined;
  limiter: L | null;
  limiterDeps: readonly unknown[];
  lifecycle: LimiterLifecycle;
  detach: (() => void) | undefined;
  deferred: Array<(limiter: L | null) => void>;
}

function boxOf<L>(ref: { current: LimiterBox<L> | null }): LimiterBox<L> {
  if (ref.current == null) {
    ref.current = {
      create: undefined,
      deps: [],
      onAttach: undefined,
      limiter: null,
      limiterDeps: [],
      lifecycle: 'pre-mount',
      detach: undefined,
      deferred: []
    };
  }
  return ref.current;
}

function disposeBox<L extends { dispose(): void }>(box: LimiterBox<L>): void {
  const limiter = box.limiter;
  box.limiter = null;
  if (box.detach) {
    const detach = box.detach;
    box.detach = undefined;
    detach();
  }
  limiter?.dispose();
}

function drainDeferred<L>(box: LimiterBox<L>, limiter: L | null): void {
  const tasks = box.deferred;
  box.deferred = [];
  for (const task of tasks) task(limiter);
}

function installBox<L>(box: LimiterBox<L>, create: () => L): L {
  const limiter = create();
  box.limiter = limiter;
  box.limiterDeps = box.deps;
  box.detach = box.onAttach?.(limiter);
  return limiter;
}

/**
 * Owns one limiter instance (debounce / throttle / asyncDebounce) for a hook.
 *
 * - The limiter is created lazily on the first call, so calls made before this component's
 *   own effects run (e.g. from a child's mount effect, a layout effect or a ref callback)
 *   are not dropped. It is never created on the server (`typeof window === 'undefined'`).
 * - The effect adopts that instance (same deps) or creates a new one when `deps` change.
 * - Effect cleanup disposes the instance synchronously (unmount cancels pending work) and marks
 *   the box `detached`. Calls made while detached are queued (`defer`): React StrictMode's
 *   simulated unmount/remount and dependency changes re-run child effects before this effect, so
 *   those calls replay on the re-attached instance and no call made from an effect is lost. If
 *   the effect has not re-attached by the next microtask the unmount was real: queued calls are
 *   dropped (sync hooks) or settled as aborted (`useAsyncDebounce`), never invoked.
 * - After a real unmount, calls are ignored until the effect runs again (e.g. `<Activity>`).
 */
function useLazyLimiter<L extends { dispose(): void }>(
  create: () => L,
  deps: readonly unknown[],
  onAttach?: (limiter: L) => () => void
): LazyLimiter<L> {
  // Mutable per-instance box; only read/written in effects and in the returned methods.
  const boxRef = useRef<LimiterBox<L> | null>(null);
  const [api] = useState<LazyLimiter<L>>(() => ({
    get(): L | null {
      const box = boxOf(boxRef);
      if (box.limiter) return box.limiter;
      // Only before the first mount effect (pre-mount) or while mounted; never on the server,
      // never while detached (see `defer`) or after unmount, nor before options were published.
      if (
        !box.create ||
        (box.lifecycle !== 'pre-mount' && box.lifecycle !== 'mounted') ||
        typeof window === 'undefined'
      ) {
        return null;
      }
      return installBox(box, box.create);
    },
    peek: () => boxOf(boxRef).limiter,
    defer(task: (limiter: L | null) => void): boolean {
      const box = boxOf(boxRef);
      if (box.lifecycle !== 'detached') return false;
      box.deferred.push(task);
      return true;
    }
  }));

  // Latest options, published before any layout/passive effect (incl. children's) can call `get()`.
  useInsertionEffect(() => {
    const box = boxOf(boxRef);
    box.create = create;
    box.deps = deps;
    box.onAttach = onAttach;
  });

  useEffect(() => {
    const box = boxOf(boxRef);
    box.lifecycle = 'mounted';
    if (!box.limiter || !depsEqual(box.limiterDeps, box.deps)) {
      disposeBox(box);
      installBox(box, box.create as () => L);
    }
    // Replay calls queued while detached (StrictMode re-run, dependency change).
    drainDeferred(box, box.limiter);
    return () => {
      // Dispose synchronously (an unmount cancels pending work immediately, as before).
      // Calls while `detached` are queued, because React StrictMode and dependency changes re-run
      // child effects (which may call this limiter) before re-running this effect. If the effect
      // has not re-attached by the next microtask, this was a real unmount: drop the queue.
      box.lifecycle = 'detached';
      disposeBox(box);
      // A promise microtask (not `queueMicrotask`, which fake-timer libraries replace).
      void Promise.resolve().then(() => {
        if (box.lifecycle === 'detached') {
          box.lifecycle = 'unmounted';
          disposeBox(box);
          drainDeferred(box, null);
        }
      });
    };
    // `deps` are the limiter's timing options; callbacks are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return api;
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
  const wrapperRef = useRef<DebouncedThrottledFunction<T> | null>(null);

  // Insertion effects run before any layout/passive effect, so a child effect calling this
  // hook in the same commit already sees the latest callback.
  useInsertionEffect(() => {
    callbackRef.current = callback;
  });

  const limiter = useLazyLimiter(
    () =>
      create(function (this: unknown, ...args: Parameters<T>): ReturnType<T> {
        return callbackRef.current.apply(this, args);
      } as T),
    deps
  );

  if (!wrapperRef.current) {
    const cancel = (): void => {
      limiter.peek()?.cancel();
    };
    const flush = (): ReturnType<T> | undefined => limiter.peek()?.flush();
    const isPending = (): boolean => limiter.peek()?.isPending() ?? false;
    const dispose = (): void => {
      limiter.peek()?.dispose();
    };
    const wrapped = function (this: unknown, ...args: Parameters<T>): ReturnType<T> | undefined {
      const instance = limiter.get();
      if (instance) return instance.apply(this, args);
      // Detached (StrictMode re-run / dependency change in progress): replay once re-attached.
      limiter.defer((next) => {
        next?.apply(this, args);
      });
      return undefined;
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
 * Calls made from a child's mount effect, a layout effect or a ref callback (i.e. before this
 * hook's own effect ran) are honoured. Calls on the server, or after the component unmounted,
 * are ignored and return `undefined`.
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

  const listenersRef = useRef<Set<() => void>>(new Set());
  const wrapperRef = useRef<UseAsyncDebounceResult<TArgs, TResult> | null>(null);

  // Before any layout/passive effect (incl. children's) can call the wrapper in this commit.
  useInsertionEffect(() => {
    fnRef.current = fn;
    onSuccessRef.current = onSuccess;
    onErrorRef.current = onError;
    onAbortRef.current = onAbort;
    retryDelayFnRef.current = typeof retryDelayVal === 'function' ? retryDelayVal : undefined;
    retryShouldRetryFnRef.current =
      typeof retry === 'object' && retry !== null ? retry.shouldRetry : undefined;
  });

  const notifyRef = useRef<() => void>(() => {
    for (const listener of Array.from(listenersRef.current)) {
      listener();
    }
  });

  const limiter = useLazyLimiter<AsyncDebouncedFunction<TArgs, TResult>>(
    () => {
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

      return asyncDebounce<TArgs, TResult>(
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
    },
    [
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
    ],
    (instance) => {
      const notify = notifyRef.current;
      const unsubscribe = instance.subscribe(notify);
      notify();
      return () => {
        unsubscribe();
        notify();
      };
    }
  );

  const subscribe = useCallback((listener: () => void): (() => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getState = useCallback((): AsyncExecutionState => {
    const instance = limiter.peek();
    return instance ? instance.getState() : INITIAL_ASYNC_STATE;
  }, [limiter]);

  const getServerSnapshot = useCallback((): AsyncExecutionState => INITIAL_ASYNC_STATE, []);

  const state = useSyncExternalStore(subscribe, getState, getServerSnapshot);

  if (!wrapperRef.current) {
    const cancel = (reason?: unknown): void => {
      limiter.peek()?.cancel(reason);
    };
    const flush = (): Promise<TResult | undefined> => {
      const instance = limiter.peek();
      return instance ? instance.flush() : Promise.resolve(undefined);
    };
    const pending = (): boolean => limiter.peek()?.pending() ?? false;
    const dispose = (): void => {
      limiter.peek()?.dispose();
    };

    const wrapped = function (this: unknown, ...args: TArgs): Promise<TResult> {
      const instance = limiter.get();
      if (instance) return instance.apply(this, args);
      const deferred = createDeferred<TResult>();
      const settleUnmounted = (): void => {
        settleAbortedDeferred(
          deferred,
          createAbortError('Component is not mounted'),
          onAbortRef.current ?? 'reject'
        );
      };
      // Detached (StrictMode re-run / dependency change in progress): replay once re-attached,
      // or settle as aborted when the unmount is confirmed.
      const queued = limiter.defer((next) => {
        if (next) {
          next.apply(this, args).then(deferred.resolve, (error: unknown) => {
            // Mirror the core: with `onError`, a fire-and-forget rejection counts as handled.
            if (onErrorRef.current) deferred.promise.catch(() => undefined);
            deferred.reject(error);
          });
        } else {
          settleUnmounted();
        }
      });
      if (!queued) settleUnmounted();
      return deferred.promise;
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
