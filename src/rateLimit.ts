import type { AnyFunction, RateLimitedFunction, RateLimitOptions } from './types';
import { attachDispose } from './utils';

/** Compact the sliding-window queue once this many expired slots accumulated (and >= half). */
const COMPACT_THRESHOLD = 1024;

/**
 * Monotonic clock when available (`performance.now()`), so changing the system clock (NTP,
 * manual changes) can neither lock the limiter nor reset it early. Falls back to `Date.now()`
 * in runtimes without `performance`.
 */
function monotonicNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function assertPositive(name: string, value: unknown): asserts value is number {
  if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) {
    throw new TypeError(
      `rateLimit: \`${name}\` must be a positive number (or Infinity), received ${String(value)}`
    );
  }
}

function assertCost(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(
      `rateLimit: \`cost\` must be a finite number >= 0, received ${String(value)}`
    );
  }
}

/**
 * Creates a rate-limited function that runs `func` at most `limit` times (or `limit` cost units)
 * per `window` ms and **rejects** (skips) calls beyond that, unlike `throttle`, which
 * delays/coalesces them. Calls are never queued and no timers are created, so there is nothing
 * to clean up besides an optional `signal` listener.
 *
 * - `windowType: 'sliding'` (default): any `window`-ms span contains at most `limit` units.
 * - `windowType: 'fixed'`: the counter resets `window` ms after the first execution of a window
 *   (bursts of up to `2 * limit` are possible across a window boundary).
 * - `cost` (default `1`): units a call consumes, e.g. estimated LLM tokens for a tokens-per-minute
 *   budget. A call whose cost exceeds `limit` can never run and is rejected immediately.
 *
 * A rejected call returns `undefined` and invokes `onReject(...args)`. A call that runs consumes
 * its units even if `func` throws. Use `.remaining()` and `.msUntilNextSlot(units?)` to show quota
 * in a UI or back off before retrying. Time is measured with `performance.now()` when available.
 *
 * @param func - The function to rate-limit
 * @param options - `limit` (> 0, or `Infinity`) and `window` (ms, > 0) are required
 * @returns The rate-limited function
 * @throws {TypeError} When `limit`/`window` are missing, non-positive or `NaN`, `cost` is negative
 *   or not finite, or `windowType` is unknown. A `cost` function returning such a value makes that
 *   call throw a `TypeError` (no units are consumed).
 *
 * @example
 * ```typescript
 * // Allow at most 5 LLM tool calls per 10 seconds; tell the agent when to retry.
 * const callTool = rateLimit(runTool, {
 *   limit: 5,
 *   window: 10_000,
 *   onReject: () => console.warn(`Rate limited, retry in ${callTool.msUntilNextSlot()} ms`)
 * });
 *
 * // Tokens-per-minute budget.
 * const complete = rateLimit(callModel, {
 *   limit: 90_000,
 *   window: 60_000,
 *   cost: (prompt: string) => Math.ceil(prompt.length / 4)
 * });
 * ```
 */
export function rateLimit<T extends AnyFunction>(
  func: T,
  options: RateLimitOptions<Parameters<T>>
): RateLimitedFunction<T> {
  if (typeof options !== 'object' || options === null) {
    throw new TypeError('rateLimit: an options object `{ limit, window }` is required');
  }
  const { signal, onReject, windowType = 'sliding', cost = 1 } = options;
  assertPositive('limit', options.limit);
  assertPositive('window', options.window);
  if (windowType !== 'sliding' && windowType !== 'fixed') {
    throw new TypeError(
      `rateLimit: \`windowType\` must be 'sliding' or 'fixed', received ${String(windowType)}`
    );
  }
  if (typeof cost !== 'function') {
    assertCost(cost);
  }
  const limit = options.limit;
  const windowMs = options.window;
  const sliding = windowType === 'sliding';
  const unlimited = limit === Infinity;

  // Sliding: start times and costs of executions inside the current window (oldest at `head`).
  let times: number[] = [];
  let costs: number[] = [];
  let head = 0;
  let usedUnits = 0;
  // Fixed: start of the current window and units consumed in it.
  let windowStart: number | undefined;
  let windowUnits = 0;

  function resetSliding(): void {
    times = [];
    costs = [];
    head = 0;
    usedUnits = 0;
  }

  function prune(now: number): void {
    if (sliding) {
      // Clock moved backwards (only possible with the Date.now fallback): restart the window
      // from `now`, keeping the units already used.
      if (times.length > head && times[times.length - 1] > now) {
        for (let i = head; i < times.length; i++) {
          if (times[i] > now) times[i] = now;
        }
      }
      while (head < times.length && now - times[head] >= windowMs) {
        usedUnits -= costs[head];
        head += 1;
      }
      if (head === times.length) {
        if (head > 0) resetSliding();
      } else if (head > COMPACT_THRESHOLD && head * 2 > times.length) {
        times = times.slice(head);
        costs = costs.slice(head);
        head = 0;
      }
    } else if (windowStart !== undefined && (now - windowStart >= windowMs || now < windowStart)) {
      windowStart = undefined;
      windowUnits = 0;
    }
  }

  function used(): number {
    return sliding ? usedUnits : windowUnits;
  }

  function remaining(): number {
    if (signal?.aborted) return 0;
    if (unlimited) return Infinity;
    prune(monotonicNow());
    return Math.max(0, limit - used());
  }

  function msUntilNextSlot(units: number = typeof cost === 'number' ? cost : 1): number {
    assertCost(units);
    if (signal?.aborted) return Infinity;
    if (unlimited) return 0;
    if (units > limit) return Infinity;
    const now = monotonicNow();
    prune(now);
    if (used() + units <= limit) return 0;
    if (!sliding) {
      return Math.max(0, Math.ceil((windowStart as number) + windowMs - now));
    }
    // Walk the oldest executions until enough units expire.
    let freed = 0;
    for (let i = head; i < times.length; i++) {
      freed += costs[i];
      if (usedUnits - freed + units <= limit) {
        return Math.max(0, Math.ceil(times[i] + windowMs - now));
      }
    }
    return Infinity;
  }

  function reset(): void {
    resetSliding();
    windowStart = undefined;
    windowUnits = 0;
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
    if (signal?.aborted) {
      onReject?.(...args);
      return undefined;
    }
    if (!unlimited) {
      const units = typeof cost === 'function' ? cost(...args) : cost;
      assertCost(units);
      const now = monotonicNow();
      prune(now);
      if (units > limit || used() + units > limit) {
        onReject?.(...args);
        return undefined;
      }
      if (sliding) {
        times.push(now);
        costs.push(units);
        usedUnits += units;
      } else {
        if (windowStart === undefined) windowStart = now;
        windowUnits += units;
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
