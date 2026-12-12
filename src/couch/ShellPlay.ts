/** Whether the local co-op shell is showing company views instead of setup. */
let playing = false;
const listeners = new Set<() => void>();

export function setCouchShellPlaying(next: boolean): void {
  if (playing === next) return;
  playing = next;
  for (const listener of listeners) listener();
}

export function subscribeCouchShellPlaying(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function couchShellPlaying(): boolean {
  return playing;
}
