/**
 * @jest-environment @happy-dom/jest-environment
 */
/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-nocheck -- real React (no @types/react installed; src/react-ambient.d.ts only covers hooks)
//
// Tests the React subpath against REAL React + react-dom (19 by default; CI also runs this file
// with React 18 installed), using Testing Library, StrictMode and react-dom/server.
import React from 'react';
import { renderToString } from 'react-dom/server';
import { act, render } from '@testing-library/react';
import {
  useAsyncDebounce,
  useDebouncedCallback,
  useDebouncedValue,
  useThrottledCallback,
  useThrottledValue
} from '../react';

const h = React.createElement;
// Captured before fake timers are installed: lets Node's unhandled-rejection detection run.
const realSetImmediate = setImmediate;
const macrotask = () => new Promise((resolve) => realSetImmediate(resolve));

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

function wrap(node: unknown, strict: boolean) {
  return strict ? h(React.StrictMode, null, node) : node;
}

// A child that calls the function it receives from its parent in its own mount effect.
// Child effects run BEFORE the parent's effects, i.e. before the hook's own effect.
function CallOnMount({ fn, arg }: { fn: (x: string) => unknown; arg: string }) {
  React.useEffect(() => {
    fn(arg);
  }, [fn, arg]);
  return null;
}

describe.each([false, true])('real React (StrictMode=%s)', (strict) => {
  it('useDebouncedCallback runs a call made from a child mount effect exactly once', () => {
    const saved: string[] = [];
    function Parent() {
      const save = useDebouncedCallback((x: string) => saved.push(x), 50);
      return h(CallOnMount, { fn: save, arg: 'initial' });
    }
    render(wrap(h(Parent), strict));
    act(() => {
      jest.advanceTimersByTime(60);
    });
    expect(saved).toEqual(['initial']);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('useThrottledCallback runs a leading call made from a child mount effect', () => {
    const ran: string[] = [];
    function Parent() {
      const fn = useThrottledCallback((x: string) => ran.push(x), 50, { trailing: false });
      return h(CallOnMount, { fn, arg: 'x' });
    }
    render(wrap(h(Parent), strict));
    // StrictMode's simulated unmount disposes the limiter and re-runs the child effect, which
    // calls a fresh limiter (React intentionally double-invokes effects in development).
    expect(ran).toEqual(strict ? ['x', 'x'] : ['x']);
    act(() => {
      jest.advanceTimersByTime(60);
    });
    expect(ran).toEqual(strict ? ['x', 'x'] : ['x']);
  });

  it('useAsyncDebounce resolves a call made from a child mount effect and updates state', async () => {
    const results: string[] = [];
    const errors: string[] = [];
    let latestState: any;
    function Child({ search }: { search: (q: string) => Promise<string> }) {
      React.useEffect(() => {
        search('q').then(
          (v) => results.push(v),
          (e) => errors.push(e.name)
        );
      }, [search]);
      return null;
    }
    function Parent() {
      const search = useAsyncDebounce(async (_signal: AbortSignal, q: string) => `R:${q}`, 20);
      latestState = search.state;
      return h(Child, { search });
    }
    render(wrap(h(Parent), strict));
    await act(async () => {
      jest.advanceTimersByTime(30);
    });
    expect(results).toEqual(['R:q']);
    // StrictMode's simulated unmount cancels the first call; the re-run child effect calls again.
    expect(errors).toEqual(strict ? ['AbortError'] : []);
    expect(latestState.executionCount).toBe(1);
    expect(latestState.pending).toBe(false);
  });

  it('keeps the effect-made call pending through StrictMode and cancels it on real unmount', () => {
    const saved: string[] = [];
    let api: any;
    function Parent() {
      api = useDebouncedCallback((x: string) => saved.push(x), 50);
      return h(CallOnMount, { fn: api, arg: 'a' });
    }
    const view = render(wrap(h(Parent), strict));
    expect(api.isPending()).toBe(true);
    view.unmount();
    expect(api.isPending()).toBe(false);
    // After the unmount is confirmed (next microtask), calls are ignored.
    return Promise.resolve().then(async () => {
      expect(api('after-unmount')).toBeUndefined();
      // Queued for one microtask (an <Activity> could re-show the tree in this commit), then dropped.
      await Promise.resolve();
      expect(api.isPending()).toBe(false);
      act(() => {
        jest.advanceTimersByTime(100);
      });
      expect(saved).toEqual([]);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  it('disposes a limiter created by a call from a child unmount cleanup (no leaked timer)', async () => {
    const saved: string[] = [];
    function Child({ fn }: { fn: (x: string) => unknown }) {
      React.useEffect(() => () => {
        fn('from-cleanup');
      }, [fn]);
      return null;
    }
    function Parent() {
      const save = useDebouncedCallback((x: string) => saved.push(x), 50);
      return h(Child, { fn: save });
    }
    const view = render(wrap(h(Parent), strict));
    view.unmount();
    await Promise.resolve();
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(saved).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('ignores a leading-edge call made from a child unmount cleanup (#4)', async () => {
    const saved: string[] = [];
    function Child({ fn }: { fn: (x: string) => unknown }) {
      React.useEffect(() => () => {
        fn('from-cleanup');
      }, [fn]);
      return null;
    }
    function Parent() {
      const save = useThrottledCallback((x: string) => saved.push(x), 50);
      return h(Child, { fn: save });
    }
    const view = render(wrap(h(Parent), strict));
    // StrictMode's simulated unmount runs the child cleanup once; that call is replayed on the
    // re-attached limiter (the component is still mounted).
    expect(saved).toEqual(strict ? ['from-cleanup'] : []);
    view.unmount();
    await Promise.resolve();
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(saved).toEqual(strict ? ['from-cleanup'] : []);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('useAsyncDebounce: a call from a child unmount cleanup is never invoked (#4)', async () => {
    const invoked: string[] = [];
    const outcomes: string[] = [];
    function Child({ run }: { run: (q: string) => Promise<string> }) {
      React.useEffect(() => () => {
        run('cleanup').then(
          (v) => outcomes.push(`ok:${v}`),
          (e) => outcomes.push(e.name)
        );
      }, [run]);
      return null;
    }
    function Parent() {
      const run = useAsyncDebounce(async (_signal: AbortSignal, q: string) => {
        invoked.push(q);
        return q;
      }, 0, { leading: true });
      return h(Child, { run });
    }
    const view = render(wrap(h(Parent), strict));
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    invoked.length = 0;
    outcomes.length = 0;
    view.unmount();
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    expect(invoked).toEqual([]);
    expect(outcomes).toEqual(['AbortError']);
  });

  it('a child layout effect sees the latest callback on every commit (#5)', () => {
    const calls: number[] = [];
    function Child({ fn, n }: { fn: (n: number) => unknown; n: number }) {
      React.useLayoutEffect(() => {
        fn(n);
      }, [fn, n]);
      return null;
    }
    function Parent({ n }: { n: number }) {
      // Each render's callback records its own render value, so a stale ref records the old one.
      const throttled = useThrottledCallback(() => calls.push(n), 0);
      return h(Child, { fn: throttled, n });
    }
    const view = render(wrap(h(Parent, { n: 1 }), strict));
    act(() => {
      jest.advanceTimersByTime(10);
    });
    view.rerender(wrap(h(Parent, { n: 2 }), strict));
    act(() => {
      jest.advanceTimersByTime(10);
    });
    expect(Array.from(new Set(calls))).toEqual([1, 2]);
  });

  it('recreates the limiter when timing options change (old pending call is cancelled)', () => {
    const saved: string[] = [];
    let api: any;
    function Parent({ wait }: { wait: number }) {
      api = useDebouncedCallback((x: string) => saved.push(x), wait);
      return null;
    }
    const view = render(wrap(h(Parent, { wait: 50 }), strict));
    act(() => {
      api('first');
    });
    view.rerender(wrap(h(Parent, { wait: 10 }), strict));
    act(() => {
      api('second');
      jest.advanceTimersByTime(20);
    });
    expect(saved).toEqual(['second']);
  });

  it('useDebouncedValue settles to the latest value', () => {
    let seen: string | undefined;
    function V({ v }: { v: string }) {
      seen = useDebouncedValue(v, 30);
      return null;
    }
    const view = render(wrap(h(V, { v: 'a' }), strict));
    view.rerender(wrap(h(V, { v: 'b' }), strict));
    expect(seen).toBe('a');
    act(() => {
      jest.advanceTimersByTime(40);
    });
    expect(seen).toBe('b');
  });
});

describe.each([false, true])('queued calls while the effect is detached (StrictMode=%s)', (strict) => {
  let unhandled: unknown[];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  beforeEach(() => {
    unhandled = [];
    process.on('unhandledRejection', onUnhandled);
  });
  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
  });

  // A child that calls its parent's hook in an effect re-run by a parent option change:
  // the parent's effect is detached at that moment, so the call is queued.
  function CallOnChange({ fn, wait, then }: { fn: any; wait: number; then?: (fn: any) => void }) {
    React.useEffect(() => {
      fn(`w${wait}`);
      then?.(fn);
    }, [fn, wait]);
    return null;
  }

  it('A: superseded replayed useAsyncDebounce calls never cause unhandled rejections', async () => {
    let run: any;
    const results: string[] = [];
    function Parent({ wait }: { wait: number }) {
      run = useAsyncDebounce(async (_signal: AbortSignal, q: string) => {
        results.push(q);
        return q;
      }, wait);
      return h(CallOnChange, { fn: run, wait });
    }
    const view = render(wrap(h(Parent, { wait: 20 }), strict));
    view.rerender(wrap(h(Parent, { wait: 30 }), strict));
    act(() => {
      void run('user'); // supersedes the replayed call (fire-and-forget)
    });
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await macrotask();
    expect(results).toEqual(['user']);
    expect(unhandled).toEqual([]);
    view.unmount();
    await macrotask();
    expect(unhandled).toEqual([]);
  });

  it('B: a throwing callback during replay keeps the queue, the cleanup and reports the error', async () => {
    const reported: string[] = [];
    const original = globalThis.reportError;
    globalThis.reportError = (e: Error) => reported.push(e.message);
    try {
      const ran: string[] = [];
      let api: any;
      function Parent({ wait }: { wait: number }) {
        api = useThrottledCallback((x: string) => {
          ran.push(x);
          if (x === 'w20') throw new Error(`cb:${x}`);
        }, wait);
        return h(CallOnChange, { fn: api, wait, then: (fn: any) => fn('second') });
      }
      const view = render(wrap(h(Parent, { wait: 10 }), strict));
      act(() => {
        jest.advanceTimersByTime(50);
      });
      ran.length = 0;
      reported.length = 0;
      // Option change: both child calls are queued and replayed by the parent's effect.
      view.rerender(wrap(h(Parent, { wait: 20 }), strict));
      act(() => {
        jest.advanceTimersByTime(50);
      });
      expect(ran).toEqual(['w20', 'second']);
      expect(reported).toEqual(['cb:w20']);
      view.unmount();
      await Promise.resolve();
      expect(api('after-unmount')).toBeUndefined();
      await Promise.resolve();
      act(() => {
        jest.advanceTimersByTime(100);
      });
      expect(ran).toEqual(['w20', 'second']);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      globalThis.reportError = original;
    }
  });

  it('A: a replayed call whose onError throws behaves like the core (rejects with it, unhandled)', async () => {
    const outcomes: string[] = [];
    const catchSpies: jest.SpyInstance[] = [];
    let run: any;
    let onErrorThrows = true;
    function Parent({ wait }: { wait: number }) {
      run = useAsyncDebounce(
        async (_signal: AbortSignal, q: string) => {
          throw new Error(`fail:${q}`);
        },
        wait,
        {
          onError: (e: Error) => {
            if (onErrorThrows) throw new Error(`onError:${e.message}`);
          }
        }
      );
      return h(Caller, { run, wait });
    }
    function Caller({ run: r, wait }: { run: any; wait: number }) {
      React.useEffect(() => {
        if (wait === 10) return;
        const p = r(`w${wait}`);
        if (wait === 20) p.catch((e: Error) => outcomes.push(e.message)); // awaited
        else {
          // Unawaited by the app: was it marked handled (the library's noop `.catch`)? The test's
          // own `.then(undefined, ...)` only keeps Jest from failing on the unhandled rejection.
          catchSpies.push(jest.spyOn(p, 'catch'));
          p.then(undefined, () => undefined);
        }
      }, [r, wait]);
      return null;
    }
    const view = render(wrap(h(Parent, { wait: 10 }), strict));
    // Awaited replayed call: receives the error thrown by onError.
    view.rerender(wrap(h(Parent, { wait: 20 }), strict));
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await macrotask();
    expect(outcomes).toEqual(['onError:fail:w20']);
    // Unawaited replayed call: onError throws -> NOT marked handled (unhandled), like the core.
    view.rerender(wrap(h(Parent, { wait: 30 }), strict));
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await macrotask();
    expect(catchSpies.length).toBeGreaterThan(0);
    expect(catchSpies.every((spy) => spy.mock.calls.length === 0)).toBe(true);
    // onError returning normally -> marked handled.
    onErrorThrows = false;
    catchSpies.length = 0;
    view.rerender(wrap(h(Parent, { wait: 40 }), strict));
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await macrotask();
    expect(catchSpies.length).toBeGreaterThan(0);
    expect(catchSpies.every((spy) => spy.mock.calls.length === 1)).toBe(true);
    expect(unhandled).toEqual([]);
    view.unmount();
  });

  it('A: primitive rejections and onError follow the core per call (registry keyed by promise)', async () => {
    const spies: jest.SpyInstance[] = [];
    let onErrorThrows = false;
    function Parent({ wait }: { wait: number }) {
      const run = useAsyncDebounce(
        async () => {
          throw 'prim';
        },
        wait,
        {
          onError: () => {
            if (onErrorThrows) throw 'from-onError';
          }
        }
      );
      React.useEffect(() => {
        if (wait === 10) return;
        const p = run();
        spies.push(jest.spyOn(p, 'catch'));
        p.then(undefined, () => undefined);
      }, [run, wait]);
      return null;
    }
    const view = render(wrap(h(Parent, { wait: 10 }), strict));
    view.rerender(wrap(h(Parent, { wait: 20 }), strict));
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await macrotask();
    // onError returned normally for a primitive rejection: handled, like the core.
    expect(spies.length).toBeGreaterThan(0);
    expect(spies.every((spy) => spy.mock.calls.length === 1)).toBe(true);
    spies.length = 0;
    onErrorThrows = true;
    view.rerender(wrap(h(Parent, { wait: 30 }), strict));
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await macrotask();
    expect(spies.length).toBeGreaterThan(0);
    expect(spies.every((spy) => spy.mock.calls.length === 0)).toBe(true);
    view.unmount();
  });

  it('C: cancel / flush / isPending / dispose see queued calls', async () => {
    const ran: string[] = [];
    const seen: Record<string, unknown> = {};
    let mode: 'cancel' | 'flush' | 'dispose' = 'cancel';
    function Parent({ wait }: { wait: number }) {
      const api = useDebouncedCallback((x: string) => ran.push(x), wait);
      return h(CallOnChange, {
        fn: api,
        wait,
        then: (fn: any) => {
          if (wait === 10) return;
          seen[`pending-${mode}`] = fn.isPending();
          if (mode === 'cancel') fn.cancel();
          else if (mode === 'flush') fn.flush();
          else fn.dispose();
          seen[`after-${mode}`] = fn.isPending();
          seen[`ran-${mode}`] = [...ran];
        }
      });
    }
    const view = render(wrap(h(Parent, { wait: 10 }), strict));
    act(() => {
      jest.advanceTimersByTime(50);
    });
    ran.length = 0;
    view.rerender(wrap(h(Parent, { wait: 20 }), strict));
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(ran).toEqual([]);
    expect(seen['pending-cancel']).toBe(true);
    expect(seen['after-cancel']).toBe(false);

    mode = 'flush';
    view.rerender(wrap(h(Parent, { wait: 30 }), strict));
    // Detached: flush() is deferred to the re-attach in the same commit (never runs while the
    // component may be gone), so the call ran by the end of the commit, before its `wait`.
    expect(seen['ran-flush']).toEqual([]);
    expect(ran).toEqual(['w30']);
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(ran).toEqual(['w30']); // and not again later

    mode = 'dispose';
    view.rerender(wrap(h(Parent, { wait: 40 }), strict));
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(ran).toEqual(['w30']);
    expect(seen['after-dispose']).toBe(false);
    view.unmount();
  });

  it('C: fn(x); fn.flush() after a real unmount never runs (sync + async)', async () => {
    const ran: string[] = [];
    let d: any;
    let t: any;
    let a: any;
    function Parent() {
      d = useDebouncedCallback((x: string) => ran.push(`d:${x}`), 50);
      t = useThrottledCallback((x: string) => ran.push(`t:${x}`), 50);
      a = useAsyncDebounce(async (_s: AbortSignal, x: string) => {
        ran.push(`a:${x}`);
        return x;
      }, 50);
      return null;
    }
    const view = render(wrap(h(Parent), strict));
    view.unmount();
    await Promise.resolve();
    // Right after unmount (unmount check pending) and long after it.
    for (const tick of [0, 1]) {
      if (tick) await macrotask();
      d('late');
      d.flush();
      t('late');
      t.flush();
      const outcome = a('late').then(
        () => 'ok',
        (e: Error) => e.name
      );
      void a.flush();
      act(() => {
        jest.advanceTimersByTime(100);
      });
      await macrotask();
      expect(await outcome).toBe('AbortError');
    }
    expect(ran).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('C: save(x); save.flush() in a child cleanup does not save after a real unmount', async () => {
    const saved: string[] = [];
    function Child({ save }: { save: any }) {
      React.useEffect(
        () => () => {
          save('bye');
          save.flush();
        },
        [save]
      );
      return null;
    }
    function Parent() {
      const save = useDebouncedCallback((x: string) => saved.push(x), 50);
      return h(Child, { save });
    }
    const view = render(wrap(h(Parent), strict));
    // Development only: StrictMode's simulated unmount replays (and flushes) the cleanup call.
    expect(saved).toEqual(strict ? ['bye'] : []);
    view.unmount();
    await Promise.resolve();
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(saved).toEqual(strict ? ['bye'] : []);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('C: useAsyncDebounce cancel() of a queued call rejects it without invoking fn', async () => {
    const invoked: string[] = [];
    const outcomes: string[] = [];
    function Parent({ wait }: { wait: number }) {
      const run = useAsyncDebounce(async (_signal: AbortSignal, q: string) => {
        invoked.push(q);
        return q;
      }, wait);
      React.useEffect(() => {
        if (wait === 10) return;
        run('queued').then(
          (v: string) => outcomes.push(`ok:${v}`),
          (e: Error) => outcomes.push(e.name)
        );
        run.cancel();
      }, [run, wait]);
      return null;
    }
    const view = render(wrap(h(Parent, { wait: 10 }), strict));
    view.rerender(wrap(h(Parent, { wait: 20 }), strict));
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    expect(invoked).toEqual([]);
    expect(outcomes.every((o) => o === 'AbortError')).toBe(true);
    expect(outcomes.length).toBeGreaterThan(0);
    await macrotask();
    expect(unhandled).toEqual([]);
    view.unmount();
  });

  const Activity = React.Activity ?? React.unstable_Activity;
  (Activity ? it : it.skip)('D: a child mount-effect call after <Activity> re-shows is honoured', async () => {
    const outcomes: string[] = [];
    function Child({ run }: { run: any }) {
      React.useEffect(() => {
        run('m').then(
          (v: string) => outcomes.push(`ok:${v}`),
          (e: Error) => outcomes.push(e.name)
        );
      }, [run]);
      return null;
    }
    function Parent() {
      const run = useAsyncDebounce(async (_signal: AbortSignal, q: string) => q, 0);
      return h(Child, { run });
    }
    const view = render(wrap(h(Activity, { mode: 'visible' }, h(Parent)), strict));
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    view.rerender(wrap(h(Activity, { mode: 'hidden' }, h(Parent)), strict));
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    outcomes.length = 0;
    view.rerender(wrap(h(Activity, { mode: 'visible' }, h(Parent)), strict));
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    expect(outcomes).toContain('ok:m');
    view.unmount();
  });
});

describe('server rendering (react-dom/server)', () => {
  it('creates no timers when a callback hook is called during server render', () => {
    const realWindow = globalThis.window;
    // Simulate a server runtime: no `window`.
    delete (globalThis as any).window;
    try {
      const calls: string[] = [];
      function Page() {
        const save = useDebouncedCallback((x: string) => calls.push(x), 10);
        const search = useAsyncDebounce(async (_s: AbortSignal, q: string) => q, 10);
        save('render');
        search('render').catch(() => undefined);
        return h('span', null, String(search.state.pending));
      }
      expect(renderToString(h(Page))).toBe('<span>false</span>');
      expect(jest.getTimerCount()).toBe(0);
      expect(calls).toEqual([]);
    } finally {
      (globalThis as any).window = realWindow;
    }
  });
});

describe.each([false, true])('useAsyncDebounce isolates throwing subscribe() listeners (StrictMode=%s)', (strict) => {
  const g = globalThis as { reportError?: (error: unknown) => void };
  let original: typeof g.reportError;
  let reported: unknown[];

  beforeEach(() => {
    original = g.reportError;
    reported = [];
    g.reportError = (error: unknown) => {
      reported.push(error);
    };
  });

  afterEach(() => {
    if (original) g.reportError = original;
    else delete g.reportError;
  });

  it('later listeners still run; mount effects, calls and unmount do not throw', async () => {
    let seen = 0;
    let api: { (q: string): Promise<string> } | undefined;
    // Subscribes a throwing listener, then a normal one, in its mount effect (before the parent's
    // effect attaches the limiter and notifies).
    function Child({ fn }) {
      React.useEffect(() => {
        const offA = fn.subscribe(() => {
          throw new Error('listener boom');
        });
        const offB = fn.subscribe(() => {
          seen += 1;
        });
        return () => {
          offA();
          offB();
        };
      }, [fn]);
      return null;
    }
    function Parent() {
      const search = useAsyncDebounce(async (_signal: AbortSignal, q: string) => q.toUpperCase(), 10);
      api = search;
      return h(Child, { fn: search });
    }

    let view;
    expect(() => {
      view = render(wrap(h(Parent), strict));
    }).not.toThrow();

    let result: Promise<string> | undefined;
    expect(() => {
      act(() => {
        result = api!('abc');
      });
    }).not.toThrow();
    await act(async () => {
      jest.advanceTimersByTime(20);
    });
    await expect(result).resolves.toBe('ABC');
    expect(seen).toBeGreaterThan(0);
    expect(reported.length).toBeGreaterThan(0);
    expect((reported[0] as Error).message).toBe('listener boom');

    expect(() => view.unmount()).not.toThrow();
  });
});

// 1.8.2: an equal value (by `equalityFn`) recreated by unrelated re-renders while a value is
// pending must not restart the debounce timer (before, the value never settled).
describe.each([false, true])('equalityFn while a value is pending (StrictMode=%s)', (strict) => {
  const byId = (a: { id: number }, b: { id: number }) => a.id === b.id;
  const wrapS = (node: unknown) => (strict ? h(React.StrictMode, null, node) : node);

  it('useDebouncedValue: re-renders with an equal (recreated) object do not restart the timer', () => {
    const seen: number[] = [];
    function C({ id, tick }: { id: number; tick: number }) {
      // A new object on every render (e.g. filters built inline), equal by id.
      const v = useDebouncedValue({ id, tick }, 100, { equalityFn: byId });
      seen.push(v.id);
      return null;
    }
    const r = render(wrapS(h(C, { id: 1, tick: 0 })));
    r.rerender(wrapS(h(C, { id: 2, tick: 0 })));
    // Unrelated re-renders every 40 ms; the id stays 2.
    for (let t = 1; t <= 5; t++) {
      act(() => {
        jest.advanceTimersByTime(40);
      });
      r.rerender(wrapS(h(C, { id: 2, tick: t })));
    }
    // 200 ms after the id changed to 2 (wait 100): it must have been committed.
    expect(seen[seen.length - 1]).toBe(2);
    r.unmount();
  });

  it('useThrottledValue (trailing): equal re-renders do not postpone the trailing update', () => {
    const seen: number[] = [];
    function C({ id, tick }: { id: number; tick: number }) {
      const v = useThrottledValue({ id, tick }, 100, { equalityFn: byId, leading: false });
      seen.push(v.id);
      return null;
    }
    const r = render(wrapS(h(C, { id: 1, tick: 0 })));
    r.rerender(wrapS(h(C, { id: 2, tick: 0 })));
    for (let t = 1; t <= 5; t++) {
      act(() => {
        jest.advanceTimersByTime(40);
      });
      r.rerender(wrapS(h(C, { id: 2, tick: t })));
    }
    expect(seen[seen.length - 1]).toBe(2);
    r.unmount();
  });
});
