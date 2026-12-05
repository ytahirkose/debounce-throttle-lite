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
}

/**
 * Generic function type
 */
export type AnyFunction = (...args: any[]) => any;
