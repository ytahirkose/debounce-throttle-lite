import type { AnyFunction, KeyedDebouncedFunction, KeyedDebounceOptions } from './types';
import { attachDispose, normalizeDelay } from './utils';

interface KeyEntry<T extends AnyFunction> {
  timeoutId: ReturnType<typeof setTimeout> | undefined;
  lastCallTime: number | undefined;
  lastInvokeTime: number;
  lastArgs: Parameters<T> | undefined;
  lastThis: unknown;
  /** Result of this key's most recent invocation (results are never shared across keys). */
  result: ReturnType<T> | undefined;
}

/**
 * Creates a keyed debounced function maintaining an independent timer per key.
 * Keys are automatically removed from the internal `Map` once settled, cancelled, or flushed,
 * and optional `maxKeys` bounds memory by evicting the least-recently-called key; an evicted
 * key's pending trailing call is flushed (invoked immediately), never silently dropped.
 *
 * Return values are tracked per key: a call returns the result of the latest invocation for
 * *its own* key while that key is active (e.g. the leading-edge result), otherwise `undefined`.
 *
 * @param func - The function to debounce per key
 * @param wait - The number of milliseconds to delay per key
 * @param options - Configuration including required `getKey`, optional `maxKeys`, `leading`, `trailing`, `maxWait`, `signal`
 *
 * @example
 * ```typescript
 * // Autosave each document independently.
 * const save = keyedDebounce((doc: { id: string; body: string }) => api.save(doc), 1000, {
 *   getKey: (doc) => doc.id,
 *   maxKeys: 500
 * });
 * ```
 */
