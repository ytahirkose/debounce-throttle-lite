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

  it('throws a TypeError for missing / non-positive / NaN limit or window', () => {
    const fn = (): void => undefined;
    const bad: unknown[] = [
      {},
      { window: 1000 },
      { limit: 1 },
      { limit: 0, window: 1000 },
      { limit: -1, window: 1000 },
      { limit: NaN, window: 1000 },
      { limit: 1, window: 0 },
      { limit: 1, window: -5 },
      { limit: 1, window: NaN },
      { limit: '5', window: 1000 },
      { limit: 1, window: 1000, cost: -1 },
      { limit: 1, window: 1000, cost: NaN },
      { limit: 1, window: 1000, windowType: 'rolling' }
    ];
    for (const options of bad) {
      expect(() => rateLimit(fn, options as never)).toThrow(TypeError);
    }
    expect(() => rateLimit(fn, undefined as never)).toThrow(TypeError);
    expect(() => rateLimit(fn, { limit: Infinity, window: 1000 })).not.toThrow();
    expect(() => rateLimit(fn, { limit: 5, window: Infinity })).not.toThrow();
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
      // The jump is noticed on the next check; the window then restarts from the new time.
      expect(sliding.remaining()).toBe(0);
      fixed();
      jest.advanceTimersByTime(1000);
      sliding();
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
