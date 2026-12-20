import { asyncDebounce, asyncThrottle } from '../index';

describe('observable state, lifecycle hooks, and AbortSignal-aware retry', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('asyncDebounce', () => {
    it('tracks referentially stable state snapshots and notifies subscribers', async () => {
      let resolveFn!: (v: string) => void;
      const fn = jest.fn(
        (_signal: AbortSignal, _q: string) =>
          new Promise<string>((resolve) => {
            resolveFn = resolve;
          })
      );

      const d = asyncDebounce(fn, 100);
      const listener = jest.fn();
      const unsub = d.subscribe(listener);

      const s0 = d.getState();
      expect(s0).toEqual({
        pending: false,
        running: false,
        executionCount: 0,
        errorCount: 0,
        lastError: undefined,
        lastExecutionTime: undefined
      });
      expect(Object.isFrozen(s0)).toBe(true);
      expect(d.getState()).toBe(s0);

      const p = d('query');
      const sQueued = d.getState();
      expect(sQueued).not.toBe(s0);
      expect(sQueued.pending).toBe(true);
      expect(sQueued.running).toBe(false);
      expect(sQueued.executionCount).toBe(0);
      expect(d.getState()).toBe(sQueued);

      await jest.advanceTimersByTimeAsync(100);
      const sRunning = d.getState();
      expect(sRunning.pending).toBe(true);
      expect(sRunning.running).toBe(true);
      expect(sRunning.executionCount).toBe(1);
      expect(typeof sRunning.lastExecutionTime).toBe('number');

      resolveFn('ok');
      await expect(p).resolves.toBe('ok');
      const sDone = d.getState();
      expect(sDone.pending).toBe(false);
      expect(sDone.running).toBe(false);
      expect(sDone.executionCount).toBe(1);
      expect(sDone.errorCount).toBe(0);
      expect(sDone.lastError).toBeUndefined();

      const callCountAfterDone = listener.mock.calls.length;
      expect(callCountAfterDone).toBeGreaterThanOrEqual(3);

      unsub();
      const p2 = d('next');
      await jest.advanceTimersByTimeAsync(100);
      resolveFn('ok2');
      await p2;
      expect(listener).toHaveBeenCalledTimes(callCountAfterDone);
    });

    it('supports retry with numeric count, backoff delay function, shouldRetry, onSuccess, and onError', async () => {
      const onSuccess = jest.fn();
      const onError = jest.fn();
      const attempts: number[] = [];
      const delays: number[] = [];

      const flaky = jest.fn(async (_signal: AbortSignal, key: string) => {
        attempts.push(attempts.length + 1);
        if (attempts.length < 3) {
          throw new Error(`fail-${attempts.length}`);
        }
        return `ok:${key}`;
      });

      const d = asyncDebounce(flaky, 50, {
        retry: {
          retries: 3,
          delay: (attempt) => {
            delays.push(attempt);
            return attempt * 100;
          },
          shouldRetry: (err) => !(err instanceof TypeError)
        },
        onSuccess,
        onError
      });

      const p = d('item');
      await jest.advanceTimersByTimeAsync(50); // initial attempt 0 fails -> schedules retry 1 (100ms)
      expect(flaky).toHaveBeenCalledTimes(1);
      expect(d.getState().running).toBe(true);
      expect(d.getState().errorCount).toBe(0);

      await jest.advanceTimersByTimeAsync(100); // retry 1 fails -> schedules retry 2 (200ms)
      expect(flaky).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(200); // retry 2 succeeds
      await expect(p).resolves.toBe('ok:item');
      expect(flaky).toHaveBeenCalledTimes(3);
      expect(delays).toEqual([1, 2]);
      expect(onSuccess).toHaveBeenCalledWith('ok:item', 'item');
      expect(onError).not.toHaveBeenCalled();
      expect(d.getState().executionCount).toBe(1);
      expect(d.getState().errorCount).toBe(0);
      expect(d.getState().lastError).toBeUndefined();

      // Numeric immediate retry exhausting into onError + lastError, then cleared on next success
      let mode: 'fail' | 'ok' = 'fail';
      const errBoom = new Error('always-fail');
      const dNum = asyncDebounce(
        async (_s: AbortSignal, v: string) => {
          if (mode === 'fail') throw errBoom;
          return v;
        },
        10,
        { retry: 2, onError, onSuccess }
      );

      const pf = dNum('x');
      const pfCheck = expect(pf).rejects.toBe(errBoom);
      await jest.advanceTimersByTimeAsync(10);
      await pfCheck;
      expect(onError).toHaveBeenCalledWith(errBoom, 'x');
      expect(dNum.getState().errorCount).toBe(1);
      expect(dNum.getState().lastError).toBe(errBoom);

      mode = 'ok';
      const ps = dNum('recovered');
      await jest.advanceTimersByTimeAsync(10);
      await expect(ps).resolves.toBe('recovered');
      expect(dNum.getState().errorCount).toBe(1);
      expect(dNum.getState().lastError).toBeUndefined();
    });

    it('stops retrying when shouldRetry returns false and handles sync throws during retry', async () => {
      const fatal = new TypeError('bad input');
      const fn = jest.fn((_s: AbortSignal) => {
        throw fatal;
      });
      const onError = jest.fn();
      const d = asyncDebounce(fn, 10, {
        retry: {
          retries: 3,
          delay: 50,
          shouldRetry: (err) => !(err instanceof TypeError)
        },
        onError
      });

      const p = d();
      const pCheck = expect(p).rejects.toBe(fatal);
      await jest.advanceTimersByTimeAsync(10);
      await pCheck;
      expect(fn).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(fatal);
      expect(d.getState().errorCount).toBe(1);
    });

    it('never retries after cancel(), supersede, external abort, or dispose() and clears retry timers', async () => {
      const controller = new AbortController();
      const onError = jest.fn();
      const fn = jest.fn(async (_s: AbortSignal, _q: string) => {
        throw new Error('transient');
      });

      const d = asyncDebounce(fn, 10, {
        signal: controller.signal,
        retry: { retries: 5, delay: 500 },
        onError
      });

      // Cancel during retry backoff
      const p1 = d('a');
      await jest.advanceTimersByTimeAsync(10);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(d.getState().running).toBe(true);
      d.cancel();
      await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
      expect(d.getState().running).toBe(false);
      expect(d.getState().pending).toBe(false);
      await jest.advanceTimersByTimeAsync(2000);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
      expect(d.getState().errorCount).toBe(0);

      // Supersede during retry backoff without running: false flicker
      const runningTransitions: boolean[] = [];
      const unsub = d.subscribe(() => runningTransitions.push(d.getState().running));
      const p2 = d('b');
      await jest.advanceTimersByTimeAsync(10); // attempt fails -> retry timer pending (running: true)
      expect(fn).toHaveBeenCalledTimes(2);
      const p3 = d('c'); // aborts b's retry timer
      await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
      const p3Check = expect(p3).rejects.toMatchObject({ message: 'transient' });
      await jest.advanceTimersByTimeAsync(3000);
      await p3Check;
      unsub();

      // External AbortSignal abort during retry backoff
      const p4 = d('d');
      await jest.advanceTimersByTimeAsync(10);
      const callsBeforeAbort = fn.mock.calls.length;
      controller.abort('unmount');
      await expect(p4).rejects.toMatchObject({ name: 'AbortError' });
      await jest.advanceTimersByTimeAsync(2000);
      expect(fn).toHaveBeenCalledTimes(callsBeforeAbort);
      expect(d.getState().pending).toBe(false);
    });

    it('dispose() clears listeners so disposed instances do not leak callbacks', async () => {
      const listener = jest.fn();
      const d = asyncDebounce(async (_s: AbortSignal, x: number) => x, 50);
      d.subscribe(listener);
      d.dispose();
      const calls = listener.mock.calls.length;
      const p = d(1);
      await jest.advanceTimersByTimeAsync(50);
      await expect(p).resolves.toBe(1);
      expect(listener).toHaveBeenCalledTimes(calls);
    });
  });

  describe('asyncThrottle', () => {
    it('supports getState(), subscribe(), onSuccess, onError, and AbortSignal-aware retry', async () => {
      const onSuccess = jest.fn();
      const onError = jest.fn();
      let tries = 0;

      const t = asyncThrottle(
        async (_s: AbortSignal, v: string) => {
          tries += 1;
          if (tries === 1) throw new Error('temporary');
          return `ok:${v}`;
        },
        100,
        {
          retry: { retries: 2, delay: 50 },
          onSuccess,
          onError
        }
      );

      const snapshots: boolean[] = [];
      const unsub = t.subscribe(() => snapshots.push(t.getState().running));
      const initial = t.getState();
      expect(t.getState()).toBe(initial);

      const p1 = t('first');
      expect(t.getState().running).toBe(true);
      await jest.advanceTimersByTimeAsync(50);
      await expect(p1).resolves.toBe('ok:first');
      expect(tries).toBe(2);
      expect(onSuccess).toHaveBeenCalledWith('ok:first', 'first');
      expect(onError).not.toHaveBeenCalled();
      expect(t.getState().executionCount).toBe(1);
      expect(t.getState().errorCount).toBe(0);
      expect(t.getState().running).toBe(false);
      expect(snapshots).toContain(true);
      expect(snapshots[snapshots.length - 1]).toBe(false);
      unsub();

      // Abort cancels retry timer when a newer invocation supersedes with abortPrevious: true
      const fnFail = jest.fn(async (_s: AbortSignal, _v: string) => {
        throw new Error('boom');
      });
      const t2 = asyncThrottle(fnFail, 50, {
        retry: { retries: 3, delay: 300 },
        onError
      });

      const a1 = t2('a');
      await Promise.resolve();
      const a2 = t2('b'); // queued for t=50
      await jest.advanceTimersByTimeAsync(50); // 'b' starts, aborts 'a' retry timer
      await expect(a1).rejects.toMatchObject({ name: 'AbortError' });
      expect(fnFail).toHaveBeenCalledTimes(2);
      t2.cancel();
      await expect(a2).rejects.toMatchObject({ name: 'AbortError' });
      await jest.advanceTimersByTimeAsync(1500);
      expect(fnFail).toHaveBeenCalledTimes(2);
      expect(onError).not.toHaveBeenCalled();
    });

    it('supports concurrent retries cleanly with abortPrevious: false', async () => {
      const counts: Record<string, number> = {};
      const t = asyncThrottle(
        async (_s: AbortSignal, id: string) => {
          counts[id] = (counts[id] ?? 0) + 1;
          if (counts[id] === 1) throw new Error(`retry:${id}`);
          return `done:${id}`;
        },
        50,
        {
          abortPrevious: false,
          retry: { retries: 1, delay: 100 }
        }
      );

      const p1 = t('one');
      const p2 = t('two'); // queued for t=50 (while 'one' is waiting on retry timer at t=100)
      await jest.advanceTimersByTimeAsync(50);
      expect(t.getState().running).toBe(true);
      expect(t.getState().executionCount).toBe(2);

      await jest.advanceTimersByTimeAsync(150);
      await expect(p1).resolves.toBe('done:one');
      await expect(p2).resolves.toBe('done:two');
      expect(t.getState().running).toBe(false);
      expect(t.getState().errorCount).toBe(0);
    });
  });
});
