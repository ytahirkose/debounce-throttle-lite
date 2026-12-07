import type { AnyFunction, KeyedDebouncedFunction, KeyedDebounceOptions } from './types';
import { attachDispose } from './utils';

interface KeyEntry<T extends AnyFunction> {
  timeoutId: ReturnType<typeof setTimeout> | undefined;
  lastCallTime: number | undefined;
  lastInvokeTime: number;
  lastArgs: Parameters<T> | undefined;
  lastThis: unknown;
}

/**
 * Creates a keyed debounced function maintaining an independent timer per key.
 * Keys are automatically removed from the internal `Map` once settled, cancelled, or flushed,
 * and optional `maxKeys` bounds memory by evicting the oldest active key.
 *
 * @param func - The function to debounce per key
 * @param wait - The number of milliseconds to delay per key
 * @param options - Configuration including required `getKey`, optional `maxKeys`, `leading`, `trailing`, `maxWait`, `signal`
 */
export function keyedDebounce<T extends AnyFunction, TKey = string>(
  func: T,
  wait: number,
  options: KeyedDebounceOptions<Parameters<T>, TKey>
): KeyedDebouncedFunction<T, TKey> {
  const normalizedWait = Number.isFinite(wait) ? Math.max(0, wait) : 0;
  const {
    getKey,
    maxKeys,
    leading = false,
    trailing = true,
    maxWait,
    signal
  } = options;

  const maxing = maxWait !== undefined;
  const effectiveMaxWait = maxing
    ? Math.max(Number.isFinite(maxWait) ? maxWait : 0, normalizedWait)
    : 0;

  const entries = new Map<TKey, KeyEntry<T>>();
  let lastResult: ReturnType<T> | undefined;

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
    lastResult = func.apply(thisArg, args);
    return lastResult;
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
    return lastResult;
  }

  function timerExpired(key: TKey, entry: KeyEntry<T>): ReturnType<T> | undefined {
    if (entries.get(key) !== entry) {
      return undefined;
    }
    const time = Date.now();
    if (shouldInvoke(entry, time)) {
      return trailingEdge(key, entry, time);
    }
    entry.timeoutId = setTimeout(() => timerExpired(key, entry), remainingWait(entry, time));
    return undefined;
  }

  function leadingEdge(key: TKey, entry: KeyEntry<T>, time: number): ReturnType<T> | undefined {
    entry.lastInvokeTime = time;
    entry.timeoutId = setTimeout(() => timerExpired(key, entry), normalizedWait);
    return leading ? invokeEntry(entry, time) : lastResult;
  }

  function cancel(key?: TKey): void {
    if (key !== undefined) {
      const entry = entries.get(key);
      if (!entry) return;
      clearEntryTimer(entry);
      entries.delete(key);
      return;
    }

    for (const entry of entries.values()) {
      clearEntryTimer(entry);
    }
    entries.clear();
  }

  function flush(key?: TKey): ReturnType<T> | undefined {
    if (key !== undefined) {
      const entry = entries.get(key);
      if (!entry) {
        return lastResult;
      }
      clearEntryTimer(entry);
      return trailingEdge(key, entry, Date.now());
    }

    const keys = Array.from(entries.keys());
    for (const k of keys) {
      flush(k);
    }
    return lastResult;
  }

  function pending(key?: TKey): boolean {
    if (key !== undefined) {
      const entry = entries.get(key);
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
      return lastResult;
    }

    const key = getKey(...args);
    let entry = entries.get(key);

    if (entry) {
      entries.delete(key);
      entries.set(key, entry);
    } else {
      if (maxKeys !== undefined) {
        if (maxKeys <= 0) {
          return lastResult;
        }
        while (entries.size >= maxKeys) {
          const oldestKey = entries.keys().next().value as TKey;
          const oldestEntry = entries.get(oldestKey);
          if (oldestEntry) {
            clearEntryTimer(oldestEntry);
          }
          entries.delete(oldestKey);
        }
      }
      entry = {
        timeoutId: undefined,
        lastCallTime: undefined,
        lastInvokeTime: 0,
        lastArgs: undefined,
        lastThis: undefined
      };
      entries.set(key, entry);
    }

    const time = Date.now();
    const isInvoking = shouldInvoke(entry, time);

    entry.lastArgs = args;
    entry.lastThis = this;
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

    return lastResult;
  }

  debounced.cancel = cancel;
  debounced.flush = flush;
  debounced.pending = pending;
  debounced.dispose = dispose;
  Object.defineProperty(debounced, 'size', {
    get: () => entries.size
  });

  return attachDispose(debounced as KeyedDebouncedFunction<T, TKey>);
}
