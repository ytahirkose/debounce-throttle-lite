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
  useThrottledCallback
} from '../react';

const h = React.createElement;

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
    return Promise.resolve().then(() => {
      expect(api('after-unmount')).toBeUndefined();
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
