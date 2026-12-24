// Regression tests for 1.8.4.
import { asyncBatchDebounce, batchDebounce, rateLimit } from '../index';

describe('1.8.4: batchDebounce and a system clock that moves back', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([
    ['batchDebounce', batchDebounce],
    ['asyncBatchDebounce', asyncBatchDebounce]
  ])('%s keeps honouring maxWait', (_name, create) => {
    const sizes: number[] = [];
    const push = (create as any)((items: number[]) => void sizes.push(items.length), 30, { maxWait: 100 });
    void push(0);
    jest.setSystemTime(Date.now() - 3_600_000);
    for (let i = 1; i <= 50; i++) {
      jest.advanceTimersByTime(8);
      void push(i);
    }
    expect(sizes.length).toBeGreaterThanOrEqual(3);
  });
});

describe('1.8.4: rateLimit().msUntilNextSlot with fractional costs', () => {
  it('is finite whenever the units fit into the limit', () => {
    let now = 0;
    const costs = [0.4, 0.2, 0.7];
    const limited = rateLimit((_c: number) => undefined, {
      limit: 1.4,
      window: 100,
      cost: (c: number) => c,
      now: () => now
    } as any);
    costs.forEach((c, i) => {
      now = i * 10;
      limited(c);
    });
    now = 105;
    const ms = (limited as any).msUntilNextSlot(1.4);
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(100);
  });

  it.each([0, -100, Infinity])('treats window=%s as unlimited without blocking cost > limit', (win) => {
    const fn = jest.fn((x: number) => x * 2);
    const limited = rateLimit(fn, { limit: 1, window: win, cost: 5 });
    expect(limited.remaining()).toBe(1);
    expect(limited.msUntilNextSlot(5)).toBe(0);
    expect(limited(2)).toBe(4);
    expect(limited(3)).toBe(6);
    expect(limited.remaining()).toBe(1);
    expect(limited.msUntilNextSlot(5)).toBe(0);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
