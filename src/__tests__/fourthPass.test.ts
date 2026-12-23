// Regression tests for the fourth review pass (1.8.2).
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
