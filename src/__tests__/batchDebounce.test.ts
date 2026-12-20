import { asyncBatchDebounce, batchDebounce } from '../index';

describe('batchDebounce', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('collects rapid bursts and flushes as an array after wait ms', () => {
    const onSuccess = jest.fn();
    const fn = jest.fn((tokens: string[]) => tokens.join(''));
    const batched = batchDebounce(fn, 100, { onSuccess });

    expect(batched.pending()).toBe(false);
    expect(batched.isPending()).toBe(false);
    expect(batched.size()).toBe(0);

    expect(batched('He')).toBeUndefined();
    expect(batched('llo')).toBeUndefined();
    jest.advanceTimersByTime(50);
    expect(batched('!')).toBeUndefined();

    expect(batched.pending()).toBe(true);
    expect(batched.isPending()).toBe(true);
    expect(batched.size()).toBe(3);

    jest.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(['He', 'llo', '!']);
    expect(onSuccess).toHaveBeenCalledWith('Hello!', ['He', 'llo', '!']);
    expect(batched.pending()).toBe(false);
    expect(batched.size()).toBe(0);
  });

  it('flushes immediately when maxSize is reached and clears pending timer', () => {
    const fn = jest.fn((items: number[]) => items.reduce((a, b) => a + b, 0));
    const batched = batchDebounce(fn, 100, { maxSize: 3 });

    expect(batched(1)).toBeUndefined();
    expect(batched(2)).toBeUndefined();
    expect(batched(3)).toBe(6);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith([1, 2, 3]);
    expect(batched.pending()).toBe(false);
    expect(batched.size()).toBe(0);

    jest.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('enforces maxWait during continuous bursts', () => {
    const seen: string[][] = [];
    const batched = batchDebounce((items: string[]) => seen.push(items), 100, {
      maxWait: 200
    });

    batched('a'); // t=0
    jest.advanceTimersByTime(80);
    batched('b'); // t=80
    jest.advanceTimersByTime(80);
    batched('c'); // t=160 -> capped to t=200
    expect(seen).toEqual([]);

    jest.advanceTimersByTime(40); // t=200
    expect(seen).toEqual([['a', 'b', 'c']]);
    expect(batched.size()).toBe(0);
  });

  it('supports flush(), cancel(), onError, re-entrant push, and AbortSignal/dispose/[Symbol.dispose]', () => {
    const controller = new AbortController();
    const removeSpy = jest.spyOn(controller.signal, 'removeEventListener');
    const onError = jest.fn();
    let shouldThrow = false;

    const batched: ReturnType<typeof batchDebounce<string, number>> = batchDebounce(
      (items: string[]) => {
        if (shouldThrow) throw new Error('boom');
        if (items[0] === 'reenter') batched('next');
        return items.length;
      },
      100,
      { signal: controller.signal, onError }
    );

    expect(batched.flush()).toBeUndefined();

    batched('reenter');
    expect(batched.flush()).toBe(1);
    expect(batched.size()).toBe(1); // re-entrant item placed into new batch

    batched.cancel();
    expect(batched.size()).toBe(0);
    expect(batched.pending()).toBe(false);

    shouldThrow = true;
    batched('bad');
    expect(batched.flush()).toBeUndefined();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom' }), ['bad']);
    expect(batched.size()).toBe(0);

    // Without onError, sync errors rethrow cleanly after clearing buffer
    const throwing = batchDebounce(() => {
      throw new TypeError('sync-fail');
    }, 50);
    throwing('x');
    expect(() => throwing.flush()).toThrow('sync-fail');
    expect(throwing.size()).toBe(0);

    // AbortSignal cancels pending items and ignores future items
    shouldThrow = false;
    batched('queued');
    controller.abort();
    expect(batched.size()).toBe(0);
    expect(batched('after')).toBeUndefined();
    expect(batched.size()).toBe(0);

    // dispose() detaches listener and attaches [Symbol.dispose]
    const c2 = new AbortController();
    const r2 = jest.spyOn(c2.signal, 'removeEventListener');
    const b2 = batchDebounce((xs: number[]) => xs.length, 50, { signal: c2.signal });
    b2(1);
    b2.dispose();
    expect(b2.size()).toBe(0);
    expect(r2).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(removeSpy).not.toHaveBeenCalled();

    if (typeof Symbol !== 'undefined' && 'dispose' in Symbol) {
      expect(b2[Symbol.dispose]).toBe(b2.dispose);
    }
  });

  it('clamps invalid maxSize values safely and preserves this context', () => {
    const fn = jest.fn(function (this: { prefix: string }, items: string[]) {
      return `${this.prefix}:${items.join(',')}`;
    });
    const holder = {
      prefix: 'ctx',
      send: batchDebounce(fn, 100, { maxSize: 0 })
    };
    expect(holder.send('one')).toBe('ctx:one');

    const nanBatch = batchDebounce((xs: number[]) => xs.length, 100, { maxSize: NaN });
    expect(nanBatch(1)).toBe(1);
  });
});

describe('asyncBatchDebounce', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('batches items and resolves every caller in the batch with the shared result', async () => {
    const onSuccess = jest.fn();
    const fn = jest.fn(async (_signal: AbortSignal, items: string[]) => items.join('|'));
    const batched = asyncBatchDebounce(fn, 100, { onSuccess });

    const p1 = batched('t1');
    const p2 = batched('t2');
    const p3 = batched('t3');
    expect(batched.pending()).toBe(true);
    expect(batched.size()).toBe(3);

    await jest.advanceTimersByTimeAsync(100);
    await expect(Promise.all([p1, p2, p3])).resolves.toEqual(['t1|t2|t3', 't1|t2|t3', 't1|t2|t3']);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith('t1|t2|t3', ['t1', 't2', 't3']);
    expect(batched.pending()).toBe(false);
    expect(batched.size()).toBe(0);
    await expect(batched.flush()).resolves.toBeUndefined();
  });

  it('runs distinct flushed batches concurrently without aborting earlier batches', async () => {
    const signals: AbortSignal[] = [];
    const resolvers = new Map<string, (v: string) => void>();

    const batched = asyncBatchDebounce(
      (signal: AbortSignal, items: string[]) => {
        signals.push(signal);
        const key = items.join(',');
        return new Promise<string>((resolve) => {
          resolvers.set(key, resolve);
        });
      },
      100,
      { maxSize: 2 }
    );

    const p1 = batched('a');
    const p2 = batched('b'); // flushes batch 1
    const p3 = batched('c');
    const p4 = batched('d'); // flushes batch 2

    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(false);
    expect(signals[1].aborted).toBe(false);
    expect(batched.size()).toBe(0);
    expect(batched.pending()).toBe(true);

    // flush() while idle buffer awaits latest in-flight batch
    const flushPromise = batched.flush();

    resolvers.get('a,b')!('done:1');
    resolvers.get('c,d')!('done:2');

    await expect(Promise.all([p1, p2])).resolves.toEqual(['done:1', 'done:1']);
    await expect(Promise.all([p3, p4, flushPromise])).resolves.toEqual(['done:2', 'done:2', 'done:2']);
    expect(batched.pending()).toBe(false);
  });

  it('handles cancel(), AbortSignal, onAbort reject/ignore, and dispose()', async () => {
    const signals: AbortSignal[] = [];
    const fn = jest.fn(
      (signal: AbortSignal, items: string[]) =>
        new Promise<number>((resolve, reject) => {
          signals.push(signal);
          const timer = setTimeout(() => resolve(items.length), 200);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(signal.reason);
          });
        })
    );

    const rejectMode = asyncBatchDebounce(fn, 100);
    const q1 = rejectMode('queued');
    rejectMode.cancel();
    await expect(q1).rejects.toMatchObject({ name: 'AbortError' });

    const inf1 = rejectMode('active');
    await jest.advanceTimersByTimeAsync(100);
    rejectMode.cancel();
    expect(signals[0].aborted).toBe(true);
    await expect(inf1).rejects.toMatchObject({ name: 'AbortError' });

    const onError = jest.fn();
    const ignoreMode = asyncBatchDebounce(fn, 100, { onAbort: 'ignore', onError });
    const ign1 = ignoreMode('x');
    ignoreMode.cancel();
    await expect(ign1).resolves.toBeUndefined();
    expect(onError).not.toHaveBeenCalled();

    const controller = new AbortController();
    const removeSpy = jest.spyOn(controller.signal, 'removeEventListener');
    const sigBatch = asyncBatchDebounce(fn, 100, { signal: controller.signal });
    const s1 = sigBatch('before');
    controller.abort('stop');
    await expect(s1).rejects.toMatchObject({ name: 'AbortError' });
    await expect(sigBatch('after')).rejects.toMatchObject({ name: 'AbortError' });
    sigBatch.dispose();
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));

    // Pre-aborted with onAbort: 'ignore' resolves undefined
    const pre = asyncBatchDebounce(fn, 100, { signal: controller.signal, onAbort: 'ignore' });
    await expect(pre('nope')).resolves.toBeUndefined();
    await expect(pre.flush()).resolves.toBeUndefined();
  });

  it('invokes onError on non-abort failure and handles sync throw and onSuccess throw cleanly', async () => {
    const onError = jest.fn();
    const failure = new Error('write failed');
    const b1 = asyncBatchDebounce(
      async (_signal: AbortSignal, _items: string[]) => {
        throw failure;
      },
      50,
      { onError }
    );

    const p1 = b1('a');
    const p1Check = expect(p1).rejects.toBe(failure);
    await jest.advanceTimersByTimeAsync(50);
    await p1Check;
    expect(onError).toHaveBeenCalledWith(failure, ['a']);

    const b2 = asyncBatchDebounce(
      async (_signal: AbortSignal, items: string[]) => items.length,
      50,
      {
        onSuccess: () => {
          throw new Error('cb boom');
        }
      }
    );
    const p2 = b2('x');
    const p2Check = expect(p2).rejects.toMatchObject({ message: 'cb boom' });
    await jest.advanceTimersByTimeAsync(50);
    await p2Check;
  });
});
