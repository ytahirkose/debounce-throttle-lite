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
 * `[Symbol.dispose]`, so `using fn = debounce(...)` works. At runtime it is there when
 * `Symbol.dispose` exists; the type is `{}` for consumers without the `esnext.disposable` lib.
 */
export type SymbolDisposable = { [K in DisposeSymbol]: () => void };

/**
 * `TArgs`, but not used to infer it: the arguments come from `fn` alone. Without this,
 * `asyncDebounce(async (signal, q: string) => ..., 300, { onSuccess: setResults })` would infer
 * "no arguments" from `setResults`. (TypeScript's own `NoInfer` needs 5.4 or later.)
 */
type UninferredArgs<TArgs extends unknown[]> = [TArgs][TArgs extends unknown[] ? 0 : never];

/**
 * Options for debounce function
 */
export interface DebounceOptions {
  /** Execute function on the leading edge of the timeout */
  leading?: boolean;
  /** Execute function on the trailing edge of the timeout */
  trailing?: boolean;
  /**
   * Maximum time (ms) the function is allowed to be delayed. `Infinity` (or omitting it)
   * means no maximum.
   */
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
 * Retry configuration for `asyncDebounce` and `asyncThrottle`.
 */
export interface RetryOptions {
  /**
   * Maximum number of retry attempts after the initial failed attempt (floored). `0`, negative,
   * `NaN` and non-finite values (including `Infinity`) mean no retries.
   */
  retries: number;
  /** Delay (ms) before retrying, or a function receiving the 1-based retry attempt number */
  delay?: number | ((attempt: number) => number);
  /** Predicate deciding whether to retry for the given error and 1-based retry attempt number */
  shouldRetry?: (error: unknown, attempt: number) => boolean;
}

/**
 * Referentially stable state snapshot returned by `getState()` on `asyncDebounce`
 * and `asyncThrottle` (`useSyncExternalStore`-compatible).
 */
export interface AsyncExecutionState {
  /** Whether a call is queued (timer waiting), retrying, or currently running */
  readonly pending: boolean;
  /** Whether at least one async execution (including retry backoff) is active */
  readonly running: boolean;
  /** Total number of started logical executions of `fn` (excluding retry re-attempts) */
  readonly executionCount: number;
  /** Total number of non-abort failures (after retries are exhausted or declined) */
  readonly errorCount: number;
  /** Most recent non-abort error; cleared to `undefined` on the next successful execution */
  readonly lastError: unknown;
  /** Timestamp (`Date.now()`) when the most recent execution started, or `undefined` before first run */
  readonly lastExecutionTime: number | undefined;
}

/**
 * Options for asyncDebounce function
 */
export interface AsyncDebounceOptions<TArgs extends unknown[] = any[], TResult = any> {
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
   *   both edges disabled) resolve with `undefined`. That `undefined` is not reflected in the
   *   `Promise<TResult>` return type, so check for it.
   */
  onAbort?: 'reject' | 'ignore';
  /** Callback invoked when an execution resolves successfully (not called for aborted calls) */
  onSuccess?: (result: TResult, ...args: UninferredArgs<TArgs>) => void;
  /**
   * Callback invoked when an execution fails with a non-abort error (after retries are exhausted).
   * The call's promise still rejects; when `onError` returns normally that rejection is marked as
   * handled, so unawaited calls do not raise `unhandledRejection` (awaiting callers still get it).
   * If it throws, the thrown error becomes the promise rejection.
   */
  onError?: (error: unknown, ...args: UninferredArgs<TArgs>) => void;
  /** Retry configuration for non-abort failures (AbortSignal-aware; never retries after abort/cancel) */
  retry?: number | RetryOptions;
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
  /** Return a referentially stable state snapshot (`useSyncExternalStore`-compatible) */
  getState(): AsyncExecutionState;
  /** Subscribe to state changes; returns an unsubscribe function */
  subscribe(listener: () => void): () => void;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
}

/**
 * Options for asyncThrottle function
 */
