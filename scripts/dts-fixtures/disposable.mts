import { debounce } from 'debounce-throttle-lite';

const d = debounce((x: number) => x, 10);
d[Symbol.dispose]?.();
