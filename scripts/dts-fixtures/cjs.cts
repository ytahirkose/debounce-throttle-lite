import { debounce, asyncDebounce } from 'debounce-throttle-lite';

const d = debounce((x: number) => x * 2, 10);
const p: Promise<string> = asyncDebounce(async (_signal: AbortSignal, q: string) => q, 10)('x');
void [d.isPending(), p];
