import {
  debounce,
  throttle,
  asyncDebounce,
  asyncThrottle,
  rafThrottle,
  keyedDebounce
} from '../index';

describe('dispose() and AbortSignal listener cleanup', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('debounce.dispose() removes abort listener while cancel() keeps it reusable', () => {
    const controller = new AbortController();
    const addSpy = jest.spyOn(controller.signal, 'addEventListener');
    const removeSpy = jest.spyOn(controller.signal, 'removeEventListener');

    const fn = jest.fn();
    const debounced = debounce(fn, 100, { signal: controller.signal });

    expect(addSpy).toHaveBeenCalledTimes(1);
    const handler = addSpy.mock.calls[0][1];

    // cancel() cancels pending execution without detaching the listener
    debounced('a');
    debounced.cancel();
    expect(debounced.pending).toBe(false);
    expect(removeSpy).not.toHaveBeenCalled();

    // Subsequent call is still cancellable by aborting signal
    debounced('b');
    controller.abort();
    expect(debounced.pending).toBe(false);
    jest.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();

    // Fresh controller to verify dispose() detaches listener
    const controller2 = new AbortController();
    const removeSpy2 = jest.spyOn(controller2.signal, 'removeEventListener');
    const debounced2 = debounce(fn, 100, { signal: controller2.signal });
    debounced2('c');
    debounced2.dispose();
    expect(debounced2.pending).toBe(false);
    expect(removeSpy2).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(handler).toBeInstanceOf(Function);

    jest.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();
  });

  it('throttle.dispose() removes abort listener and cancels pending timer', () => {
    const controller = new AbortController();
    const removeSpy = jest.spyOn(controller.signal, 'removeEventListener');
    const fn = jest.fn();

    const throttled = throttle(fn, 100, { signal: controller.signal });
    throttled('first');
    throttled('second');
    expect(throttled.pending).toBe(true);

    throttled.dispose();
    expect(throttled.pending).toBe(false);
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    jest.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('asyncDebounce, asyncThrottle, rafThrottle, and keyedDebounce remove abort listeners on dispose()', async () => {
    const c1 = new AbortController();
    const r1 = jest.spyOn(c1.signal, 'removeEventListener');
    const ad = asyncDebounce(async () => 'ok', 100, { signal: c1.signal });
    const p1 = ad();
    ad.dispose();
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
    expect(r1).toHaveBeenCalledWith('abort', expect.any(Function));

    const c2 = new AbortController();
    const r2 = jest.spyOn(c2.signal, 'removeEventListener');
    const at = asyncThrottle(async () => 'ok', 100, { signal: c2.signal, leading: false });
    const p2 = at();
    at.dispose();
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    expect(r2).toHaveBeenCalledWith('abort', expect.any(Function));

    const c3 = new AbortController();
    const r3 = jest.spyOn(c3.signal, 'removeEventListener');
    const rt = rafThrottle(() => {}, { signal: c3.signal });
    rt();
    rt.dispose();
    expect(rt.pending).toBe(false);
    expect(r3).toHaveBeenCalledWith('abort', expect.any(Function));

    const c4 = new AbortController();
    const r4 = jest.spyOn(c4.signal, 'removeEventListener');
    const kd = keyedDebounce((_k: string) => {}, 100, { getKey: (k: string) => k, signal: c4.signal });
    kd('k1');
    kd.dispose();
    expect(kd.size).toBe(0);
    expect(r4).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('attaches [Symbol.dispose] when Symbol.dispose is available', () => {
    if (typeof Symbol !== 'undefined' && 'dispose' in Symbol) {
      const fn = jest.fn();
      const d = debounce(fn, 50);
      const t = throttle(fn, 50);
      const ad = asyncDebounce(async () => 1, 50);
      const at = asyncThrottle(async () => 1, 50);
      const rt = rafThrottle(fn);
      const kd = keyedDebounce(fn, 50, { getKey: () => 'k' });

      expect(d[Symbol.dispose]).toBe(d.dispose);
      expect(t[Symbol.dispose]).toBe(t.dispose);
      expect(ad[Symbol.dispose]).toBe(ad.dispose);
      expect(at[Symbol.dispose]).toBe(at.dispose);
      expect(rt[Symbol.dispose]).toBe(rt.dispose);
      expect(kd[Symbol.dispose]).toBe(kd.dispose);
    }
  });
});
