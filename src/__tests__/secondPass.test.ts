// Regression tests for the 1.8.0 second review pass.
import { asyncBatchDebounce, asyncDebounce, asyncThrottle, rateLimit, throttle } from '../index';

/** Lets pending promise reactions and Node's unhandled-rejection detection run. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('onError marks fire-and-forget rejections as handled (B2)', () => {
  let unhandled: unknown[];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };

  beforeEach(() => {
    unhandled = [];
    process.on('unhandledRejection', onUnhandled);
  });

  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
  });

  const failing = async (): Promise<never> => {
    throw new Error('network');
  };

  it('asyncDebounce / asyncThrottle / asyncBatchDebounce: no unhandled rejection with onError', async () => {
    const seen: string[] = [];
    const onError = (e: unknown): void => {
      seen.push((e as Error).message);
    };
    const d = asyncDebounce(failing, 0, { onError });
    const t = asyncThrottle(failing, 0, { onError });
    const b = asyncBatchDebounce(failing, 0, { onError });
    void d();
    void t();
    void b('item');
    await new Promise((r) => setTimeout(r, 10));
    await settle();
    expect(seen).toEqual(expect.arrayContaining(['network', 'network', 'network']));
    expect(unhandled).toEqual([]);
  });

  it('awaiting callers still receive the error', async () => {
    const d = asyncDebounce(failing, 0, { onError: () => undefined });
    const b = asyncBatchDebounce(failing, 0, { onError: () => undefined });
    await expect(d()).rejects.toThrow('network');
    await expect(b(1)).rejects.toThrow('network');
  });

  // The opposite direction (still unhandled WITHOUT onError, or when onError throws) cannot be
  // observed inside Jest, which turns unhandled rejections into test failures; it is asserted
  // against the built package in plain Node by scripts/smoke-dist.mjs.
});

describe('rateLimit (1.8.0)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000_000);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('throws a TypeError only for non-number / NaN limit or window and bad cost/windowType/now', () => {
    const fn = (): void => undefined;
    const bad: unknown[] = [
      {},
      { window: 1000 },
      { limit: 1 },
      { limit: NaN, window: 1000 },
      { limit: 1, window: NaN },
      { limit: '5', window: 1000 },
      { limit: 1, window: '1000' },
      { limit: 1, window: 1000, cost: -1 },
      { limit: 1, window: 1000, cost: NaN },
      { limit: 1, window: 1000, cost: Infinity },
      { limit: 1, window: 1000, windowType: 'rolling' },
      { limit: 1, window: 1000, now: 5 }
    ];
    for (const options of bad) {
      expect(() => rateLimit(fn, options as never)).toThrow(TypeError);
    }
    expect(() => rateLimit(fn, undefined as never)).toThrow(TypeError);
    expect(() => rateLimit(fn, { limit: Infinity, window: 1000 })).not.toThrow();
    expect(() => rateLimit(fn, { limit: 5, window: Infinity })).not.toThrow();
  });

  it('window: Infinity limits nothing, as in 1.7 (E)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      let runs = 0;
      const limited = rateLimit(() => (runs += 1), { limit: 2, window: Infinity });
      for (let i = 0; i < 10; i++) limited();
      expect(runs).toBe(10);
      expect(limited.remaining()).toBe(2);
      expect(limited.msUntilNextSlot()).toBe(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('validates a cost function on every call, also with limit <= 0 or Infinity (H)', () => {
    const bad = (): number => -1;
    expect(() => rateLimit(() => 1, { limit: 0, window: 1000, cost: bad })()).toThrow(TypeError);
    expect(() => rateLimit(() => 1, { limit: Infinity, window: 1000, cost: bad })()).toThrow(
      TypeError
    );
    const aborted = new AbortController();
    aborted.abort();
    // An aborted signal rejects before anything else runs.
    expect(
      rateLimit(() => 1, { limit: 1, window: 1000, cost: bad, signal: aborted.signal })()
    ).toBeUndefined();
  });

  it('the development warning reads process.env.NODE_ENV (silent for production) (F)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const previous = process.env.NODE_ENV;
    let messages: string[] = [];
    try {
      process.env.NODE_ENV = 'production';
      rateLimit(() => 0, { limit: 1, window: -101 });
      process.env.NODE_ENV = 'development';
      rateLimit(() => 0, { limit: 1, window: -102 });
      messages = warn.mock.calls.map((c) => String(c[0]));
    } finally {
      process.env.NODE_ENV = previous;
      warn.mockRestore();
    }
    expect(messages.some((m) => m.includes('-101'))).toBe(false);
    expect(messages.some((m) => m.includes('-102'))).toBe(true);
  });

  it('keeps 1.7 semantics for limit 0 / negative (reject all) and window <= 0 (unlimited, dev warning once)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      let runs = 0;
      const fn = (): void => {
        runs += 1;
      };
      const zero = rateLimit(fn, { limit: 0, window: 1000 });
      const negative = rateLimit(fn, { limit: -1, window: 1000 });
      zero();
      negative();
      expect(runs).toBe(0);
      expect(zero.remaining()).toBe(0);
      expect(negative.msUntilNextSlot()).toBe(Infinity);

      const noWindow = rateLimit(fn, { limit: 1, window: 0 });
      rateLimit(fn, { limit: 1, window: 0 });
      for (let i = 0; i < 5; i++) noWindow();
      expect(runs).toBe(5);
      expect(noWindow.remaining()).toBe(1);
      const windowWarnings = warn.mock.calls.filter((c) => String(c[0]).includes('window 0'));
      expect(windowWarnings).toHaveLength(1);

      const previous = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        rateLimit(fn, { limit: 1, window: -77 });
      } finally {
        process.env.NODE_ENV = previous;
      }
      expect(warn.mock.calls.some((c) => String(c[0]).includes('-77'))).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it('floors fractional limits without cost (integer remaining), keeps them with cost (#8)', () => {
    let runs = 0;
    const counted = rateLimit(() => (runs += 1), { limit: 2.5, window: 1000 });
    expect(counted.remaining()).toBe(2);
    counted();
    counted();
    counted();
    expect(runs).toBe(2);
    expect(counted.remaining()).toBe(0);

    const weighted = rateLimit(() => undefined, { limit: 2.5, window: 1000, cost: 0.5 });
    expect(weighted.remaining()).toBe(2.5);
    weighted();
    expect(weighted.remaining()).toBe(2);
  });

  it('uses an injected `now` clock instead of performance.now (#3)', () => {
    let t = 0;
    const perf = jest.spyOn(performance, 'now');
    const limited = rateLimit(() => 'ok', { limit: 1, window: 100, now: () => t });
    expect(limited()).toBe('ok');
    expect(limited()).toBeUndefined();
    t = 40;
    expect(limited.msUntilNextSlot()).toBe(60);
    t = 100;
    expect(limited()).toBe('ok');
    expect(perf).not.toHaveBeenCalled();
    perf.mockRestore();
  });

  it('does not record zero-cost calls (#2)', () => {
    let t = 0;
    const limited = rateLimit((units: number) => `ran ${units}`, {
      limit: 1,
      window: 1e12,
      cost: (units: number) => units,
      now: () => t
    });
    const push = jest.spyOn(Array.prototype, 'push');
    let pushes = 0;
    try {
      for (let i = 0; i < 10_000; i++) {
        t += 1;
        limited(0);
      }
      pushes = push.mock.calls.length;
    } finally {
      push.mockRestore();
    }
    expect(pushes).toBe(0);
    expect(limited.remaining()).toBe(1);
    expect(limited(1)).toBe('ran 1');
    expect(limited.remaining()).toBe(0);
    expect(limited(1)).toBeUndefined();
    expect(limited(0)).toBe('ran 0');
  });

  it('compacts the sliding queue under sustained saturating load (#6)', () => {
    let t = 0;
    const limit = 5000;
    const limited = rateLimit(() => undefined, { limit, window: 1000, now: () => t });
    const slice = jest.spyOn(Array.prototype, 'slice');
    let compactions = 0;
    let largest = 0;
    try {
      for (let ms = 0; ms < 5000; ms++) {
        t = ms;
        for (let k = 0; k < 10; k++) limited();
      }
      for (const [i, call] of slice.mock.calls.entries()) {
        if (typeof call[0] === 'number' && call[0] > 0) {
          compactions += 1;
          largest = Math.max(largest, (slice.mock.contexts[i] as unknown[]).length);
        }
      }
    } finally {
      slice.mockRestore();
    }
    // Without compaction the queue would grow to ~25k entries and never be sliced.
    expect(compactions).toBeGreaterThan(0);
    expect(largest).toBeLessThanOrEqual(2 * limit + 1100);
  });

  it('remaining() is 0 and msUntilNextSlot() is Infinity once the signal aborted (B5)', () => {
    const controller = new AbortController();
    const limited = rateLimit(() => 'ok', { limit: 2, window: 1000, signal: controller.signal });
    controller.abort();
    expect(limited()).toBeUndefined();
    expect(limited.remaining()).toBe(0);
    expect(limited.msUntilNextSlot()).toBe(Infinity);
  });

  it('uses a monotonic clock: setting the wall clock back does not lock the limiter (B3)', () => {
    const fn = jest.fn();
    const limited = rateLimit(fn, { limit: 1, window: 1000 });
    limited();
    jest.setSystemTime(1_000_000 - 3_600_000); // wall clock set back one hour
    jest.advanceTimersByTime(1000);
    expect(limited.msUntilNextSlot()).toBe(0);
    limited();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('falls back to Date.now and still recovers when the wall clock goes back', () => {
    const realPerformance = globalThis.performance;
    // Simulate a runtime without `performance.now`.
    Object.defineProperty(globalThis, 'performance', { value: undefined, configurable: true });
    try {
      const fn = jest.fn();
      const sliding = rateLimit(fn, { limit: 1, window: 1000 });
      const fixed = rateLimit(fn, { limit: 1, window: 1000, windowType: 'fixed' });
      sliding();
      fixed();
      jest.setSystemTime(1_000_000 - 3_600_000);
      // The jump is noticed on the next check; both windows restart from the new time and keep
      // the units already used (1.8.1: the fixed window no longer resets on a rollback).
      expect(sliding.remaining()).toBe(0);
      fixed();
      expect(fn).toHaveBeenCalledTimes(2);
      jest.advanceTimersByTime(1000);
      sliding();
      fixed();
      expect(fn).toHaveBeenCalledTimes(4);
    } finally {
      Object.defineProperty(globalThis, 'performance', { value: realPerformance, configurable: true });
    }
  });

  it('sliding window stays O(1) amortized: 300k calls at limit 50k (B4)', () => {
    let executed = 0;
    const limited = rateLimit(() => {
      executed += 1;
    }, { limit: 50_000, window: 50_000 });
    const started = Date.now();
    for (let i = 0; i < 300_000; i++) {
      jest.advanceTimersByTime(1);
      limited();
    }
    // One call per ms with a 50 000-per-50 000 ms quota: every call fits.
    expect(executed).toBe(300_000);
    expect(limited.remaining()).toBe(0);
    expect(Date.now() - started).toBe(300_000);
  });

  it('sliding decisions match a naive reference implementation (seeded random schedule)', () => {
    let seed = 42;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let run = 0; run < 50; run++) {
      const limit = 1 + Math.floor(random() * 8);
      const windowMs = 10 + Math.floor(random() * 200);
      const limited = rateLimit((x: number) => x, { limit, window: windowMs, cost: (x: number) => x });
      const accepted: Array<{ t: number; c: number }> = [];
      let t = 0;
      for (let i = 0; i < 200; i++) {
        const dt = Math.floor(random() * 40);
        jest.advanceTimersByTime(dt);
        t += dt;
        const cost = Math.floor(random() * 3);
        const used = accepted.filter((a) => t - a.t < windowMs).reduce((s, a) => s + a.c, 0);
        const expectAccept = used + cost <= limit;
        expect(limited(cost) !== undefined).toBe(expectAccept);
        if (expectAccept) accepted.push({ t, c: cost });
      }
    }
  });

  it('cost: weighted budgets (e.g. LLM tokens per minute)', () => {
    const onReject = jest.fn();
    const send = rateLimit((prompt: string) => prompt.length, {
      limit: 100,
      window: 60_000,
      cost: (prompt: string) => prompt.length,
      onReject
    });
    expect(send('a'.repeat(60))).toBe(60);
    expect(send.remaining()).toBe(40);
    expect(send('b'.repeat(50))).toBeUndefined();
    expect(onReject).toHaveBeenCalledTimes(1);
    expect(send('c'.repeat(40))).toBe(40);
    expect(send.remaining()).toBe(0);
    expect(send.msUntilNextSlot(10)).toBe(60_000);
    jest.advanceTimersByTime(60_000);
    expect(send.remaining()).toBe(100);
  });

  it('cost larger than limit is rejected immediately and reported as never available', () => {
    const fn = jest.fn();
    const onReject = jest.fn();
    for (const windowType of ['sliding', 'fixed'] as const) {
      const limited = rateLimit(fn, { limit: 10, window: 1000, cost: 11, windowType, onReject });
      expect(limited()).toBeUndefined();
      expect(limited.msUntilNextSlot()).toBe(Infinity);
      expect(limited.msUntilNextSlot(11)).toBe(Infinity);
      expect(limited.msUntilNextSlot(10)).toBe(0);
    }
    expect(fn).not.toHaveBeenCalled();
    expect(onReject).toHaveBeenCalledTimes(2);
  });

  it('a cost function returning an invalid value throws a TypeError from the call', () => {
    const limited = rateLimit(() => 'ok', { limit: 10, window: 1000, cost: () => NaN });
    expect(() => limited()).toThrow(TypeError);
    expect(limited.remaining()).toBe(10);
  });

  it('cost 0 is always allowed; fixed windows count cost', () => {
    const fn = jest.fn();
    const free = rateLimit(fn, { limit: 1, window: 1000, cost: 0 });
    for (let i = 0; i < 5; i++) free();
    expect(fn).toHaveBeenCalledTimes(5);

    const fixed = rateLimit((n: number) => n, { limit: 5, window: 1000, windowType: 'fixed', cost: (n: number) => n });
    expect(fixed(3)).toBe(3);
    expect(fixed(3)).toBeUndefined();
    expect(fixed(2)).toBe(2);
    expect(fixed.remaining()).toBe(0);
    expect(fixed.msUntilNextSlot()).toBe(1000);
  });
});

describe('throttle never invokes sooner than `wait` after the previous invocation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('holds for 300 seeded random call schedules (property test)', () => {
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let run = 0; run < 300; run++) {
      const wait = [10, 50, 100][Math.floor(random() * 3)];
      const options = { leading: random() < 0.7, trailing: random() < 0.8 };
      const times: number[] = [];
      const throttled = throttle(() => {
        times.push(Date.now());
      }, wait, options);
      for (let i = 0; i < 30; i++) {
        jest.advanceTimersByTime(random() < 0.3 ? Math.floor(random() * 200) : Math.floor(random() * 40));
        throttled();
      }
      jest.advanceTimersByTime(1000);
      for (let k = 1; k < times.length; k++) {
        expect(times[k] - times[k - 1]).toBeGreaterThanOrEqual(wait);
      }
    }
  });
});

describe('maxWait reached while a timer is still pending (coverage of the in-burst invoke)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(0);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('debounce invokes immediately with the latest args and re-arms the timer', () => {
    const { debounce } = jest.requireActual('../index') as typeof import('../index');
    const fn = jest.fn((x: string) => x);
    const d = debounce(fn, 100, { maxWait: 150 });
    d('a');
    // The clock jumps past maxWait before any timer callback ran (e.g. a busy event loop).
    jest.setSystemTime(200);
    expect(d('b')).toBe('b');
    expect(fn).toHaveBeenCalledWith('b');
    expect(d.isPending()).toBe(true);
    jest.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('keyedDebounce does the same per key', () => {
    const { keyedDebounce } = jest.requireActual('../index') as typeof import('../index');
    const fn = jest.fn((id: string, v: number) => `${id}:${v}`);
    const d = keyedDebounce(fn, 100, { maxWait: 150, getKey: (id: string) => id });
    d('k', 1);
    jest.setSystemTime(200);
    expect(d('k', 2)).toBe('k:2');
    expect(d.isPending('k')).toBe(true);
    jest.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(d.size).toBe(0);
  });
});
