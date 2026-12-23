// Regression tests for the 1.8.1 third review pass.
import { asyncDebounce, asyncThrottle, rateLimit } from '../index';

/** Lets pending promise reactions and timers queued with 0 ms run. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

describe('subscribe() listener errors are isolated (R3-1)', () => {
  const g = globalThis as { reportError?: (error: unknown) => void };
  const original = g.reportError;
  let reported: unknown[];

  beforeEach(() => {
    reported = [];
    g.reportError = (error: unknown) => {
      reported.push(error);
    };
  });

  afterEach(() => {
    if (original) g.reportError = original;
    else delete g.reportError;
  });

  it.each([
    ['asyncDebounce', asyncDebounce],
    ['asyncThrottle', asyncThrottle]
  ] as const)(
    '%s: a throwing listener neither throws into the caller nor strands the call',
    async (_name, factory) => {
      const fn = jest.fn(async (_signal: AbortSignal, x: number) => x * 2);
      const limited = factory(fn, 0);
      const seen: number[] = [];
      limited.subscribe(() => {
        throw new Error('listener boom');
      });
      limited.subscribe(() => {
        seen.push(1);
      });

      let promise!: Promise<number>;
      expect(() => {
        promise = limited(21);
      }).not.toThrow();
      await expect(promise).resolves.toBe(42);
      await settle();

      expect(fn).toHaveBeenCalledTimes(1);
      expect(limited.pending()).toBe(false);
      expect(limited.getState().running).toBe(false);
      // The other listener kept being notified and the error was reported asynchronously.
      expect(seen.length).toBeGreaterThan(0);
      expect(reported.length).toBeGreaterThan(0);
      expect((reported[0] as Error).message).toBe('listener boom');
    }
  );
});

describe('rateLimit fixed window keeps used units when the clock goes back (R3-2)', () => {
  it('does not reset the quota on a clock rollback', () => {
    let now = 1_000;
    const fn = jest.fn();
    const limited = rateLimit(fn, { limit: 2, window: 1_000, windowType: 'fixed', now: () => now });
    limited();
    limited();
    limited();
    expect(fn).toHaveBeenCalledTimes(2);

    now = 500; // clock moved backwards
    limited();
    limited();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(limited.remaining()).toBe(0);
    expect(limited.msUntilNextSlot()).toBe(1_000);

    now = 1_500; // a full window after the restart point
    expect(limited.remaining()).toBe(2);
    limited();
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('rateLimit ignores non-finite clock values (R3 review N-3)', () => {
  it.each(['fixed', 'sliding'] as const)('%s: a NaN from now() never locks the limiter', (windowType) => {
    let now = Number.NaN;
    const fn = jest.fn();
    const limited = rateLimit(fn, { limit: 1, window: 1_000, windowType, now: () => now });
    limited();
    limited();
    expect(fn).toHaveBeenCalledTimes(1);
    now = 5_000; // the clock works again: more than a window has passed
    expect(limited.remaining()).toBe(1);
    limited();
    expect(fn).toHaveBeenCalledTimes(2);
    now = Number.POSITIVE_INFINITY; // treated as no time passed
    limited();
    expect(fn).toHaveBeenCalledTimes(2);
    now = 6_000;
    limited();
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
