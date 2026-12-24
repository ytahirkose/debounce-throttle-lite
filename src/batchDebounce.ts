import type {
  AsyncBatchDebouncedFunction,
  AsyncBatchDebounceOptions,
  BatchDebouncedFunction,
  BatchDebounceOptions
} from './types';
import {
  type Deferred,
  attachDispose,
  normalizeDelay,
  createDeferred,
  markRejectionHandled,
  settleAbortedDeferred,
  toAbortError
} from './utils';

interface InFlightBatch<TResult> {
  controller: AbortController;
  deferred: Deferred<TResult | undefined>;
}

function normalizeMaxSize(maxSize?: number): number {
  if (maxSize === undefined || maxSize === Infinity) {
    return Infinity;
  }
  return Number.isFinite(maxSize) ? Math.max(1, Math.floor(maxSize)) : 1;
}

/**
 * Creates a debounced batching function that collects rapid item bursts
 * (e.g. LLM token deltas, analytics events, WebSocket frames) and invokes `fn(items)`
 * once `maxSize` is reached or `wait` / `maxWait` milliseconds elapse.
 *
 * @param fn - Receives the buffered items (in call order)
 * @param wait - Milliseconds of inactivity before flushing
 * @param options - `maxSize`, `maxWait`, `signal`, `onSuccess`, `onError`
 * @returns A function enqueueing one item per call, plus `.flush()`, `.cancel()`, `.pending()`,
 *   `.isPending()`, `.size()`, `.dispose()`
 *
 * @example
 * ```typescript
 * // Render streamed LLM tokens in chunks instead of once per token.
 * const appendTokens = batchDebounce((tokens: string[]) => output.append(tokens.join('')), 16, { maxWait: 50 });
 * for await (const token of stream) appendTokens(token);
 * appendTokens.flush();
 * ```
 */
export function batchDebounce<TItem, TResult = void>(
  fn: (items: TItem[]) => TResult,
  wait: number,
  options: BatchDebounceOptions<TItem, TResult> = {}
): BatchDebouncedFunction<TItem, TResult> {
  const normalizedWait = normalizeDelay(wait);
  const { maxSize, maxWait, signal, onSuccess, onError } = options;

  const effectiveMaxSize = normalizeMaxSize(maxSize);
  const maxing = maxWait !== undefined && maxWait !== Infinity;
  const effectiveMaxWait = maxing
    ? Math.max(normalizeDelay(maxWait), normalizedWait)
    : 0;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let firstItemTime: number | undefined;
  let buffer: TItem[] = [];
  let lastThis: unknown;

  function clearTimer(): void {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
  }

  function nextDelay(now: number): number {
    if (!maxing || firstItemTime === undefined) {
      return normalizedWait;
    }
    return Math.max(0, Math.min(normalizedWait, effectiveMaxWait - (now - firstItemTime)));
  }

  function flush(): TResult | undefined {
    if (signal?.aborted) {
      cancel();
      return undefined;
    }
    if (buffer.length === 0) {
      clearTimer();
      firstItemTime = undefined;
      return undefined;
    }

    const items = buffer;
    const thisArg = lastThis;
    buffer = [];
    lastThis = undefined;
    firstItemTime = undefined;
    clearTimer();

    let result: TResult;
    try {
      result = fn.call(thisArg, items);
    } catch (err) {
      if (onError) {
        onError(err, items);
        return undefined;
      }
      throw err;
    }
    onSuccess?.(result, items);
    return result;
  }

  function timerExpired(): void {
    timeoutId = undefined;
    flush();
  }

  function cancel(): void {
    clearTimer();
    buffer = [];
    lastThis = undefined;
    firstItemTime = undefined;
  }

  const onSignalAbort = (): void => {
    cancel();
  };

  if (signal && !signal.aborted) {
    signal.addEventListener('abort', onSignalAbort, { once: true });
  }

  function dispose(): void {
    cancel();
    if (signal) {
      signal.removeEventListener('abort', onSignalAbort);
    }
  }

  function pending(): boolean {
    return buffer.length > 0;
  }

  function size(): number {
    return buffer.length;
  }

  function batched(this: unknown, item: TItem): TResult | undefined {
    if (signal?.aborted) {
      cancel();
      return undefined;
    }

    const now = Date.now();
    // (`now < firstItemTime`: the system clock moved back; restart the maxWait window)
    if (firstItemTime === undefined || now < firstItemTime) {
      firstItemTime = now;
    }

    buffer.push(item);
    lastThis = this;

    if (
      buffer.length >= effectiveMaxSize ||
      (maxing && now - firstItemTime >= effectiveMaxWait)
    ) {
      return flush();
    }

    clearTimer();
    timeoutId = setTimeout(timerExpired, nextDelay(now));
    return undefined;
  }

  batched.flush = flush;
  batched.cancel = cancel;
  batched.pending = pending;
  batched.isPending = pending;
  batched.size = size;
  batched.dispose = dispose;

  return attachDispose(batched);
}

