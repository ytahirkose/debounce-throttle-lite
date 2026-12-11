import { asyncDebounce } from '../asyncDebounce';

describe('asyncDebounce', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('aborts queued calls when superseded without triggering unhandled rejections', async () => {
    const seen: string[] = [];
    const fn = jest.fn(async (_signal: AbortSignal, q: string) => {
      seen.push(q);
      return `res:${q}`;
    });

    const debounced = asyncDebounce(fn, 100);

    // Fire-and-forget intermediate calls should not crash with UnhandledPromiseRejection
    debounced('r');
    const p2 = debounced('re');
    const p3 = debounced('react');

    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    expect(debounced.pending()).toBe(true);

    await jest.advanceTimersByTimeAsync(100);
    await expect(p3).resolves.toBe('res:react');
    expect(seen).toEqual(['react']);
    expect(debounced.pending()).toBe(false);
  });

  it('aborts currently in-flight AbortController when a newer call arrives', async () => {
    const signals: AbortSignal[] = [];
    let abortEventFired = false;

    const fn = jest.fn(
      (signal: AbortSignal, q: string) =>
        new Promise<string>((resolve, reject) => {
          signals.push(signal);
          const timer = setTimeout(() => resolve(`ok:${q}`), 500);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              abortEventFired = true;
              reject(signal.reason);
            },
            { once: true }
          );
        })
    );

    const debounced = asyncDebounce(fn, 100);

    const p1 = debounced('re');
    await jest.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(signals[0].aborted).toBe(false);
    expect(debounced.pending()).toBe(true);

    // Newer call arrives while 're' is still in-flight!
    const p2 = debounced('react');
    expect(signals[0].aborted).toBe(true);
    expect(abortEventFired).toBe(true);
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });

    await jest.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(signals[1].aborted).toBe(false);

    await jest.advanceTimersByTimeAsync(500);
    await expect(p2).resolves.toBe('ok:react');
    expect(debounced.pending()).toBe(false);
  });

  it('prevents slow-older vs fast-newer out-of-order response overwrites even if fn ignores signal', async () => {
    const appliedResults: string[] = [];

    // Intentionally ignores AbortSignal to verify out-of-order protection at the promise layer
    const fn = jest.fn(
      (_signal: AbortSignal, q: string) =>
        new Promise<string>((resolve) => {
          const delay = q === 're' ? 900 : 150;
          setTimeout(() => resolve(q), delay);
        })
    );

    const debounced = asyncDebounce(fn, 100);

    const p1 = debounced('re');
    const p1Handled = p1.then(
      (v) => appliedResults.push(v),
      () => undefined
    );

    await jest.advanceTimersByTimeAsync(100); // 're' starts in-flight (finishes at t=1000)
    await jest.advanceTimersByTimeAsync(50);

    const p2 = debounced('react');
    const p2Handled = p2.then((v) => appliedResults.push(v));

    await jest.advanceTimersByTimeAsync(100); // 'react' starts at t=250
    await jest.advanceTimersByTimeAsync(150); // 'react' finishes at t=400
    await p2Handled;

    // Advance past slow 're' completion at t=1000
    await jest.advanceTimersByTimeAsync(700);
    await p1Handled;

    expect(appliedResults).toEqual(['react']);
  });

  it('supports leading execution with and without trailing calls', async () => {
    const fn = jest.fn(async (_signal: AbortSignal, q: string) => `v:${q}`);

    const leadingOnly = asyncDebounce(fn, 100, { leading: true, trailing: false });
    const p1 = leadingOnly('first');
    const p2 = leadingOnly('ignored');
    await expect(p1).resolves.toBe('v:first');
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    await jest.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(1);

    fn.mockClear();
    const leadingAndTrailing = asyncDebounce(fn, 100, { leading: true, trailing: true });
    const l1 = leadingAndTrailing('a');
    await expect(l1).resolves.toBe('v:a');
    const l2 = leadingAndTrailing('b');
    await jest.advanceTimersByTimeAsync(150);
    await expect(l2).resolves.toBe('v:b');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenNthCalledWith(1, expect.any(AbortSignal), 'a');
    expect(fn).toHaveBeenNthCalledWith(2, expect.any(AbortSignal), 'b');
  });

  it('enforces maxWait during continuous bursts and resets cleanly afterwards', async () => {
    const fn = jest.fn(async (_signal: AbortSignal, q: string) => q);
    const debounced = asyncDebounce(fn, 100, { maxWait: 200 });

    const p1 = debounced('1');
    await jest.advanceTimersByTimeAsync(60);
    const p2 = debounced('2');
    await jest.advanceTimersByTimeAsync(60);
    const p3 = debounced('3');
    await jest.advanceTimersByTimeAsync(60);
    const p4 = debounced('4');

    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    await expect(p3).rejects.toMatchObject({ name: 'AbortError' });
    expect(fn).not.toHaveBeenCalled();

    // At t=200 (20ms later), maxWait triggers execution of '4'
    await jest.advanceTimersByTimeAsync(20);
    expect(fn).toHaveBeenCalledTimes(1);
    await expect(p4).resolves.toBe('4');

    // Subsequent call after burst waits full 100ms (does not fire eagerly)
    const p5 = debounced('5');
    await jest.advanceTimersByTimeAsync(50);
    expect(fn).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(50);
    await expect(p5).resolves.toBe('5');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('supports cancel(), flush(), and pending() for queued and in-flight work', async () => {
    const signals: AbortSignal[] = [];
    const fn = jest.fn(
      (signal: AbortSignal, q: string) =>
        new Promise<string>((resolve) => {
          signals.push(signal);
          setTimeout(() => resolve(`done:${q}`), 200);
        })
    );

    const debounced = asyncDebounce(fn, 100);
    expect(debounced.pending()).toBe(false);

    // Flush queued invocation
    const p1 = debounced('one');
    expect(debounced.pending()).toBe(true);
    const flushed = debounced.flush();
    expect(fn).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(200);
    await expect(flushed).resolves.toBe('done:one');
    await expect(p1).resolves.toBe('done:one');
    expect(debounced.pending()).toBe(false);

    // Cancel queued invocation
    const p2 = debounced('two');
    expect(debounced.pending()).toBe(true);
    debounced.cancel();
    expect(debounced.pending()).toBe(false);
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    await jest.advanceTimersByTimeAsync(200);
    expect(fn).toHaveBeenCalledTimes(1);

    // Cancel in-flight invocation
    const p3 = debounced('three');
    await jest.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(debounced.pending()).toBe(true);
    debounced.cancel();
    expect(signals[1].aborted).toBe(true);
    expect(debounced.pending()).toBe(false);
    await expect(p3).rejects.toMatchObject({ name: 'AbortError' });

    // Works normally again after cancel()
    const p4 = debounced('four');
    await jest.advanceTimersByTimeAsync(300);
    await expect(p4).resolves.toBe('done:four');
  });

  it('respects external AbortSignal (mid-flight and pre-aborted)', async () => {
    const outer = new AbortController();
    const seenSignals: AbortSignal[] = [];
    const fn = jest.fn(
      (signal: AbortSignal, q: string) =>
        new Promise<string>((resolve) => {
          seenSignals.push(signal);
          setTimeout(() => resolve(q), 300);
        })
    );

    const debounced = asyncDebounce(fn, 100, { signal: outer.signal });
    const p1 = debounced('active');
    await jest.advanceTimersByTimeAsync(100);
    expect(debounced.pending()).toBe(true);

    outer.abort('unmounted');
    expect(seenSignals[0].aborted).toBe(true);
    expect(debounced.pending()).toBe(false);
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });

    // Subsequent calls after external abort reject immediately without invoking fn
    const p2 = debounced('after-abort');
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    await jest.advanceTimersByTimeAsync(200);
    expect(fn).toHaveBeenCalledTimes(1);

    // Pre-aborted signal
    const preAborted = new AbortController();
    preAborted.abort();
    const fn2 = jest.fn(async (_signal: AbortSignal, q: string) => q);
    const debounced2 = asyncDebounce(fn2, 100, { signal: preAborted.signal });
    await expect(debounced2('never')).rejects.toMatchObject({ name: 'AbortError' });
    expect(fn2).not.toHaveBeenCalled();
  });

  it('supports onAbort: "ignore" and preserves this context', async () => {
    const fn = jest.fn(async function (this: { prefix: string }, _signal: AbortSignal, q: string) {
      return `${this.prefix}:${q}`;
    });

    const holder = {
      prefix: 'ctx',
      run: asyncDebounce(fn, 100, { onAbort: 'ignore' })
    };

    const p1Settled = jest.fn();
    void holder.run('old').then(p1Settled, p1Settled);
    const p2 = holder.run('new');

    await jest.advanceTimersByTimeAsync(100);
    await expect(p2).resolves.toBe('ctx:new');
    // The superseded promise no longer hangs: it settles like the call that replaced it.
    expect(p1Settled).toHaveBeenCalledWith('ctx:new');
  });

  it('propagates genuine non-abort async rejections and sync throws cleanly to callers', async () => {
    const networkError = new Error('HTTP 503 Service Unavailable');
    const syncError = new TypeError('Invalid query argument');
    let mode: 'reject' | 'throw' | 'ok' = 'reject';

    const fn = jest.fn((_signal: AbortSignal, q: string) => {
      if (mode === 'throw') {
        throw syncError;
      }
      if (mode === 'reject') {
        return Promise.reject(networkError);
      }
      return Promise.resolve(`ok:${q}`);
    });

    const debounced = asyncDebounce(fn, 100);

    const pReject = debounced('bad-async');
    await jest.advanceTimersByTimeAsync(100);
    await expect(pReject).rejects.toBe(networkError);
    expect(debounced.pending()).toBe(false);

    // Genuine non-abort errors are also surfaced when onAbort is 'ignore'
    const ignoreAbortDebounced = asyncDebounce(fn, 100, { onAbort: 'ignore' });
    const pIgnoreModeReject = ignoreAbortDebounced('bad-ignore');
    await jest.advanceTimersByTimeAsync(100);
    await expect(pIgnoreModeReject).rejects.toBe(networkError);
    expect(ignoreAbortDebounced.pending()).toBe(false);

    // Synchronous throws inside fn reject cleanly and clear pending state
    mode = 'throw';
    const pSyncThrow = debounced('bad-sync');
    await jest.advanceTimersByTimeAsync(100);
    await expect(pSyncThrow).rejects.toBe(syncError);
    expect(debounced.pending()).toBe(false);

    // Subsequent valid invocation still resolves cleanly
    mode = 'ok';
    const pOk = debounced('recovered');
    await jest.advanceTimersByTimeAsync(100);
    await expect(pOk).resolves.toBe('ok:recovered');
    expect(debounced.pending()).toBe(false);
  });

  it('handles wait: 0 rapid micro-bursts by coalescing within the same tick', async () => {
    const seen: string[] = [];
    const fn = jest.fn(async (_signal: AbortSignal, q: string) => {
      seen.push(q);
      return `res:${q}`;
    });

    const debounced = asyncDebounce(fn, 0);

    const p1 = debounced('a');
    const p2 = debounced('b');
    const p3 = debounced('c');

    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    expect(fn).not.toHaveBeenCalled();
    expect(debounced.pending()).toBe(true);

    await jest.advanceTimersByTimeAsync(0);
    await expect(p3).resolves.toBe('res:c');
    expect(seen).toEqual(['c']);
    expect(debounced.pending()).toBe(false);

    // Second burst immediately after settlement also coalesces properly
    const p4 = debounced('d');
    const p5 = debounced('e');
    await expect(p4).rejects.toMatchObject({ name: 'AbortError' });
    expect(debounced.pending()).toBe(true);

    await jest.advanceTimersByTimeAsync(0);
    await expect(p5).resolves.toBe('res:e');
    expect(seen).toEqual(['c', 'e']);
    expect(debounced.pending()).toBe(false);
  });

  it('returns undefined from idle flush() and tracks pending() transitions across queued -> in-flight -> settled', async () => {
    let resolveWork!: (value: string) => void;
    let rejectWork!: (err: Error) => void;

    const fn = jest.fn(
      (_signal: AbortSignal, _q: string) =>
        new Promise<string>((resolve, reject) => {
          resolveWork = resolve;
          rejectWork = reject;
        })
    );

    const debounced = asyncDebounce(fn, 100);

    // Idle state before any calls
    expect(debounced.pending()).toBe(false);
    await expect(debounced.flush()).resolves.toBeUndefined();
    expect(fn).not.toHaveBeenCalled();
    expect(debounced.pending()).toBe(false);

    // Queued -> in-flight -> settled (resolved)
    const p1 = debounced('first');
    expect(debounced.pending()).toBe(true);
    expect(fn).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(debounced.pending()).toBe(true);

    // Flushing while in-flight joins the active promise without invoking fn again
    const inFlightFlush = debounced.flush();
    expect(fn).toHaveBeenCalledTimes(1);

    resolveWork('done:first');
    await expect(p1).resolves.toBe('done:first');
    await expect(inFlightFlush).resolves.toBe('done:first');
    expect(debounced.pending()).toBe(false);

    // Fresh instance: queued -> in-flight -> settled (rejected), and idle flush() remains undefined
    const debouncedErr = asyncDebounce(fn, 100);
    const p2 = debouncedErr('second');
    expect(debouncedErr.pending()).toBe(true);

    await jest.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(debouncedErr.pending()).toBe(true);

    const failure = new Error('in-flight boom');
    rejectWork(failure);
    await expect(p2).rejects.toBe(failure);
    expect(debouncedErr.pending()).toBe(false);

    await expect(debouncedErr.flush()).resolves.toBeUndefined();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
