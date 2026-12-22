// Minimal React 18/19 hook harness supporting StrictMode double-effects and SSR snapshots,
// since `react` is an optional peerDependency not installed in devDependencies.
interface HookSlot {
  kind: 'state' | 'ref' | 'effect' | 'callback' | 'syncStore';
  value?: any;
  deps?: readonly unknown[];
  cleanup?: (() => void) | void;
  effect?: () => void | (() => void);
  unsubscribe?: () => void;
}

let ssrMode = false;
let currentSlots: HookSlot[] = [];
let slotIndex = 0;
let renderCount = 0;
let pendingEffects: HookSlot[] = [];

function depsEqual(a?: readonly unknown[], b?: readonly unknown[]): boolean {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

const mockReact = {
  useState<S>(init: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void] {
    const idx = slotIndex++;
    if (!currentSlots[idx]) {
      currentSlots[idx] = {
        kind: 'state',
        value: typeof init === 'function' ? (init as () => S)() : init
      };
    }
    const slot = currentSlots[idx];
    const setState = (next: S | ((prev: S) => S)) => {
      const resolved =
        typeof next === 'function' ? (next as (prev: S) => S)(slot.value) : next;
      if (!Object.is(slot.value, resolved)) {
        slot.value = resolved;
        renderCount += 1;
      }
    };
    return [slot.value as S, setState];
  },
  useRef<T>(init: T): { current: T } {
    const idx = slotIndex++;
    if (!currentSlots[idx]) {
      currentSlots[idx] = { kind: 'ref', value: { current: init } };
    }
    return currentSlots[idx].value as { current: T };
  },
  useCallback<T extends (...args: any[]) => any>(cb: T, deps: readonly unknown[]): T {
    const idx = slotIndex++;
    const prev = currentSlots[idx];
    if (!prev || !depsEqual(prev.deps, deps)) {
      currentSlots[idx] = { kind: 'callback', value: cb, deps };
    }
    return currentSlots[idx].value as T;
  },
  // Insertion effects run before every other effect; the mock runs them during render.
  useInsertionEffect(effect: () => void | (() => void)): void {
    if (!ssrMode) effect();
  },
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
    const idx = slotIndex++;
    if (ssrMode) return;
    const prev = currentSlots[idx];
    if (!prev || deps === undefined || !depsEqual(prev.deps, deps)) {
      const slot: HookSlot = prev ?? { kind: 'effect' };
      slot.effect = effect;
      slot.deps = deps;
      currentSlots[idx] = slot;
      pendingEffects.push(slot);
    }
  },
  useSyncExternalStore<T>(
    subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T,
    getServerSnapshot?: () => T
  ): T {
    const idx = slotIndex++;
    if (ssrMode) {
      return getServerSnapshot ? getServerSnapshot() : getSnapshot();
    }
    const snap = getSnapshot();
    if (!currentSlots[idx]) {
      const slot: HookSlot = { kind: 'syncStore', value: snap };
      slot.unsubscribe = subscribe(() => {
        const next = getSnapshot();
        if (!Object.is(slot.value, next)) {
          slot.value = next;
          renderCount += 1;
        }
      });
      currentSlots[idx] = slot;
    } else {
      currentSlots[idx].value = snap;
    }
    return currentSlots[idx].value as T;
  }
};

jest.mock('react', () => mockReact, { virtual: true });

import {
  useAsyncDebounce,
  useDebouncedCallback,
  useDebouncedValue,
  useThrottledCallback,
  useThrottledValue
} from '../react';

