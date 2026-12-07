import { asyncThrottle } from '../asyncThrottle';

describe('asyncThrottle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('executes leading call immediately and trailing call at end of window, aborting intermediate queued calls', async () => {
    const seen: string[] = [];
    const fn = jest.fn(async (_signal: AbortSignal, value: string) => {
      seen.push(value);
      return `res:${value}`;
    });

    const throttled = asyncThrottle(fn, 100);

    const p1 = throttled('a'); // leading
    const p2 = throttled('b'); // queued, will be superseded by 'c'
    const p3 = throttled('c'); // trailing

    expect(throttled.pending()).toBe(true);
    await expect(p1).resolves.toBe('res:a');
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen).toEqual(['a']);

    await jest.advanceTimersByTimeAsync(100);
    await expect(p3).resolves.toBe('res:c');
    expect(seen).toEqual(['a', 'c']);
    expect(throttled.pending()).toBe(false);
  });

  it('aborts still-running in-flight call when next throttled invocation starts', async () => {
    const signals: AbortSignal[] = [];
    const fn = jest.fn(
      (signal: AbortSignal, value: string) =>
        new Promise<string>((resolve, reject) => {
          signals.push(signal);
          const timer = setTimeout(() => resolve(`ok:${value}`), 250);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(signal.reason);
            },
            { once: true }
          );
        })
    );

    const throttled = asyncThrottle(fn, 100);

    const p1 = throttled('slow'); // starts at t=0, finishes at t=250
    const p2 = throttled('next'); // queued for t=100

    await jest.advanceTimersByTimeAsync(100);
    // At t=100, 'next' starts and aborts still-running 'slow'
    expect(signals[0].aborted).toBe(true);
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });

    await jest.advanceTimersByTimeAsync(250);
    await expect(p2).resolves.toBe('ok:next');
    expect(throttled.pending()).toBe(false);
  });

  it('supports leading: false, trailing: true and flush() / cancel() / onAbort: ignore', async () => {
    const fn = jest.fn(async (_signal: AbortSignal, v: string) => v.toUpperCase());

    const trailingOnly = asyncThrottle(fn, 100, { leading: false, trailing: true });
    const p1 = trailingOnly('hello');
    expect(fn).not.toHaveBeenCalled();
    expect(trailingOnly.pending()).toBe(true);

    const flushed = await trailingOnly.flush();
    expect(flushed).toBe('HELLO');
    await expect(p1).resolves.toBe('HELLO');
    expect(trailingOnly.pending()).toBe(false);

    // onAbort: 'ignore' keeps superseded promise silently unsettled without rejecting
    let rejected = false;
    const ignored = asyncThrottle(fn, 100, { onAbort: 'ignore', leading: false });
    const pIgnored = ignored('x').catch(() => {
      rejected = true;
    });
    const pActive = ignored('y');
    await jest.advanceTimersByTimeAsync(100);
    await expect(pActive).resolves.toBe('Y');
    expect(rejected).toBe(false);
    void pIgnored;
  });

  it('respects external AbortSignal and leading-only cooldown', async () => {
    const controller = new AbortController();
    const fn = jest.fn(async (_signal: AbortSignal, v: number) => v * 2);

    const leadingOnly = asyncThrottle(fn, 100, {
      leading: true,
      trailing: false,
      signal: controller.signal
    });

    await expect(leadingOnly(5)).resolves.toBe(10);
    await expect(leadingOnly(6)).rejects.toMatchObject({ name: 'AbortError' });

    await jest.advanceTimersByTimeAsync(100);
    controller.abort('stop');
    await expect(leadingOnly(7)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
