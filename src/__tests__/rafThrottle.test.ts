import { rafThrottle } from '../rafThrottle';

describe('rafThrottle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete (globalThis as any).requestAnimationFrame;
    delete (globalThis as any).cancelAnimationFrame;
  });

  it('coalesces multiple calls in the same frame using requestAnimationFrame and passes latest args', () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;

    (globalThis as any).requestAnimationFrame = jest.fn((cb: FrameRequestCallback) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    });
    (globalThis as any).cancelAnimationFrame = jest.fn((id: number) => {
      callbacks.delete(id);
    });

    const fn = jest.fn((x: number) => x * 10);
    const throttled = rafThrottle(fn);

    throttled(1);
    throttled(2);
    throttled(3);

    expect(throttled.pending).toBe(true);
    expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(fn).not.toHaveBeenCalled();

    // Trigger animation frame
    const cb = callbacks.get(1)!;
    callbacks.delete(1);
    cb(16);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(3);
    expect(throttled.pending).toBe(false);
  });

  it('supports flush() and cancel() with requestAnimationFrame', () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;

    (globalThis as any).requestAnimationFrame = jest.fn((cb: FrameRequestCallback) => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    });
    (globalThis as any).cancelAnimationFrame = jest.fn((id: number) => {
      callbacks.delete(id);
    });

    const fn = jest.fn((msg: string) => `done:${msg}`);
    const throttled = rafThrottle(fn);

    throttled('a');
    expect(throttled.flush()).toBe('done:a');
    expect(globalThis.cancelAnimationFrame).toHaveBeenCalledWith(1);
    expect(throttled.pending).toBe(false);

    throttled('b');
    throttled.cancel();
    expect(globalThis.cancelAnimationFrame).toHaveBeenCalledWith(2);
    expect(throttled.pending).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('falls back to setTimeout(..., 16) when requestAnimationFrame is unavailable', () => {
    delete (globalThis as any).requestAnimationFrame;
    delete (globalThis as any).cancelAnimationFrame;

    const fn = jest.fn((v: string) => v);
    const throttled = rafThrottle(fn);

    throttled('frame-1');
    throttled('frame-2');
    expect(throttled.pending).toBe(true);

    jest.advanceTimersByTime(15);
    expect(fn).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('frame-2');
    expect(throttled.pending).toBe(false);
  });
});
