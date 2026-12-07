/**
 * Options for debounce function
 */
export interface DebounceOptions {
  /** Execute function on the leading edge of the timeout */
  leading?: boolean;
  /** Execute function on the trailing edge of the timeout */
  trailing?: boolean;
  /** Maximum time the function is allowed to be delayed */
  maxWait?: number;
  /** Optional AbortSignal to cancel pending executions */
  signal?: AbortSignal;
}

/**
 * Options for throttle function
 */
export interface ThrottleOptions {
  /** Execute function on the leading edge of the timeout */
  leading?: boolean;
  /** Execute function on the trailing edge of the timeout */
  trailing?: boolean;
  /** Optional AbortSignal to cancel pending executions */
  signal?: AbortSignal;
}

/**
 * Return type for debounce and throttle functions
 */
export interface DebouncedThrottledFunction<T extends (...args: any[]) => any> {
  (...args: Parameters<T>): ReturnType<T> | undefined;
  /** Cancel the pending execution */
  cancel(): void;
  /** Execute the function immediately and cancel any pending execution */
  flush(): ReturnType<T> | undefined;
  /** Check if there is a pending execution */
  readonly pending: boolean;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
  /** Explicit Resource Management support (`using`) */
  [Symbol.dispose]?(): void;
}

/**
 * Options for asyncDebounce function
 */
export interface AsyncDebounceOptions {
  /** Execute function on the leading edge of the timeout */
  leading?: boolean;
  /** Execute function on the trailing edge of the timeout (default: true) */
  trailing?: boolean;
  /** Maximum time (ms) an invocation can be delayed during continuous calls */
  maxWait?: number;
  /** Optional external AbortSignal to cancel queued work and abort in-flight calls */
  signal?: AbortSignal;
  /**
   * Behavior for promises superseded by a newer call, `.cancel()`, or external signal abort.
   * - `'reject'` (default): rejects awaited promises with an `AbortError` without triggering unhandled rejection crashes on unawaited calls.
   * - `'ignore'`: silently ignores aborted promises without rejecting.
   */
  onAbort?: 'reject' | 'ignore';
}

/**
 * Return type for asyncDebounce function
 */
export interface AsyncDebouncedFunction<TArgs extends unknown[], TResult> {
  (...args: TArgs): Promise<TResult>;
  /** Cancel any queued execution and abort any currently in-flight call */
  cancel(reason?: unknown): void;
  /** Immediately invoke any queued call (or await the active in-flight call) */
  flush(): Promise<TResult | undefined>;
  /** Check if there is a queued call or an in-flight async execution */
  pending(): boolean;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
  /** Explicit Resource Management support (`using`) */
  [Symbol.dispose]?(): void;
}

/**
 * Options for asyncThrottle function
 */
export interface AsyncThrottleOptions {
  /** Execute function on the leading edge of the throttle window (default: true) */
  leading?: boolean;
  /** Execute function on the trailing edge of the throttle window (default: true) */
  trailing?: boolean;
  /** Optional external AbortSignal to cancel queued work and abort in-flight calls */
  signal?: AbortSignal;
  /**
   * Behavior for promises superseded by a newer call, `.cancel()`, or external signal abort.
   * - `'reject'` (default): rejects awaited promises with an `AbortError`.
   * - `'ignore'`: silently ignores aborted promises without rejecting.
   */
  onAbort?: 'reject' | 'ignore';
}

/**
 * Return type for asyncThrottle function
 */
export interface AsyncThrottledFunction<TArgs extends unknown[], TResult> {
  (...args: TArgs): Promise<TResult>;
  /** Cancel any queued execution and abort any currently in-flight call */
  cancel(reason?: unknown): void;
  /** Immediately invoke any queued trailing call (or await the active in-flight call) */
  flush(): Promise<TResult | undefined>;
  /** Check if there is a queued call or an in-flight async execution */
  pending(): boolean;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
  /** Explicit Resource Management support (`using`) */
  [Symbol.dispose]?(): void;
}

/**
 * Options for rafThrottle function
 */
export interface RafThrottleOptions {
  /** Optional AbortSignal to cancel pending animation frame callbacks */
  signal?: AbortSignal;
}

/**
 * Return type for rafThrottle function
 */
export interface RafThrottledFunction<T extends (...args: any[]) => any> {
  (...args: Parameters<T>): ReturnType<T> | undefined;
  /** Cancel the pending animation frame callback */
  cancel(): void;
  /** Execute the pending callback immediately and cancel the scheduled frame */
  flush(): ReturnType<T> | undefined;
  /** Check if an animation frame callback is currently pending */
  readonly pending: boolean;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
  /** Explicit Resource Management support (`using`) */
  [Symbol.dispose]?(): void;
}

/**
 * Options for keyedDebounce function
 */
export interface KeyedDebounceOptions<
  TArgs extends unknown[] = any[],
  TKey = string
> extends DebounceOptions {
  /** Derive the key used to group and isolate debounce timers */
  getKey: (...args: TArgs) => TKey;
  /** Maximum number of active keys tracked simultaneously; oldest key is evicted when exceeded */
  maxKeys?: number;
}

/**
 * Return type for keyedDebounce function
 */
export interface KeyedDebouncedFunction<
  T extends (...args: any[]) => any,
  TKey = string
> {
  (...args: Parameters<T>): ReturnType<T> | undefined;
  /** Cancel pending execution for the specified key, or all keys when omitted */
  cancel(key?: TKey): void;
  /** Flush pending execution for the specified key, or all keys when omitted */
  flush(key?: TKey): ReturnType<T> | undefined;
  /** Check if the specified key (or any key when omitted) has a pending execution */
  pending(key?: TKey): boolean;
  /** Number of currently active keys tracked in the internal Map */
  readonly size: number;
  /** Cancel all pending executions and detach any external AbortSignal listener */
  dispose(): void;
  /** Explicit Resource Management support (`using`) */
  [Symbol.dispose]?(): void;
}

/**
 * Generic function type
 */
export type AnyFunction = (...args: any[]) => any;