function renderHook<T>(fn: () => T, options: { strictMode?: boolean; ssr?: boolean } = {}) {
  currentSlots = [];
  pendingEffects = [];
  renderCount = 0;
  ssrMode = Boolean(options.ssr);

  let result!: T;
  let lastRender = fn;

  const flushEffects = (strictFirstMount = false) => {
    const toRun = pendingEffects;
    pendingEffects = [];
    for (const slot of toRun) {
      if (typeof slot.cleanup === 'function') {
        slot.cleanup();
      }
      slot.cleanup = slot.effect?.();
    }
    if (strictFirstMount && !ssrMode) {
      for (const slot of toRun) {
        if (typeof slot.cleanup === 'function') {
          slot.cleanup();
        }
        slot.cleanup = slot.effect?.();
      }
    }
  };

  const render = (nextFn: () => T = lastRender, strictFirstMount = false): T => {
    lastRender = nextFn;
    slotIndex = 0;
    result = nextFn();
    flushEffects(strictFirstMount);
    return result;
  };

  const unmount = () => {
    for (const slot of currentSlots) {
      if (!slot) continue;
      if (typeof slot.cleanup === 'function') {
        slot.cleanup();
        slot.cleanup = undefined;
      }
      if (slot.unsubscribe) {
        slot.unsubscribe();
        slot.unsubscribe = undefined;
      }
    }
  };

  render(fn, Boolean(options.strictMode));
  return {
    get current() {
      return result;
    },
    get renders() {
      return renderCount;
    },
    rerender: (nextFn: () => T = lastRender) => render(nextFn, false),
    unmount
  };
}