export function keyedDebounce<T extends AnyFunction, TKey = string>(
  func: T,
  wait: number,
  options: KeyedDebounceOptions<Parameters<T>, TKey>
): KeyedDebouncedFunction<T, TKey> {
  const normalizedWait = normalizeDelay(wait);
  const {
    getKey,
    maxKeys,
    leading = false,
    trailing = true,
    maxWait,
    signal
  } = options;

  const maxing = maxWait !== undefined && maxWait !== Infinity;
  const effectiveMaxWait = maxing
    ? Math.max(normalizeDelay(maxWait), normalizedWait)
    : 0;

  const hasMaxKeys = maxKeys !== undefined && maxKeys !== Infinity;
  const effectiveMaxKeys = hasMaxKeys
    ? Number.isFinite(maxKeys)
      ? Math.max(0, Math.floor(maxKeys))
      : 0
    : undefined;

  const entries = new Map<TKey, KeyEntry<T>>();

  function clearEntryTimer(entry: KeyEntry<T>): void {
    if (entry.timeoutId !== undefined) {
      clearTimeout(entry.timeoutId);
      entry.timeoutId = undefined;
    }
  }

  function invokeEntry(entry: KeyEntry<T>, time: number): ReturnType<T> | undefined {
    const args = entry.lastArgs!;
    const thisArg = entry.lastThis;
    entry.lastArgs = undefined;
    entry.lastThis = undefined;
    entry.lastInvokeTime = time;
    entry.result = func.apply(thisArg, args);
    return entry.result;
  }

  function remainingWait(entry: KeyEntry<T>, time: number): number {
    const timeSinceLastCall = time - (entry.lastCallTime ?? 0);
    const timeSinceLastInvoke = time - entry.lastInvokeTime;
    const timeWaiting = normalizedWait - timeSinceLastCall;

    return Math.max(
      0,
      maxing ? Math.min(timeWaiting, effectiveMaxWait - timeSinceLastInvoke) : timeWaiting
    );
  }

  function shouldInvoke(entry: KeyEntry<T>, time: number): boolean {
    if (entry.lastCallTime === undefined) {
      return true;
    }
    const timeSinceLastCall = time - entry.lastCallTime;
    const timeSinceLastInvoke = time - entry.lastInvokeTime;

    return (
      timeSinceLastCall >= normalizedWait ||
      timeSinceLastCall < 0 ||
      (maxing && timeSinceLastInvoke >= effectiveMaxWait)
    );
  }

  function trailingEdge(key: TKey, entry: KeyEntry<T>, time: number): ReturnType<T> | undefined {
    entry.timeoutId = undefined;
    entries.delete(key);

    if (trailing && entry.lastArgs !== undefined) {
      return invokeEntry(entry, time);
    }
    entry.lastArgs = undefined;
    entry.lastThis = undefined;
    return entry.result;
  }

  function timerExpired(key: TKey, entry: KeyEntry<T>): ReturnType<T> | undefined {
    if (entries.get(key) !== entry) {
      return undefined;
    }
    const time = Date.now();
    if (shouldInvoke(entry, time)) {
      const quietFor = time - (entry.lastCallTime ?? 0);
      if (leading && entry.lastArgs !== undefined && quietFor >= 0 && quietFor < normalizedWait) {
        // `maxWait` ran out in the middle of a burst. Keep the key until the burst is over:
        // without its entry, the next call would count as a new burst and run on the leading edge.
        entry.timeoutId = setTimeout(() => timerExpired(key, entry), normalizedWait - quietFor);
        return invokeEntry(entry, time);
      }
      return trailingEdge(key, entry, time);
    }
    entry.timeoutId = setTimeout(() => timerExpired(key, entry), remainingWait(entry, time));
    return undefined;
  }

  function leadingEdge(key: TKey, entry: KeyEntry<T>, time: number): ReturnType<T> | undefined {
    entry.lastInvokeTime = time;
    entry.timeoutId = setTimeout(() => timerExpired(key, entry), normalizedWait);
    return leading ? invokeEntry(entry, time) : entry.result;
  }

  // `arguments.length` (not `key !== undefined`) decides between "one key" and "all keys",
  // so `undefined` can itself be used as a key.
  function cancel(key?: TKey): void {
    if (arguments.length > 0) {
      const entry = entries.get(key as TKey);
      if (!entry) return;
      clearEntryTimer(entry);
      entries.delete(key as TKey);
      return;
    }

    for (const entry of entries.values()) {
      clearEntryTimer(entry);
    }
    entries.clear();
  }

  function flushKey(key: TKey): ReturnType<T> | undefined {
    const entry = entries.get(key);
    if (!entry) {
      return undefined;
    }
    clearEntryTimer(entry);
    return trailingEdge(key as TKey, entry, Date.now());
  }

  // True while `evictOldest` flushes: calls that `func` makes meanwhile add keys without evicting.
  let evicting = false;

  /**
   * Flushes and removes up to `count` least-recently-called keys. The count is fixed
   * up front, so a `func` that adds keys while being flushed cannot make eviction loop forever.
   */
  function evictOldest(count: number): void {
    evicting = true;
    try {
      for (let i = 0; i < count && entries.size > 0; i++) {
        const oldest = entries.keys().next().value as TKey;
        flushKey(oldest);
      }
    } finally {
      evicting = false;
    }
  }

  function flush(key?: TKey): ReturnType<T> | undefined {
    if (arguments.length > 0) {
      return flushKey(key as TKey);
    }

    let result: ReturnType<T> | undefined;
    const keys = Array.from(entries.keys());
    for (const k of keys) {
      result = flushKey(k);
    }
    return result;
  }

  function pending(key?: TKey): boolean {
    if (arguments.length > 0) {
      const entry = entries.get(key as TKey);
      return entry !== undefined && entry.timeoutId !== undefined;
    }
    return entries.size > 0;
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

  function debounced(this: unknown, ...args: Parameters<T>): ReturnType<T> | undefined {
    if (signal?.aborted) {
      cancel();
      return undefined;
    }

    if (!leading && !trailing) {
      return undefined;
    }

    const key = getKey(...args);
    let entry = entries.get(key);

    if (!entry && effectiveMaxKeys !== undefined) {
      if (effectiveMaxKeys <= 0) {
        return undefined;
      }
      // Keys that a flushed `func` adds are trimmed by one second pass; both passes have a fixed
      // count, and both run before this key is added (a throw or cancel() leaves nothing behind).
      for (let i = 0; i < 2 && !evicting && !entry && entries.size >= effectiveMaxKeys; i++) {
        // Evict the least-recently-called keys, flushing their pending trailing calls.
        evictOldest(entries.size - effectiveMaxKeys + 1);
        // A flushed `func` may have called this key itself: reuse that entry.
        entry = entries.get(key);
      }
      // A flushed `func` may have aborted the signal: nothing may be scheduled after that.
      // (Cast: TypeScript keeps the `false` it narrowed to before the flush.)
      if ((signal as AbortSignal | undefined)?.aborted) {
        return undefined;
      }
    }

    if (entry) {
      entries.delete(key);
      entries.set(key, entry);
    } else {
      entry = {
        timeoutId: undefined,
        lastCallTime: undefined,
        lastInvokeTime: 0,
        lastArgs: undefined,
        lastThis: undefined,
        result: undefined
      };
      entries.set(key, entry);
    }

    const time = Date.now();
    const isInvoking = shouldInvoke(entry, time);
    const willInvokeNow = isInvoking && (entry.timeoutId === undefined ? leading : maxing);

    // Avoid retaining args/this during a leading-only cooldown when they will never run.
    if (trailing || willInvokeNow) {
      entry.lastArgs = args;
      entry.lastThis = this;
    }
    entry.lastCallTime = time;

    if (isInvoking) {
      if (entry.timeoutId === undefined) {
        return leadingEdge(key, entry, time);
      }
      if (maxing) {
        clearTimeout(entry.timeoutId);
        entry.timeoutId = setTimeout(() => timerExpired(key, entry), normalizedWait);
        return invokeEntry(entry, time);
      }
    }

    if (entry.timeoutId === undefined) {
      entry.timeoutId = setTimeout(() => timerExpired(key, entry), normalizedWait);
    }

    return entry.result;
  }

  debounced.cancel = cancel;
  debounced.flush = flush;
  debounced.pending = pending;
  debounced.isPending = pending;
  debounced.dispose = dispose;
  Object.defineProperty(debounced, 'size', {
    get: () => entries.size
  });

  return attachDispose(debounced as KeyedDebouncedFunction<T, TKey>);
}
