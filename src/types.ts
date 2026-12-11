/**
 * `typeof Symbol.dispose` when the consumer's TypeScript `lib` includes
 * `esnext.disposable` (or `es2025`+); `never` otherwise. Resolving it through a
 * conditional type keeps these declarations compiling for consumers whose `lib`
 * lacks `Symbol.dispose` (e.g. `lib: ["es2020", "dom"]` with `skipLibCheck: false`).
 */
export type DisposeSymbol = SymbolConstructor extends { readonly dispose: infer S }
  ? S extends symbol
    ? S
    : never
  : never;

/**
 * Optional Explicit Resource Management member (`[Symbol.dispose]`), present on the
 * returned functions at runtime when `Symbol.dispose` exists. Typed as `{}` for
 * consumers without the `esnext.disposable` lib.
 */
export type SymbolDisposable = { [K in DisposeSymbol]?: () => void };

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
export interface DebouncedThrottledFunction<T extends (...args: any[]) => any> extends SymbolDisposable {
  (...args: Parameters<T>): ReturnType<T> | undefined;
  /** Cancel the pending execution */
  cancel(): void;
  /** Execute the function immediately and cancel any pending execution */
  flush(): ReturnType<T> | undefined;
  /**
   * Whether a timer is pending. NOTE: a read-only boolean *property* on the sync
   * variants (`debounce`, `throttle`, `rafThrottle`), but a *method* on `asyncDebounce`,
   * `asyncThrottle` and `keyedDebounce`. Prefer `isPending()`, available everywhere.
   */
  readonly pending: boolean;
  /** Method form of `pending` (same value); consistent across every utility. */
  isPending(): boolean;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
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
   * Behavior for promises of calls that are superseded, dropped, cancelled, or aborted.
   * - `'reject'` (default): rejects with an `AbortError` (unawaited calls never trigger
   *   unhandled-rejection crashes; awaiting callers receive the error).
   * - `'ignore'`: never rejects with an `AbortError`. A superseded call's promise settles exactly
   *   like the call that replaced it (resolves with its result, or rejects with its genuine error).
   *   A call ignored during a leading-only cooldown settles like the active leading call (or with
   *   the last result). Calls dropped with no replacement (`.cancel()`, external `signal` abort,
   *   both edges disabled) resolve with `undefined`.
   */
  onAbort?: 'reject' | 'ignore';
}

/**
 * Return type for asyncDebounce function
 */
export interface AsyncDebouncedFunction<TArgs extends unknown[], TResult> extends SymbolDisposable {
  (...args: TArgs): Promise<TResult>;
  /** Cancel any queued execution and abort any currently in-flight call */
  cancel(reason?: unknown): void;
  /** Immediately invoke any queued call (or await the active in-flight call) */
  flush(): Promise<TResult | undefined>;
  /** Check if there is a queued call or an in-flight async execution (a method, unlike sync `debounce().pending`) */
  pending(): boolean;
  /** Alias of `pending()`; consistent across every utility. */
  isPending(): boolean;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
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
   * Behavior for promises of calls that are superseded, dropped, cancelled, or aborted.
   * - `'reject'` (default): rejects with an `AbortError` (unawaited calls never trigger
   *   unhandled-rejection crashes; awaiting callers receive the error).
   * - `'ignore'`: never rejects with an `AbortError`. A superseded call's promise settles exactly
   *   like the call that replaced it (resolves with its result, or rejects with its genuine error).
   *   A call ignored during a leading-only cooldown settles like the active leading call (or with
   *   the last result). Calls dropped with no replacement (`.cancel()`, external `signal` abort,
   *   both edges disabled) resolve with `undefined`.
   */
  onAbort?: 'reject' | 'ignore';
  /**
   * Whether starting a new invocation aborts a still-running previous invocation
   * (its `AbortSignal` fires and its promise is settled per `onAbort`). Default `true`
   * (the 1.4.0 behaviour). Set `false` to let in-flight work finish: every started call then
   * resolves with its own result, and `.flush()` awaits the most recently started call.
   * Queued (not yet started) calls are always superseded by newer calls either way.
   */
  abortPrevious?: boolean;
}

/**
 * Return type for asyncThrottle function
 */
export interface AsyncThrottledFunction<TArgs extends unknown[], TResult> extends SymbolDisposable {
  (...args: TArgs): Promise<TResult>;
  /** Cancel any queued execution and abort any currently in-flight call */
  cancel(reason?: unknown): void;
  /** Immediately invoke any queued trailing call (or await the active in-flight call) */
  flush(): Promise<TResult | undefined>;
  /** Check if there is a queued call or an in-flight async execution (a method, unlike sync `debounce().pending`) */
  pending(): boolean;
  /** Alias of `pending()`; consistent across every utility. */
  isPending(): boolean;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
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
export interface RafThrottledFunction<T extends (...args: any[]) => any> extends SymbolDisposable {
  (...args: Parameters<T>): ReturnType<T> | undefined;
  /** Cancel the pending animation frame callback */
  cancel(): void;
  /** Execute the pending callback immediately and cancel the scheduled frame */
  flush(): ReturnType<T> | undefined;
  /**
   * Whether an animation frame callback is pending (read-only property; see `isPending()`).
   */
  readonly pending: boolean;
  /** Method form of `pending` (same value); consistent across every utility. */
  isPending(): boolean;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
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
  /**
   * Maximum number of active keys tracked simultaneously. When exceeded, the least-recently-called
   * key is evicted and its pending trailing call is flushed (invoked immediately) rather than dropped.
   */
  maxKeys?: number;
}

/**
 * Return type for keyedDebounce function
 */
export interface KeyedDebouncedFunction<
  T extends (...args: any[]) => any,
  TKey = string
> extends SymbolDisposable {
  (...args: Parameters<T>): ReturnType<T> | undefined;
  /**
   * Cancel pending execution for the specified key, or all keys when called with no argument.
   * An explicitly passed `undefined` targets the `undefined` key (decided by argument count).
   */
  cancel(key?: TKey): void;
  /**
   * Flush pending execution for the specified key (returns that key's result, or `undefined`
   * if the key is not active), or all keys when called with no argument (returns the result of
   * the last flushed key). An explicit `undefined` targets the `undefined` key.
   */
  flush(key?: TKey): ReturnType<T> | undefined;
  /** Check if the specified key (or any key when called with no argument) has a pending execution */
  pending(key?: TKey): boolean;
  /** Alias of `pending(key?)`; consistent across every utility. */
  isPending(key?: TKey): boolean;
  /** Number of currently active keys tracked in the internal Map */
  readonly size: number;
  /** Cancel all pending executions and detach any external AbortSignal listener */
  dispose(): void;
}

/**
 * Generic function type
 */
export type AnyFunction = (...args: any[]) => any;