export interface AsyncThrottleOptions<TArgs extends unknown[] = any[], TResult = any> {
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
   *   both edges disabled) resolve with `undefined`. That `undefined` is not reflected in the
   *   `Promise<TResult>` return type, so check for it.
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
  /** Callback invoked when an execution resolves successfully (not called for aborted calls) */
  onSuccess?: (result: TResult, ...args: UninferredArgs<TArgs>) => void;
  /**
   * Callback invoked when an execution fails with a non-abort error (after retries are exhausted).
   * The call's promise still rejects; when `onError` returns normally that rejection is marked as
   * handled, so unawaited calls do not raise `unhandledRejection` (awaiting callers still get it).
   * If it throws, the thrown error becomes the promise rejection.
   */
  onError?: (error: unknown, ...args: UninferredArgs<TArgs>) => void;
  /** Retry configuration for non-abort failures (AbortSignal-aware; never retries after abort/cancel) */
  retry?: number | RetryOptions;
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
  /** Return a referentially stable state snapshot (`useSyncExternalStore`-compatible) */
  getState(): AsyncExecutionState;
  /** Subscribe to state changes; returns an unsubscribe function */
  subscribe(listener: () => void): () => void;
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
   * Eviction is bounded: keys that `func` adds synchronously while being flushed are trimmed by one
   * more pass before the new key is added, so the map can exceed the limit only by keys that second
   * pass's flushes create in turn (never an endless loop).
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
 * Options for `batchDebounce`
 */
export interface BatchDebounceOptions<TItem = any, TResult = any> {
  /** Maximum number of items buffered before flushing immediately (min 1; default: unbounded) */
  maxSize?: number;
  /** Maximum time (ms) items may wait before flushing during continuous bursts */
  maxWait?: number;
  /** Optional AbortSignal to discard queued items and cancel pending timers */
  signal?: AbortSignal;
  /** Callback invoked when a batch flushes successfully */
  onSuccess?: (result: TResult, items: TItem[]) => void;
  /**
   * Callback invoked when `fn` throws synchronously (the flush then returns `undefined`). Runs
   * synchronously: if it throws, the error propagates to the caller of the flush (or is thrown
   * from the timer callback).
   */
  onError?: (error: unknown, items: TItem[]) => void;
}

/**
 * Return type for `batchDebounce`
 */
export interface BatchDebouncedFunction<TItem, TResult = void> extends SymbolDisposable {
  /** Enqueue an item; returns the flush result when `maxSize` triggers an immediate flush, else `undefined` */
  (item: TItem): TResult | undefined;
  /** Immediately flush queued items (returns `undefined` when the buffer is empty) */
  flush(): TResult | undefined;
  /** Discard queued items and cancel pending timers */
  cancel(): void;
  /** Check whether items are currently queued in the buffer */
  pending(): boolean;
  /** Alias of `pending()`; consistent across every utility. */
  isPending(): boolean;
  /** Number of items currently queued in the buffer */
  size(): number;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
}

/**
 * Options for `asyncBatchDebounce`
 */
export interface AsyncBatchDebounceOptions<TItem = any, TResult = any> {
  /** Maximum number of items buffered before flushing immediately (min 1; default: unbounded) */
  maxSize?: number;
  /** Maximum time (ms) items may wait before flushing during continuous bursts */
  maxWait?: number;
  /** Optional external AbortSignal to cancel queued batches and abort in-flight flushes */
  signal?: AbortSignal;
  /**
   * Behavior for promises of items whose batch is cancelled/aborted or called after abort.
   * - `'reject'` (default): rejects with an `AbortError` (pre-attaching a noop catch so unawaited
   *   calls never trigger unhandled-rejection crashes).
   * - `'ignore'`: resolves with `undefined` instead of rejecting with an `AbortError`.
   */
  onAbort?: 'reject' | 'ignore';
  /** Callback invoked when a batch resolves successfully (not called for aborted batches) */
  onSuccess?: (result: TResult, items: TItem[]) => void;
  /**
   * Callback invoked when a batch fails with a non-abort error. The batch promise still rejects;
   * when `onError` returns normally that rejection is marked as handled (no `unhandledRejection`
   * for unawaited calls). If it throws, the thrown error becomes the batch promise rejection.
   */
  onError?: (error: unknown, items: TItem[]) => void;
}

