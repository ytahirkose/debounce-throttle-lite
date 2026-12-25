import { asyncDebounce, asyncThrottle, debounce, keyedDebounce, throttle } from '../index';

describe('timer and re-entrancy edges', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('asyncDebounce keeps the timer of a call made after cancel() inside an abort listener', async () => {
    const ran: string[] = [];
    let second: Promise<string> | undefined;
    const search = asyncDebounce((signal: AbortSignal, q: string) => {
      ran.push(q);
      if (q !== 'first') return Promise.resolve(q);
      signal.addEventListener('abort', () => {
        search.cancel();
        second = search('second');
      });
      return new Promise<string>(() => {});
    }, 10);

    void search('first');
    await jest.advanceTimersByTimeAsync(20);
    void search('third'); // aborts `first`, whose listener cancels and calls again
    await jest.advanceTimersByTimeAsync(20);

    expect(ran).toEqual(['first', 'second']);
    await expect(second).resolves.toBe('second');
    expect(search.isPending()).toBe(false);
  });

  describe.each([
    ['asyncDebounce', asyncDebounce],
    ['asyncThrottle', asyncThrottle]
  ])('%s', (_name, create) => {
    it.each(['shouldRetry', 'delay'])('leaves no timer when retry.%s cancels the call', async (hook) => {
      const fn = jest.fn(async (_signal: AbortSignal) => {
        throw new Error('fail');
      });
      const run = create(fn, 0, {
        retry: {
          retries: 3,
          delay: () => {
            if (hook === 'delay') run.cancel();
            return 60_000;
          },
          shouldRetry: () => {
            if (hook === 'shouldRetry') run.cancel();
            return true;
          }
        }
      });
      const outcome = run().catch((error: Error) => error.name);
      await jest.advanceTimersByTimeAsync(5);

      expect(await outcome).toBe('AbortError');
      expect(jest.getTimerCount()).toBe(0);
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    ['throttle', throttle],
    ['asyncThrottle', asyncThrottle]
  ])('%s waits out the rest when its timer fires a millisecond early', async (_name, create) => {
    let now = 1_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const starts: number[] = [];
    const run = (create as typeof throttle)(async () => void starts.push(now), 50);

    run();
    run();
    now += 49;
    await jest.advanceTimersByTimeAsync(50);
    expect(starts).toEqual([1_000]);
    expect(run.isPending()).toBe(true);
    now += 1;
    await jest.advanceTimersByTimeAsync(1);
    expect(starts).toEqual([1_000, 1_050]);
  });

  it.each([
    ['throttle', throttle],
    ['asyncThrottle', asyncThrottle]
  ])('%s still runs when only setTimeout is faked', async (_name, create) => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000);
    const fn = jest.fn(async () => undefined);
    const run = (create as typeof throttle)(fn, 50);
    run();
    run();
    await jest.advanceTimersByTimeAsync(50);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('keyedDebounce with leading and maxWait runs as often as debounce during a burst', () => {
    const options = { leading: true, maxWait: 100 };
    const keyedRuns: number[] = [];
    const plainRuns: number[] = [];
    const keyed = keyedDebounce((_key: string) => void keyedRuns.push(Date.now()), 50, {
      ...options,
      getKey: (key) => key
    });
    const plain = debounce(() => void plainRuns.push(Date.now()), 50, options);

    for (let i = 0; i < 60; i++) {
      keyed('a');
      plain();
      jest.advanceTimersByTime(7);
    }
    jest.advanceTimersByTime(200);

    expect(keyedRuns).toEqual(plainRuns);
    expect(keyed.size).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});