describe('debounce-throttle-lite/react hooks', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    ssrMode = false;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('useDebouncedValue debounces updates, handles function values, StrictMode, SSR, and unmount cleanup', () => {
    // SSR mode returns initial value synchronously without running effects
    const ssr = renderHook(() => useDebouncedValue('initial', 100), { ssr: true });
    expect(ssr.current).toBe('initial');
    ssr.unmount();

    // StrictMode mount -> double effect -> update -> wait -> unmount
    let value = 'a';
    const hook = renderHook(() => useDebouncedValue(value, 100), { strictMode: true });
    expect(hook.current).toBe('a');

    value = 'ab';
    hook.rerender();
    expect(hook.current).toBe('a');

    value = 'abc';
    hook.rerender();
    jest.advanceTimersByTime(99);
    hook.rerender();
    expect(hook.current).toBe('a');

    jest.advanceTimersByTime(1);
    hook.rerender();
    expect(hook.current).toBe('abc');

    // Unmount cancels pending update
    value = 'never';
    hook.rerender();
    hook.unmount();
    jest.advanceTimersByTime(200);
    expect(hook.current).toBe('abc');

    // Function value safety (not invoked as React state updater)
    const f1 = () => 1;
    const f2 = () => 2;
    let fnVal: () => number = f1;
    const fnHook = renderHook(() => useDebouncedValue(fnVal, 50));
    expect(fnHook.current).toBe(f1);
    fnVal = f2;
    fnHook.rerender();
    jest.advanceTimersByTime(50);
    fnHook.rerender();
    expect(fnHook.current).toBe(f2);
    fnHook.unmount();
  });

  it('useThrottledValue throttles updates with SSR and StrictMode safety', () => {
    const ssr = renderHook(() => useThrottledValue(42, 100), { ssr: true });
    expect(ssr.current).toBe(42);
    ssr.unmount();

    let count = 0;
    const hook = renderHook(() => useThrottledValue(count, 100), { strictMode: true });
    expect(hook.current).toBe(0);

    count = 1;
    hook.rerender();
    hook.rerender(); // leading executes immediately on change
    expect(hook.current).toBe(1);

    count = 2;
    hook.rerender();
    count = 3;
    hook.rerender();
    expect(hook.current).toBe(1);

    jest.advanceTimersByTime(100);
    hook.rerender();
    expect(hook.current).toBe(3);

    hook.unmount();
  });

  it('useDebouncedValue and useThrottledValue flush pending values when wait changes mid-flight', () => {
    let dVal = 'start';
    let dWait = 100;
    const dHook = renderHook(() => useDebouncedValue(dVal, dWait));
    expect(dHook.current).toBe('start');

    dVal = 'updated';
    dHook.rerender();
    jest.advanceTimersByTime(50);
    expect(dHook.current).toBe('start');

    // Change wait mid-debounce without changing value
    dWait = 80;
    dHook.rerender();
    jest.advanceTimersByTime(79);
    dHook.rerender();
    expect(dHook.current).toBe('start');
    jest.advanceTimersByTime(1);
    dHook.rerender();
    expect(dHook.current).toBe('updated');
    dHook.unmount();

    let tVal = 0;
    let tWait = 100;
    const tHook = renderHook(() => useThrottledValue(tVal, tWait));
    expect(tHook.current).toBe(0);

    tVal = 1;
    tHook.rerender();
    tHook.rerender(); // leading edge commits 1
    expect(tHook.current).toBe(1);

    tVal = 2;
    tHook.rerender();
    expect(tHook.current).toBe(1);

    // Change wait mid-throttle without changing value
    tWait = 60;
    tHook.rerender();
    tHook.rerender();
    expect(tHook.current).toBe(2);
    tHook.unmount();

    // Trailing-only throttle flushes after new wait when wait changes mid-flight
    let trVal = 10;
    let trWait = 100;
    const trHook = renderHook(() => useThrottledValue(trVal, trWait, { leading: false }));
    trVal = 20;
    trHook.rerender();
    jest.advanceTimersByTime(40);
    expect(trHook.current).toBe(10);

    trWait = 50;
    trHook.rerender();
    jest.advanceTimersByTime(49);
    trHook.rerender();
    expect(trHook.current).toBe(10);
    jest.advanceTimersByTime(1);
    trHook.rerender();
    expect(trHook.current).toBe(20);
    trHook.unmount();
  });

  it('useDebouncedCallback keeps stable identity, uses latest closure, and re-attaches AbortSignal in StrictMode', () => {
    const ssr = renderHook(() => useDebouncedCallback((x: number) => x * 2, 50), { ssr: true });
    expect(ssr.current.pending).toBe(false);
    expect(ssr.current.isPending()).toBe(false);
    expect(ssr.current(5)).toBeUndefined();
    expect(ssr.current.flush()).toBeUndefined();
    ssr.unmount();

    const controller = new AbortController();
    const calls: string[] = [];
    let prefix = 'v1';

    const hook = renderHook(
      () => useDebouncedCallback((msg: string) => calls.push(`${prefix}:${msg}`), 100, {
        signal: controller.signal
      }),
      { strictMode: true }
    );
    const ref1 = hook.current;

    ref1('hello');
    expect(ref1.pending).toBe(true);
    expect(ref1.isPending()).toBe(true);

    // Updating closure does not reset timer or change callback identity
    prefix = 'v2';
    hook.rerender();
    expect(hook.current).toBe(ref1);

    jest.advanceTimersByTime(100);
    expect(calls).toEqual(['v2:hello']);
    expect(ref1.pending).toBe(false);

    // External AbortSignal still works after StrictMode simulated remount
    ref1('aborted');
    expect(ref1.pending).toBe(true);
    controller.abort();
    expect(ref1.pending).toBe(false);
    jest.advanceTimersByTime(200);
    expect(calls).toEqual(['v2:hello']);

    if (typeof Symbol !== 'undefined' && 'dispose' in Symbol) {
      expect(ref1[Symbol.dispose]).toBe(ref1.dispose);
    }
    hook.unmount();
  });

  it('useAsyncDebounce drives reactive state, stays safe across inline callback rerenders, StrictMode, SSR, and unmount', async () => {
    const ssr = renderHook(
      () => useAsyncDebounce(async (_s: AbortSignal, q: string) => q, 50),
      { ssr: true }
    );
    expect(ssr.current.state).toEqual({
      pending: false,
      running: false,
      executionCount: 0,
      errorCount: 0,
      lastError: undefined,
      lastExecutionTime: undefined
    });
    await expect(ssr.current('x')).rejects.toMatchObject({ name: 'AbortError' });
    ssr.unmount();

    const onSuccessCalls: string[] = [];
    let suffix = 'A';
    const controller = new AbortController();
    let resolveWork!: (v: string) => void;
    const abortedSignals: AbortSignal[] = [];

    const hook = renderHook(
      () =>
        useAsyncDebounce(
          (signal: AbortSignal, _q: string) =>
            new Promise<string>((resolve, reject) => {
              signal.addEventListener('abort', () => {
                abortedSignals.push(signal);
                reject(signal.reason);
              });
              resolveWork = (v) => resolve(`${v}:${suffix}`);
            }),
          50,
          {
            signal: controller.signal,
            retry: {
              retries: 1,
              delay: (attempt) => attempt * 100,
              shouldRetry: () => true
            },
            onSuccess: (res) => onSuccessCalls.push(res)
          }
        ),
      { strictMode: true }
    );

    const p = hook.current('hi');
    expect(hook.current.state.pending).toBe(true);
    expect(hook.current.state.running).toBe(false);

    // Inline callbacks changing on re-render must NOT abort or reset active work
    suffix = 'B';
    hook.rerender();
    await jest.advanceTimersByTimeAsync(50);
    expect(hook.current.state.running).toBe(true);
    expect(hook.current.state.executionCount).toBe(1);
    expect(abortedSignals).toHaveLength(0);

    resolveWork('hi');
    await expect(p).resolves.toBe('hi:B');
    expect(onSuccessCalls).toEqual(['hi:B']);
    expect(hook.current.state.running).toBe(false);
    expect(hook.current.state.pending).toBe(false);

    // Unmount aborts in-flight call cleanly
    const p2 = hook.current('unmount-me');
    await jest.advanceTimersByTimeAsync(50);
    hook.unmount();
    await expect(p2).rejects.toMatchObject({ name: 'AbortError' });
    expect(abortedSignals).toHaveLength(1);
    expect(abortedSignals[0].aborted).toBe(true);
  });

  it('useThrottledCallback throttles with a stable identity, latest closure, and unmount cleanup', () => {
    const ssr = renderHook(() => useThrottledCallback((x: number) => x, 50), { ssr: true });
    expect(ssr.current(1)).toBeUndefined();
    expect(ssr.current.isPending()).toBe(false);
    ssr.unmount();

    const calls: string[] = [];
    let prefix = 'v1';
    const hook = renderHook(
      () => useThrottledCallback((msg: string) => calls.push(`${prefix}:${msg}`), 100),
      { strictMode: true }
    );
    const ref1 = hook.current;

    ref1('a'); // leading edge
    ref1('b');
    ref1('c'); // trailing candidate
    expect(calls).toEqual(['v1:a']);
    expect(ref1.isPending()).toBe(true);

    prefix = 'v2';
    hook.rerender();
    expect(hook.current).toBe(ref1);

    jest.advanceTimersByTime(100);
    expect(calls).toEqual(['v1:a', 'v2:c']);

    // Still inside the window opened by the trailing call: queued, then dropped on unmount.
    ref1('d');
    expect(ref1.isPending()).toBe(true);
    hook.unmount();
    jest.advanceTimersByTime(500);
    expect(calls).toEqual(['v1:a', 'v2:c']);
  });

  it('useDebouncedValue / useThrottledValue honour equalityFn', () => {
    let obj = { id: 1, label: 'a' };
    const byId = (a: { id: number }, b: { id: number }) => a.id === b.id;
    const hook = renderHook(() => useDebouncedValue(obj, 100, { equalityFn: byId }));
    const initial = hook.current;

    // A new object with the same id does not restart the timer or change the value.
    obj = { id: 1, label: 'b' };
    hook.rerender();
    jest.advanceTimersByTime(200);
    hook.rerender();
    expect(hook.current).toBe(initial);

    obj = { id: 2, label: 'c' };
    hook.rerender();
    jest.advanceTimersByTime(100);
    hook.rerender();
    expect(hook.current).toEqual({ id: 2, label: 'c' });
    hook.unmount();

    let tObj = { id: 1 };
    const tHook = renderHook(() =>
      useThrottledValue(tObj, 100, { equalityFn: (a, b) => a.id === b.id })
    );
    const tInitial = tHook.current;
    tObj = { id: 1 };
    tHook.rerender();
    tHook.rerender();
    expect(tHook.current).toBe(tInitial);
    tObj = { id: 5 };
    tHook.rerender();
    tHook.rerender();
    expect(tHook.current).toEqual({ id: 5 });
    tHook.unmount();
  });
});
