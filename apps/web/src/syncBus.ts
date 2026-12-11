// Tiny debounce bus so local writes can trigger a background push without import cycles.
type Listener = () => void;
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setTimeout> | null = null;

export function onSyncRequested(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function requestSync(delayMs = 2500): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => listeners.forEach((l) => l()), delayMs);
}