/**
 * Return type for `asyncBatchDebounce`
 */
export interface AsyncBatchDebouncedFunction<TItem, TResult> extends SymbolDisposable {
  /** Enqueue an item and return a promise resolving to its batch result (`undefined` if aborted with `onAbort: 'ignore'`) */
  (item: TItem): Promise<TResult | undefined>;
  /** Immediately flush queued items (or await the active in-flight batch if empty); resolves `undefined` when idle/empty/aborted */
  flush(): Promise<TResult | undefined>;
  /** Cancel queued items and abort all in-flight batches */
  cancel(reason?: unknown): void;
  /** Check whether items are currently queued or a batch flush is in-flight */
  pending(): boolean;
  /** Alias of `pending()`; consistent across every utility. */
  isPending(): boolean;
  /** Number of items currently queued in the buffer (excludes in-flight batches) */
  size(): number;
  /** Cancel pending work and detach any external AbortSignal listener */
  dispose(): void;
}

/**
 * Options for `rateLimit`
 */
export interface RateLimitOptions<TArgs extends unknown[] = any[]> {
  /**
   * Maximum units (executions, or `cost` units) allowed per window; `Infinity` = unlimited.
   * `0` or negative rejects every call (a kill switch, as in 1.7). Without `cost`, fractional
   * limits are floored (so `remaining()` stays an integer). A non-number or `NaN` (including a
   * missing `limit`) throws a `TypeError` (since 1.8.0).
   */
  limit: number;
  /**
   * Window length in milliseconds (a positive finite number). `0`, negative or `Infinity` means
   * calls are not limited (1.7 behaviour; a one-time warning is logged when `process.env.NODE_ENV`
   * is readable and not `"production"`). A non-number or `NaN`
   * (including a missing `window`) throws a `TypeError` (since 1.8.0).
   */
  window: number;
  /**
   * `'sliding'` (default): any `window`-ms span holds at most `limit` units.
   * `'fixed'`: the count resets `window` ms after the first execution of each window.
   */
  windowType?: 'sliding' | 'fixed';
  /**
   * Units a call consumes (default `1`): a finite number `>= 0`, or a function of the call's
   * arguments, e.g. estimated tokens for an LLM tokens-per-minute budget. A call whose cost
   * exceeds `limit` is rejected immediately (it could never fit).
   */
  cost?: number | ((...args: TArgs) => number);
  /**
   * Clock in milliseconds (default: `performance.now()`, falling back to `Date.now()`). Pass it
   * when tests use fake timers that fake `Date` but not `performance` (e.g. `now: () => Date.now()`),
   * or to drive the limiter from your own clock. A value that is not a finite number counts as
   * "no time passed" (the last finite value is reused). If the clock goes backwards, the window
   * restarts at the new time and keeps the units already used.
   */
  now?: () => number;
  /** Called with the call's arguments whenever a call is rejected */
  onReject?: (...args: TArgs) => void;
  /** Optional AbortSignal; once aborted, every call is rejected */
  signal?: AbortSignal;
}

/**
 * Return type for `rateLimit`
 */
export interface RateLimitedFunction<T extends (...args: any[]) => any> extends SymbolDisposable {
  /** Runs `func` and returns its result, or returns `undefined` (and calls `onReject`) when over the limit */
  (...args: Parameters<T>): ReturnType<T> | undefined;
  /** Units still available in the current window (`Infinity` when unlimited; `0` once `signal` aborted) */
  remaining(): number;
  /**
   * Whole milliseconds (rounded up) until a call costing `units` would be allowed (default: the numeric `cost`
   * option, else `1`): `0` = allowed now; `Infinity` when it can never fit (`units > limit`) or
   * the `signal` has aborted.
   */
  msUntilNextSlot(units?: number): number;
  /** Forget all recorded executions (the quota is fully available again) */
  reset(): void;
  /** Reset and detach any external AbortSignal listener */
  dispose(): void;
}

/**
 * Generic function type
 */
export type AnyFunction = (...args: any[]) => any;
