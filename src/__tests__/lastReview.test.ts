// Regression tests for the last review pass (1.8.3).
import { keyedDebounce } from '../index';

describe('1.8.3: keyedDebounce and an abort during eviction', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  for (const leading of [false, true]) {
    it(`schedules nothing after the evicted key's func aborted the signal (leading: ${leading})`, () => {
      const ac = new AbortController();
      const calls: string[] = [];
      const d = keyedDebounce(
        (k: string, n: number) => {
          calls.push(`${k}${n}`);
          if (k === 'a' && n === 2) ac.abort();
        },
        10,
        { getKey: (k: string) => k, maxKeys: 1, signal: ac.signal, leading, trailing: true }
      );
      d('a', 1);
      d('a', 2);
      expect(d('b', 1)).toBeUndefined();
      expect(d.size).toBe(0);
      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(100);
      expect(calls).toEqual(leading ? ['a1', 'a2'] : ['a2']);
    });
  }
});
