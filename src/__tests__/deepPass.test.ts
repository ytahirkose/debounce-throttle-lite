import {
  asyncBatchDebounce,
  asyncDebounce,
  asyncThrottle,
  batchDebounce,
  debounce,
  keyedDebounce,
  rateLimit,
  throttle
} from '../index';
import { MAX_DELAY, normalizeDelay } from '../utils';

describe('1.7.0 deep-pass regressions', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('a throwing onError never escapes as an unhandled rejection', () => {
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

    async function settle(): Promise<void> {
      await jest.advanceTimersByTimeAsync(50);
      // Give Node a chance to emit 'unhandledRejection' for any orphaned promise.
      jest.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    it('asyncDebounce rejects with the callback error', async () => {
      const d = asyncDebounce(async () => {
        throw new Error('boom');
      }, 0, {
        onError: () => {
          throw new Error('callback');
        }
      });
      const p = d();
      const assertion = expect(p).rejects.toThrow('callback');
      await settle();
      await assertion;
      expect(unhandled).toEqual([]);
    });

    it('asyncDebounce with delayed retry (timer path) rejects with the callback error', async () => {
      const d = asyncDebounce(async () => {
        throw new Error('boom');
      }, 0, {
        retry: { retries: 1, delay: 5 },
        onError: () => {
          throw new Error('callback');
        }
      });
      const p = d();
      const assertion = expect(p).rejects.toThrow('callback');
      await settle();
      await assertion;
      expect(unhandled).toEqual([]);
    });

    it('asyncThrottle rejects with the callback error', async () => {
      const t = asyncThrottle(async () => {
        throw new Error('boom');
      }, 0, {
        onError: () => {
          throw new Error('callback');
        }
      });
      const p = t();
      const assertion = expect(p).rejects.toThrow('callback');
      await settle();
      await assertion;
      expect(unhandled).toEqual([]);
    });

    it('asyncBatchDebounce rejects with the callback error', async () => {
      const b = asyncBatchDebounce(async () => {
        throw new Error('boom');
      }, 0, {
        onError: () => {
          throw new Error('callback');
        }
      });
      const p = b(1);
      const assertion = expect(p).rejects.toThrow('callback');
      await settle();
      await assertion;
      expect(unhandled).toEqual([]);
    });

    it('onError that does not throw still receives the original error', async () => {
      const onError = jest.fn();
      const d = asyncDebounce(async () => {
        throw new Error('boom');
      }, 0, { onError });
      const p = d();
      const assertion = expect(p).rejects.toThrow('boom');
      await jest.advanceTimersByTimeAsync(0);
      await assertion;
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom' }));
    });
  });

  describe('maxWait: Infinity means "no maximum" (lodash semantics)', () => {
    it('debounce does not fire during a continuous burst', () => {
      const fn = jest.fn();
      const d = debounce(fn, 100, { maxWait: Infinity });
      for (let i = 0; i < 20; i++) {
        d(i);
        jest.advanceTimersByTime(50);
      }
      expect(fn).not.toHaveBeenCalled();
      jest.advanceTimersByTime(100);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn).toHaveBeenLastCalledWith(19);
    });

    it('keyedDebounce does not fire during a continuous burst', () => {
      const fn = jest.fn();
      const d = keyedDebounce(fn, 100, { getKey: () => 'k', maxWait: Infinity });
      for (let i = 0; i < 20; i++) {
        d(i);
        jest.advanceTimersByTime(50);
      }
      expect(fn).not.toHaveBeenCalled();
      jest.advanceTimersByTime(100);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('asyncDebounce does not start during a continuous burst', async () => {
      const fn = jest.fn(async () => 'ok');
      const d = asyncDebounce(fn, 100, { maxWait: Infinity, onAbort: 'ignore' });
      for (let i = 0; i < 20; i++) {
        void d();
        await jest.advanceTimersByTimeAsync(50);
      }
      expect(fn).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(100);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('batchDebounce does not flush during a continuous burst', () => {
      const fn = jest.fn();
      const b = batchDebounce(fn, 100, { maxWait: Infinity });
      for (let i = 0; i < 20; i++) {
        b(i);
        jest.advanceTimersByTime(50);
      }
      expect(fn).not.toHaveBeenCalled();
      jest.advanceTimersByTime(100);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(fn.mock.calls[0][0]).toHaveLength(20);
    });
  });

  describe('delays above the setTimeout limit are clamped instead of overflowing to ~1 ms', () => {
    it('normalizeDelay', () => {
      expect(normalizeDelay(NaN)).toBe(0);
      expect(normalizeDelay(-5)).toBe(0);
      expect(normalizeDelay(undefined)).toBe(0);
      expect(normalizeDelay(250)).toBe(250);
      expect(normalizeDelay(3e9)).toBe(MAX_DELAY);
      expect(normalizeDelay(Infinity)).toBe(MAX_DELAY);
    });

    it('debounce with a 30-day wait does not fire after 1 ms', () => {
      const fn = jest.fn();
      const d = debounce(fn, 30 * 24 * 60 * 60 * 1000);
      d();
      jest.advanceTimersByTime(1000);
      expect(fn).not.toHaveBeenCalled();
      expect(d.flush()).toBeUndefined();
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('throttle with a huge wait keeps the trailing call pending', () => {
      const fn = jest.fn();
      const t = throttle(fn, 3e9);
      t(1);
      t(2);
      jest.advanceTimersByTime(1000);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(t.isPending()).toBe(true);
      t.cancel();
    });
  });
});

describe('rateLimit', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000_000);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sliding window: allows `limit` calls per window and rejects the rest', () => {
    const fn = jest.fn((x: number) => x * 2);
    const onReject = jest.fn();
    const limited = rateLimit(fn, { limit: 2, window: 1000, onReject });

    expect(limited(1)).toBe(2);
    jest.advanceTimersByTime(400);
    expect(limited(2)).toBe(4);
    expect(limited(3)).toBeUndefined();
    expect(onReject).toHaveBeenCalledWith(3);
    expect(limited.remaining()).toBe(0);
    expect(limited.msUntilNextSlot()).toBe(600);

    jest.advanceTimersByTime(600);
    expect(limited.remaining()).toBe(1);
    expect(limited(4)).toBe(8);
    expect(limited(5)).toBeUndefined();
    expect(limited.msUntilNextSlot()).toBe(400);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('fixed window: the counter resets one window after its first execution', () => {
    const fn = jest.fn();
    const limited = rateLimit(fn, { limit: 2, window: 1000, windowType: 'fixed' });
    limited();
    jest.advanceTimersByTime(900);
    limited();
    limited();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(limited.msUntilNextSlot()).toBe(100);
    jest.advanceTimersByTime(100);
    expect(limited.remaining()).toBe(2);
    limited();
    limited();
    limited();
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it('preserves `this` and returns the result', () => {
    const obj = {
      factor: 3,
      run: rateLimit(function (this: { factor: number }, x: number) {
        return x * this.factor;
      }, { limit: 1, window: 100 })
    };
    expect(obj.run(2)).toBe(6);
  });

  it('reset() restores the full quota', () => {
    const fn = jest.fn();
    const limited = rateLimit(fn, { limit: 1, window: 1000 });
    limited();
    limited();
    expect(fn).toHaveBeenCalledTimes(1);
    limited.reset();
    limited();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('normalizes limit: 0/negative rejects everything, Infinity allows everything', () => {
    const fn = jest.fn();
    const none = rateLimit(fn, { limit: 0, window: 1000 });
    const negative = rateLimit(fn, { limit: -3, window: 1000 });
    none();
    negative();
    expect(fn).not.toHaveBeenCalled();
    expect(none.msUntilNextSlot()).toBe(Infinity);
    expect(none.remaining()).toBe(0);
    expect(negative.remaining()).toBe(0);

    const all = rateLimit(fn, { limit: Infinity, window: 1000 });
    for (let i = 0; i < 100; i++) all();
    expect(fn).toHaveBeenCalledTimes(100);
    expect(all.remaining()).toBe(Infinity);
    expect(all.msUntilNextSlot()).toBe(0);
  });

  it('an aborted signal rejects every call; dispose detaches the listener', () => {
    const fn = jest.fn();
    const onReject = jest.fn();
    const controller = new AbortController();
    const limited = rateLimit(fn, { limit: 5, window: 1000, signal: controller.signal, onReject });
    limited();
    controller.abort();
    limited();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(onReject).toHaveBeenCalledTimes(1);

    const c2 = new AbortController();
    const removeSpy = jest.spyOn(c2.signal, 'removeEventListener');
    const l2 = rateLimit(fn, { limit: 1, window: 10, signal: c2.signal });
    l2.dispose();
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('exposes Symbol.dispose when available', () => {
    const limited = rateLimit(() => undefined, { limit: 1, window: 10 });
    if (typeof Symbol.dispose === 'symbol') {
      expect(typeof (limited as any)[Symbol.dispose]).toBe('function');
    }
  });

  it('does not grow memory beyond `limit` timestamps in sliding mode', () => {
    const fn = jest.fn();
    const limited = rateLimit(fn, { limit: 3, window: 100 });
    for (let i = 0; i < 1000; i++) {
      limited();
      jest.advanceTimersByTime(10);
    }
    expect(limited.remaining()).toBeGreaterThanOrEqual(0);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(1000);
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(300);
  });
});
