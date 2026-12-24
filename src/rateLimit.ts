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

function assertNumber(name: string, value: unknown): asserts value is number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw new TypeError(`rateLimit: \`${name}\` must be a number, received ${String(value)}`);
  }
}

const warned = new Set<string>();

/**
 * Development-only, once per message: odd-but-accepted options keep their 1.7 behaviour.
 * Reads `process.env.NODE_ENV` literally so bundlers can replace it (`"production"` silences it).
 * Without a `process` global (plain browsers, the UMD bundle) nothing is logged.
 */
function warnOnce(message: string): void {
  if (warned.has(message)) return;
  warned.add(message);
  let env: string | undefined;
  try {
    env = process.env.NODE_ENV;
  } catch {
    return;
  }
  if (env === 'production' || typeof console === 'undefined') return;
  console.warn(`debounce-throttle-lite: ${message}`);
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
 * in a UI or back off before retrying. Time is measured with `performance.now()` when available
 * (pass `now` to use another clock, e.g. under fake timers that do not fake `performance`).
 *
 * @param func - The function to rate-limit
 * @param options - `limit` and `window` (ms) are required numbers. `limit: 0` (or negative) rejects
 *   every call; `limit: Infinity` allows every call. Without `cost`, a fractional `limit` is floored.
 *   A `window` that is `<= 0` or `Infinity` limits nothing (1.7 behaviour; a development warning is logged).
 * @returns The rate-limited function
 * @throws {TypeError} When `limit`/`window` are missing, not numbers or `NaN`, `cost` is negative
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
  assertNumber('limit', options.limit);
  assertNumber('window', options.window);
  if (options.now !== undefined && typeof options.now !== 'function') {
    throw new TypeError('rateLimit: `now` must be a function returning milliseconds');
  }
  const rawClock: () => number = options.now ?? monotonicNow;
  // A clock value that is not a finite number (e.g. `NaN` from a custom `now`) counts as "no time
  // passed" (the last finite value, or 0 before any), so it can never lock the limiter forever.
  let lastTime = 0;
  const clock = (): number => {
    const value = rawClock();
    if (typeof value === 'number' && Number.isFinite(value)) lastTime = value;
    return lastTime;
  };
  if (windowType !== 'sliding' && windowType !== 'fixed') {
    throw new TypeError(
      `rateLimit: \`windowType\` must be 'sliding' or 'fixed', received ${String(windowType)}`
    );
  }
  if (typeof cost !== 'function') {
    assertCost(cost);
  }
  // 1.7-compatible normalization: without `cost`, limits count calls and are floored.
  const rawLimit = options.limit;
  if (rawLimit < 0) warnOnce(`rateLimit limit ${rawLimit} is negative; every call is rejected.`);
  const limit =
    rawLimit === Infinity
      ? Infinity
      : Number.isFinite(rawLimit)
        ? Math.max(0, options.cost === undefined ? Math.floor(rawLimit) : rawLimit)
        : 0;
  const rawWindow = options.window;
  // As in 1.7: a window that is not a positive finite number (incl. Infinity) limits nothing.
  const windowMs = Number.isFinite(rawWindow) && rawWindow > 0 ? rawWindow : 0;
  if (windowMs === 0) {
    warnOnce(`rateLimit window ${rawWindow} is not a positive finite number; calls are not limited.`);
  }
  const sliding = windowType === 'sliding';
  const unlimited = limit === Infinity || windowMs === 0;
  const rejectAll = limit <= 0;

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
      // Clock moved backwards (Date.now fallback or a custom `now`): restart the window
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
    } else if (windowStart !== undefined) {
      if (now < windowStart) {
        // Clock moved backwards: restart the window at `now`, keeping the units already used
        // (as the sliding window does), so a rollback can never reset the quota.
        windowStart = now;
      } else if (now - windowStart >= windowMs) {
        windowStart = undefined;
        windowUnits = 0;
      }
    }
  }

  function used(): number {
    return sliding ? usedUnits : windowUnits;
  }

  function remaining(): number {
    if (signal?.aborted || rejectAll) return 0;
    if (limit === Infinity) return Infinity;
    if (windowMs === 0) return limit;
    prune(clock());
    return Math.max(0, limit - used());
  }

  function msUntilNextSlot(units: number = typeof cost === 'number' ? cost : 1): number {
    assertCost(units);
    if (signal?.aborted || rejectAll) return Infinity;
    if (unlimited) return 0;
    if (units > limit) return Infinity;
    const now = clock();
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
    // Rounding of fractional costs can leave a tiny rest: everything has expired after the last one
    return Math.max(0, Math.ceil(times[times.length - 1] + windowMs - now));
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
    // Validated for every call (also with `limit <= 0` / `Infinity`), as documented.
    const units = typeof cost === 'function' ? cost(...args) : cost;
    assertCost(units);
    if (rejectAll) {
      onReject?.(...args);
      return undefined;
    }
    if (!unlimited) {
      const time = clock();
      prune(time);
      if (units > limit || used() + units > limit) {
        onReject?.(...args);
        return undefined;
      }
      // Zero-cost calls change no accounting, so they are not recorded (keeps memory bounded).
      if (units > 0) {
        if (sliding) {
          times.push(time);
          costs.push(units);
          usedUnits += units;
        } else {
          if (windowStart === undefined) windowStart = time;
          windowUnits += units;
        }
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
