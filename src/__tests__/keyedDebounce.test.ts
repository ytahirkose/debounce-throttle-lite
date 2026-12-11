import { keyedDebounce } from '../keyedDebounce';

describe('keyedDebounce', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('maintains independent timers per key and auto-cleans settled keys (size === 0)', () => {
    const calls: Array<[string, number]> = [];
    const fn = jest.fn((id: string, val: number) => {
      calls.push([id, val]);
      return `${id}:${val}`;
    });

    const debounced = keyedDebounce(fn, 100, {
      getKey: (id) => id
    });

    debounced('user-1', 1);
    jest.advanceTimersByTime(50);
    debounced('user-2', 2); // fires at t=150
    jest.advanceTimersByTime(20);
    debounced('user-1', 10); // resets user-1 at t=70 -> fires at t=170

    expect(debounced.size).toBe(2);
    expect(debounced.pending('user-1')).toBe(true);
    expect(debounced.pending('user-2')).toBe(true);
    expect(debounced.pending()).toBe(true);

    // At t=150 (100ms after user-2), user-2 fires and is removed from Map
    jest.advanceTimersByTime(80);
    expect(calls).toEqual([['user-2', 2]]);
    expect(debounced.size).toBe(1);
    expect(debounced.pending('user-2')).toBe(false);
    expect(debounced.pending('user-1')).toBe(true);

    // At t=170 (100ms after user-1 reset), user-1 fires and Map becomes empty
    jest.advanceTimersByTime(20);
    expect(calls).toEqual([['user-2', 2], ['user-1', 10]]);
    expect(debounced.size).toBe(0);
    expect(debounced.pending('user-1')).toBe(false);
    expect(debounced.pending()).toBe(false);
  });

  it('fires keys independently at different times and reaches size === 0 after settle', () => {
    const calls: Array<[string, number]> = [];
    const debounced = keyedDebounce(
      (id: string, val: number) => {
        calls.push([id, val]);
      },
      100,
      { getKey: (id) => id }
    );

    debounced('k1', 1); // fires at t=100
    jest.advanceTimersByTime(40);
    debounced('k2', 2); // fires at t=140
    expect(debounced.size).toBe(2);

    jest.advanceTimersByTime(60); // t=100 -> k1 fires
    expect(calls).toEqual([['k1', 1]]);
    expect(debounced.size).toBe(1);
    expect(debounced.pending('k1')).toBe(false);
    expect(debounced.pending('k2')).toBe(true);

    jest.advanceTimersByTime(40); // t=140 -> k2 fires
    expect(calls).toEqual([['k1', 1], ['k2', 2]]);
    expect(debounced.size).toBe(0);
    expect(debounced.pending()).toBe(false);
  });

  it('supports cancel(key?) and flush(key?) with automatic Map cleanup', () => {
    const fn = jest.fn((id: string, v: string) => `${id}=${v}`);
    const debounced = keyedDebounce(fn, 100, { getKey: (id) => id });

    debounced('a', '1');
    debounced('b', '2');
    debounced('c', '3');
    expect(debounced.size).toBe(3);

    debounced.cancel('b');
    expect(debounced.size).toBe(2);
    expect(debounced.pending('b')).toBe(false);

    expect(debounced.flush('a')).toBe('a=1');
    expect(debounced.size).toBe(1);
    expect(debounced.pending('a')).toBe(false);

    debounced.cancel();
    expect(debounced.size).toBe(0);
    expect(debounced.pending()).toBe(false);

    jest.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);

    // flush() with no key flushes all remaining keys
    debounced('x', '10');
    debounced('y', '20');
    debounced.flush();
    expect(debounced.size).toBe(0);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('evicts oldest key when maxKeys is exceeded and supports leading / maxWait', () => {
    const seen: string[] = [];
    const debounced = keyedDebounce(
      (id: string, val: string) => {
        seen.push(`${id}:${val}`);
      },
      100,
      { getKey: (id) => id, maxKeys: 2 }
    );

    debounced('k1', 'v1');
    debounced('k2', 'v2');
    debounced('k1', 'v1b'); // touches k1, making k2 the oldest
    debounced('k3', 'v3'); // evicts k2, flushing its pending trailing call

    expect(seen).toEqual(['k2:v2']);
    expect(debounced.size).toBe(2);
    expect(debounced.pending('k2')).toBe(false);
    expect(debounced.pending('k1')).toBe(true);
    expect(debounced.pending('k3')).toBe(true);

    jest.advanceTimersByTime(100);
    expect(seen).toEqual(['k2:v2', 'k1:v1b', 'k3:v3']);
    expect(debounced.size).toBe(0);

    // Leading + maxWait
    const burstCalls: string[] = [];
    const burst = keyedDebounce(
      (id: string, n: number) => burstCalls.push(`${id}:${n}`),
      100,
      { getKey: (id) => id, leading: true, maxWait: 150 }
    );
    burst('b', 1); // leading
    expect(burstCalls).toEqual(['b:1']);
    jest.advanceTimersByTime(80);
    burst('b', 2);
    jest.advanceTimersByTime(80); // t=160 > maxWait 150
    expect(burstCalls).toEqual(['b:1', 'b:2']);
    jest.advanceTimersByTime(100);
    expect(burst.size).toBe(0);
  });
});
