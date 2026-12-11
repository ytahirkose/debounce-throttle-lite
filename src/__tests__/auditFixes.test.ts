import {
  asyncDebounce,
  asyncThrottle,
  debounce,
  keyedDebounce,
  rafThrottle,
  throttle
} from '../index';

describe('audit fixes', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe("onAbort: 'ignore' never leaves promises pending", () => {
    it('asyncDebounce: superseded promises resolve with the superseding result', async () => {
      const fn = jest.fn(async (_signal: AbortSignal, q: string) => `r:${q}`);
      const d = asyncDebounce(fn, 100, { onAbort: 'ignore' });
      const p1 = d('a');
      const p2 = d('b');
      const p3 = d('c');
      await jest.advanceTimersByTimeAsync(100);
      await expect(Promise.all([p1, p2, p3])).resolves.toEqual(['r:c', 'r:c', 'r:c']);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('asyncDebounce: superseded in-flight promise follows the newer call, incl. genuine errors', async () => {
      let mode: 'ok' | 'fail' = 'ok';
      const fn = jest.fn(
        (_signal: AbortSignal, q: string) =>
          new Promise<string>((resolve, reject) => {
            setTimeout(() => (mode === 'ok' ? resolve(`r:${q}`) : reject(new Error('boom'))), 50);
          })
      );
      const d = asyncDebounce(fn, 10, { onAbort: 'ignore' });
      const p1 = d('slow');
      await jest.advanceTimersByTimeAsync(20); // 'slow' in flight
      mode = 'fail';
      const p2 = d('next');
      const both = Promise.allSettled([p1, p2]);
      await jest.advanceTimersByTimeAsync(100);
      const [r1, r2] = await both;
      expect(r1).toMatchObject({ status: 'rejected', reason: { message: 'boom' } });
      expect(r2).toMatchObject({ status: 'rejected', reason: { message: 'boom' } });
    });

    it('asyncDebounce: cancel() and leading-only cooldown calls resolve instead of hanging', async () => {
      const fn = jest.fn(async (_signal: AbortSignal, q: string) => `r:${q}`);
      const d = asyncDebounce(fn, 100, { onAbort: 'ignore' });
      const p = d('x');
      d.cancel();
      await expect(p).resolves.toBeUndefined();

      const lead = asyncDebounce(fn, 100, { onAbort: 'ignore', leading: true, trailing: false });
      const l1 = lead('first');
      const l2 = lead('dropped');
      await expect(l1).resolves.toBe('r:first');
      await expect(l2).resolves.toBe('r:first');
    });

    it('asyncThrottle: superseded queued promise resolves with the trailing result', async () => {
      const fn = jest.fn(async (_signal: AbortSignal, q: string) => `r:${q}`);
      const t = asyncThrottle(fn, 100, { onAbort: 'ignore' });
      const p1 = t('a'); // leading
      const p2 = t('b'); // queued, superseded
      const p3 = t('c'); // trailing
      await jest.advanceTimersByTimeAsync(100);
      await expect(Promise.all([p1, p2, p3])).resolves.toEqual(['r:a', 'r:c', 'r:c']);
    });
  });

  describe('asyncThrottle abortPrevious', () => {
    const slow = () =>
      jest.fn(
        (signal: AbortSignal, value: string) =>
          new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => resolve(`ok:${value}`), 250);
            signal.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(signal.reason);
            });
          })
      );

    it('abortPrevious: false lets in-flight work finish', async () => {
      const fn = slow();
      const t = asyncThrottle(fn, 100, { abortPrevious: false });
      const p1 = t('first');
      const p2 = t('second'); // queued for t=100
      await jest.advanceTimersByTimeAsync(100);
      expect((fn.mock.calls[0][0] as AbortSignal).aborted).toBe(false);
      expect(t.pending()).toBe(true);
      await jest.advanceTimersByTimeAsync(300);
      await expect(p1).resolves.toBe('ok:first');
      await expect(p2).resolves.toBe('ok:second');
      expect(t.pending()).toBe(false);
      await expect(t.flush()).resolves.toBe('ok:second');
    });

    it('cancel() aborts every in-flight call when abortPrevious: false', async () => {
      const fn = slow();
      const t = asyncThrottle(fn, 10, { abortPrevious: false });
      const p1 = t('a');
      await jest.advanceTimersByTimeAsync(20);
      const p2 = t('b');
      t.cancel();
      await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
      await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
      expect(fn.mock.calls.every(([s]) => (s as AbortSignal).aborted)).toBe(true);
    });

    it('default (abortPrevious: true) keeps aborting the previous in-flight call', async () => {
      const fn = slow();
      const t = asyncThrottle(fn, 100);
      const p1 = t('slow');
      void t('next');
      await jest.advanceTimersByTimeAsync(100);
      await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
    });
  });

  describe('keyedDebounce', () => {
    it('flushes (does not drop) the evicted key pending trailing call', () => {
      const seen: string[] = [];
      const d = keyedDebounce((id: string) => seen.push(id), 100, {
        getKey: (id) => id,
        maxKeys: 1
      });
      d('a');
      d('b'); // evicts 'a' -> flushed now
      expect(seen).toEqual(['a']);
      jest.advanceTimersByTime(100);
      expect(seen).toEqual(['a', 'b']);
    });

    it('keeps results per key instead of sharing the last result across keys', () => {
      const d = keyedDebounce((id: string, n: number) => `${id}:${n}`, 100, {
        getKey: (id) => id,
        leading: true
      });
      expect(d('a', 1)).toBe('a:1');
      expect(d('b', 1)).toBe('b:1');
      expect(d('a', 2)).toBe('a:1'); // within a's window: a's own result, not b's
      expect(d('b', 2)).toBe('b:1');
      expect(d.flush('a')).toBe('a:2');
      expect(d.flush('missing')).toBeUndefined();
    });

    it('treats an explicit undefined argument as the undefined key', () => {
      const seen: Array<string | undefined> = [];
      const d = keyedDebounce((id: string | undefined) => seen.push(id), 100, {
        getKey: (id: string | undefined) => id
      });
      d(undefined);
      d('x');
      expect(d.pending(undefined)).toBe(true);
      expect(d.isPending(undefined)).toBe(true);
      d.flush(undefined);
      expect(seen).toEqual([undefined]);
      expect(d.pending('x')).toBe(true);
      d(undefined);
      d.cancel(undefined);
      expect(d.pending(undefined)).toBe(false);
      expect(d.pending('x')).toBe(true);
      d.cancel();
      expect(d.pending()).toBe(false);
    });
  });

  it('isPending() is available on every utility', () => {
    const d = debounce(() => 1, 10);
    const t = throttle(() => 1, 10, { leading: false });
    const r = rafThrottle(() => 1);
    const ad = asyncDebounce(async () => 1, 10);
    const at = asyncThrottle(async () => 1, 10, { leading: false });
    d();
    t();
    r();
    void ad();
    void at();
    for (const f of [d, t, r, ad, at]) expect(f.isPending()).toBe(true);
    expect(d.isPending()).toBe(d.pending);
    d.cancel();
    t.cancel();
    r.cancel();
    ad.cancel();
    at.cancel();
    for (const f of [d, t, r, ad, at]) expect(f.isPending()).toBe(false);
  });
});
