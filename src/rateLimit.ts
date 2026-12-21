import type { AnyFunction, RateLimitedFunction, RateLimitOptions } from './types';
import { attachDispose } from './utils';

/**
 * Creates a rate-limited function that runs `func` at most `limit` times per `window` ms and
 * **rejects** (skips) calls beyond that, unlike `throttle`, which delays/coalesces them.
 * Calls are never queued and no timers are created, so there is nothing to clean up besides
 * an optional `signal` listener.
 *
 * - `windowType: 'sliding'` (default): any `window`-ms span contains at most `limit` executions.
 * - `windowType: 'fixed'`: the counter resets `window` ms after the first execution of a window
 *   (bursts of up to `2 * limit` are possible across a window boundary).
 *
 * A rejected call returns `undefined` and invokes `onReject(...args)`. Use `.remaining()` and
 * `.msUntilNextSlot()` to show quota in a UI or back off before retrying.
 *
 * @param func - The function to rate-limit
 * @param options - `limit` (max executions per window) and `window` (ms) are required
 * @returns The rate-limited function
 *
 * @example
 * ```typescript
 * // Allow at most 5 LLM tool calls per 10 seconds; tell the agent when to retry.
 * const callTool = rateLimit(runTool, {
 *   limit: 5,
 *   window: 10_000,
 *   onReject: () => console.warn(`Rate limited, retry in ${callTool.msUntilNextSlot()} ms`)
 * });
 * ```
 */
export function rateLimit<T extends AnyFunction>(
  func: T,
  options: RateLimitOptions<Parameters<T>>
): RateLimitedFunction<T> {
  const { signal, onReject, windowType = 'sliding' } = options;
  const limit =
    options.limit === Infinity
      ? Infinity
      : Number.isFinite(options.limit)
        ? Math.max(0, Math.floor(options.limit))
        : 0;
  const windowMs =
    Number.isFinite(options.window) && options.window > 0 ? options.window : 0;
  const sliding = windowType !== 'fixed';

  // Sliding: start times of executions inside the current window (oldest first).
  let timestamps: number[] = [];
  // Fixed: start of the current window and executions counted in it.
  let windowStart: number | undefined;
  let windowCount = 0;

  function prune(now: number): void {
    if (sliding) {
      let drop = 0;
      while (drop < timestamps.length && now - timestamps[drop] >= windowMs) {
        drop += 1;
      }
      if (drop > 0) {
        timestamps = timestamps.slice(drop);
      }
    } else if (windowStart !== undefined && (now - windowStart >= windowMs || now < windowStart)) {
      windowStart = undefined;
      windowCount = 0;
    }
  }

  function used(): number {
    return sliding ? timestamps.length : windowCount;
  }

  function remaining(): number {
    if (limit === Infinity) return Infinity;
    prune(Date.now());
    return Math.max(0, limit - used());
  }

  function msUntilNextSlot(): number {
    if (limit === Infinity) return 0;
    const now = Date.now();
    prune(now);
    if (used() < limit) return 0;
    if (limit === 0) return Infinity;
    const start = sliding ? timestamps[0] : (windowStart as number);
    return Math.max(0, start + windowMs - now);
  }

  function reset(): void {
    timestamps = [];
    windowStart = undefined;
    windowCount = 0;
  }

  function dispose(): void {
    reset();
    if (signal) {
      signal.removeEventListener('abort', reset);
    }
  }

  if (signal && !signal.aborted) {
    signal.addEventListener('abort', reset, { once: true });
  }

  function limited(this: unknown, ...args: Parameters<T>): ReturnType<T> | undefined {
    if (signal?.aborted || limit <= 0) {
      onReject?.(...args);
      return undefined;
    }
    if (limit !== Infinity) {
      const now = Date.now();
      prune(now);
      if (used() >= limit) {
        onReject?.(...args);
        return undefined;
      }
      if (sliding) {
        timestamps.push(now);
      } else {
        if (windowStart === undefined) windowStart = now;
        windowCount += 1;
      }
    }
    return func.apply(this, args);
  }

  limited.remaining = remaining;
  limited.msUntilNextSlot = msUntilNextSlot;
  limited.reset = reset;
  limited.dispose = dispose;

  return attachDispose(limited as RateLimitedFunction<T>);
}
