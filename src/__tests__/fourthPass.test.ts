// Regression tests for the fourth review pass (1.8.2).
import { keyedDebounce } from '../keyedDebounce';
import { rafThrottle } from '../rafThrottle';

describe('rafThrottle with a synchronous requestAnimationFrame (test mock)', () => {
  afterEach(() => {
    delete (globalThis as any).requestAnimationFrame;
    delete (globalThis as any).cancelAnimationFrame;
  });

  it('keeps invoking: no stale canceller blocks later calls', () => {
    (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    };
    const cancelAnimationFrame = jest.fn();
    (globalThis as any).cancelAnimationFrame = cancelAnimationFrame;

    const fn = jest.fn((x: string) => x.toUpperCase());
    const throttled = rafThrottle(fn);

    expect(throttled('a')).toBe('A');
    expect(throttled.isPending()).toBe(false);
    expect(throttled('b')).toBe('B');
    throttled('c');
    expect(fn.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c']);
    expect(throttled.pending).toBe(false);
    throttled.cancel();
    expect(cancelAnimationFrame).not.toHaveBeenCalled();
  });

  it('a reentrant call from the callback is scheduled normally', () => {
    (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    };
    (globalThis as any).cancelAnimationFrame = () => undefined;
    const seen: number[] = [];
    const throttled: (n: number) => void = rafThrottle((n: number) => {
      seen.push(n);
      if (n < 3) throttled(n + 1);
    });
    throttled(1);
    expect(seen).toEqual([1, 2, 3]);
    expect((throttled as any).isPending()).toBe(false);
  });
});

describe('keyedDebounce maxKeys eviction when func adds keys', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('terminates when every flushed call adds a new key (bounded eviction)', () => {
    let n = 0;
    const kd: ReturnType<typeof keyedDebounce<(k: string) => void>> = keyedDebounce(
      (_k: string) => {
        // Guard so a regression fails instead of hanging the suite.
        if (++n > 1000) throw new Error(`eviction loop (${n} invocations)`);
        kd(`k${n}`);
      },
      50,
      { getKey: (k: string) => k, maxKeys: 2 }
    );
    kd('x');
    kd('y');
    expect(() => kd('z')).not.toThrow();
    expect(n).toBe(2);
    // Overshoot is limited to keys created by the flushes of this call.
    expect(kd.size).toBe(3);
    kd.cancel();
  });

  it('restores the limit when a flushed call adds a key once', () => {
    const seen: string[] = [];
    let added = false;
    const kd: ReturnType<typeof keyedDebounce<(k: string) => void>> = keyedDebounce(
      (k: string) => {
        seen.push(k);
        if (!added) {
          added = true;
          kd('side');
        }
      },
      50,
      { getKey: (k: string) => k, maxKeys: 2 }
    );
    kd('x');
    kd('y');
    kd('z');
    expect(seen).toEqual(['x', 'y']);
    expect(kd.size).toBe(2);
    jest.advanceTimersByTime(60);
    expect(seen.sort()).toEqual(['side', 'x', 'y', 'z']);
    expect(kd.size).toBe(0);
  });

  it('reuses the entry when the flushed func calls the key being added', () => {
    const seen: string[] = [];
    let once = true;
    const kd: ReturnType<typeof keyedDebounce<(k: string, v: string) => void>> = keyedDebounce(
      (k: string, v: string) => {
        seen.push(`${k}:${v}`);
        if (k === 'a' && once) {
          once = false;
          kd('c', 'inner');
        }
      },
      50,
      { getKey: (k: string) => k, maxKeys: 2 }
    );
    kd('a', '1');
    kd('b', '1');
    kd('c', 'outer');
    expect(kd.size).toBe(2);
    jest.advanceTimersByTime(60);
    expect(seen).toEqual(['a:1', 'b:1', 'c:outer']);
  });

  // `func` adds a key while 'a' is evicted, then misbehaves while 'b' is evicted by the second
  // (bounded) pass. Both passes run before the new key is inserted, so nothing is left behind and
  // the results equal 1.8.1's.
  function setup(act: 'throw' | 'cancel' | 'flush') {
    const log: string[] = [];
    let once = true;
    const kd: ReturnType<typeof keyedDebounce<(k: string) => void>> = keyedDebounce(
      (k: string) => {
        log.push(k);
        if (k === 'a' && once) {
          once = false;
          kd('s1');
        }
        if (k === 'b') {
          if (act === 'throw') throw new Error('boom');
          if (act === 'cancel') kd.cancel();
          if (act === 'flush') kd.flush();
        }
      },
      20,
      { getKey: (k: string) => k, maxKeys: 2 }
    );
    kd('a');
    kd('b');
    return { kd, log };
  }

  it('a func that throws during eviction leaves the new key out (no timerless entry)', () => {
    const { kd, log } = setup('throw');
    expect(() => kd('c')).toThrow('boom');
    expect(log).toEqual(['a', 'b']);
    expect(kd.size).toBe(1);
    expect(kd.pending('c')).toBe(false);
    jest.advanceTimersByTime(100);
    expect(log).toEqual(['a', 'b', 's1']);
    expect(kd.size).toBe(0);
    expect(kd.pending()).toBe(false);
  });

  it('a func that calls cancel() during eviction does not lose the new call', () => {
    const { kd, log } = setup('cancel');
    kd('c');
    expect(kd.size).toBe(1);
    expect(kd.pending('c')).toBe(true);
    jest.advanceTimersByTime(100);
    expect(log).toEqual(['a', 'b', 'c']);
    expect(kd.size).toBe(0);
  });

  it('a func that calls flush() during eviction does not lose the new call', () => {
    const { kd, log } = setup('flush');
    kd('c');
    expect(log).toEqual(['a', 'b', 's1']);
    expect(kd.size).toBe(1);
    expect(kd.pending('c')).toBe(true);
    jest.advanceTimersByTime(100);
    expect(log).toEqual(['a', 'b', 's1', 'c']);
    expect(kd.size).toBe(0);
    expect(kd.pending()).toBe(false);
  });
});