/**
 * Creates an async debounced batching function that collects rapid item bursts
 * (e.g. LLM token deltas, analytics events, bulk API writes) and invokes
 * `fn(signal, items)` once `maxSize` is reached or `wait` / `maxWait` ms elapse.
 *
 * Distinct flushed batches run independently without aborting earlier batches so
 * no buffered items are lost; `.cancel()`, `.dispose()`, and external `signal`
 * abort both queued items and all in-flight batches.
 *
 * @param fn - Async function receiving `(signal, items)`
 * @param wait - Milliseconds of inactivity before flushing
 * @param options - `maxSize`, `maxWait`, `signal`, `onAbort`, `onSuccess`, `onError`
 * @returns A function returning a promise for the item's batch result, plus `.flush()`,
 *   `.cancel()`, `.pending()`, `.isPending()`, `.size()`, `.dispose()`
 *
 * @example
 * ```typescript
 * const embed = asyncBatchDebounce(
 *   (signal, texts: string[]) => embeddingsApi.create({ input: texts }, { signal }),
 *   20,
 *   { maxSize: 64 }
 * );
 * const [a, b] = await Promise.all([embed('hello'), embed('world')]); // one request
 * ```
 */
export function asyncBatchDebounce<TItem, TResult>(
  fn: (signal: AbortSignal, items: TItem[]) => Promise<TResult>,
  wait: number,
  options: AsyncBatchDebounceOptions<TItem, TResult> = {}
): AsyncBatchDebouncedFunction<TItem, TResult> {
  const normalizedWait = normalizeDelay(wait);
  const {
    maxSize,
    maxWait,
    signal,
    onAbort = 'reject',
    onSuccess,
    onError
  } = options;

  const effectiveMaxSize = normalizeMaxSize(maxSize);
  const maxing = maxWait !== undefined && maxWait !== Infinity;
  const effectiveMaxWait = maxing
    ? Math.max(normalizeDelay(maxWait), normalizedWait)
    : 0;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let firstItemTime: number | undefined;
  let buffer: TItem[] = [];
  let lastThis: unknown;
  let currentDeferred: Deferred<TResult | undefined> | undefined;
  const inFlight = new Set<InFlightBatch<TResult>>();

  function clearTimer(): void {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
  }

  function nextDelay(now: number): number {
    if (!maxing || firstItemTime === undefined) {
      return normalizedWait;
    }
    return Math.max(0, Math.min(normalizedWait, effectiveMaxWait - (now - firstItemTime)));
  }

  function latestInFlight(): InFlightBatch<TResult> | undefined {
    let latest: InFlightBatch<TResult> | undefined;
    for (const entry of inFlight) latest = entry;
    return latest;
  }

  function settleAborted(deferred: Deferred<TResult | undefined>, error: Error): void {
    settleAbortedDeferred(deferred, error, onAbort);
  }

  function flushBatch(): Promise<TResult | undefined> {
    const items = buffer;
    const thisArg = lastThis;
    const batchDeferred = currentDeferred!;
    buffer = [];
    lastThis = undefined;
    firstItemTime = undefined;
    currentDeferred = undefined;
    clearTimer();

    const controller = new AbortController();
    const entry: InFlightBatch<TResult> = {
      controller,
      deferred: batchDeferred
    };
    inFlight.add(entry);

    let work: Promise<TResult>;
    try {
      work = Promise.resolve(fn.call(thisArg, controller.signal, items));
    } catch (syncError) {
      work = Promise.reject(syncError);
    }

    work.then(
      (value) => {
        inFlight.delete(entry);
        if (entry.deferred.settled || controller.signal.aborted) {
          return;
        }
        try {
          onSuccess?.(value, items);
        } catch (cbErr) {
          entry.deferred.reject(cbErr);
          return;
        }
        entry.deferred.resolve(value);
      },
      (err) => {
        inFlight.delete(entry);
        if (entry.deferred.settled) {
          return;
        }
        if (controller.signal.aborted) {
          settleAborted(entry.deferred, toAbortError(controller.signal.reason, 'Aborted'));
          return;
        }
        // A throwing `onError` must not escape as an unhandled rejection / uncaught timer
        // exception; like a throwing `onSuccess`, its error becomes the promise rejection.
        // When `onError` handled the error (returned normally), the rejection is marked as
        // handled so fire-and-forget calls do not crash Node.js; awaiting callers still reject.
        let rejection: unknown = err;
        let handled = false;
        if (onError) {
          try {
            onError(err, items);
            handled = true;
          } catch (cbErr) {
            rejection = cbErr;
          }
        }
        if (handled) {
          markRejectionHandled(entry.deferred.promise);
        }
        entry.deferred.reject(rejection);
      }
    );

    return entry.deferred.promise;
  }

  function flush(): Promise<TResult | undefined> {
    if (signal?.aborted) {
      cancel(signal.reason);
      const aborted = createDeferred<TResult | undefined>();
      settleAborted(aborted, toAbortError(signal.reason, 'Aborted'));
      return aborted.promise;
    }
    if (buffer.length > 0) {
      return flushBatch();
    }
    const latest = latestInFlight();
    if (latest) {
      return latest.deferred.promise;
    }
    return Promise.resolve(undefined);
  }

  function timerExpired(): void {
    timeoutId = undefined;
    if (buffer.length > 0) {
      void flushBatch();
    }
  }

  function cancel(reason?: unknown): void {
    clearTimer();
    firstItemTime = undefined;
    lastThis = undefined;
    const abortError = toAbortError(reason, 'Cancelled');

    if (currentDeferred) {
      const queuedDeferred = currentDeferred;
      currentDeferred = undefined;
      buffer = [];
      settleAborted(queuedDeferred, abortError);
    } else {
      buffer = [];
    }

    const running = Array.from(inFlight);
    inFlight.clear();
    for (const current of running) {
      if (!current.controller.signal.aborted) {
        current.controller.abort(abortError);
      }
      settleAborted(current.deferred, abortError);
    }
  }

  const onSignalAbort = (): void => {
    cancel(signal?.reason);
  };

  if (signal && !signal.aborted) {
    signal.addEventListener('abort', onSignalAbort, { once: true });
  }

  function dispose(): void {
    cancel();
    if (signal) {
      signal.removeEventListener('abort', onSignalAbort);
    }
  }

  function pending(): boolean {
    return buffer.length > 0 || inFlight.size > 0;
  }

  function size(): number {
    return buffer.length;
  }

  function batched(this: unknown, item: TItem): Promise<TResult | undefined> {
    if (signal?.aborted) {
      cancel(signal.reason);
      const aborted = createDeferred<TResult | undefined>();
      settleAborted(aborted, toAbortError(signal.reason, 'Aborted'));
      return aborted.promise;
    }

    const now = Date.now();
    // (`now < firstItemTime`: the system clock moved back; restart the maxWait window)
    if (firstItemTime === undefined || now < firstItemTime) {
      firstItemTime = now;
    }
    if (!currentDeferred) {
      currentDeferred = createDeferred<TResult | undefined>();
    }

    buffer.push(item);
    lastThis = this;

    if (
      buffer.length >= effectiveMaxSize ||
      (maxing && now - firstItemTime >= effectiveMaxWait)
    ) {
      return flushBatch();
    }

    clearTimer();
    timeoutId = setTimeout(timerExpired, nextDelay(now));
    return currentDeferred.promise;
  }

  batched.flush = flush;
  batched.cancel = cancel;
  batched.pending = pending;
  batched.isPending = pending;
  batched.size = size;
  batched.dispose = dispose;

  return attachDispose(batched);
}
