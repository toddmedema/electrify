import type { MonthEndVerdict } from "./helpers/ObjectiveRules";

/** The live clock captures a verdict during reduction for delivery after commit. */
interface LiveTickEffects {
  monthEnd: (verdict: MonthEndVerdict) => void;
}
let current: LiveTickEffects | undefined;
export function currentLiveTickEffects(): LiveTickEffects | undefined {
  return current;
}
export function withLiveTickEffects<T>(
  effects: LiveTickEffects | undefined,
  reduce: () => T,
): T {
  const previous = current;
  current = effects;
  try {
    return reduce();
  } finally {
    current = previous;
  }
}

const cloudSaveListeners = new Set<(id?: string) => void>();
/** Explicit save interactions bypass the automatic cloud backup cadence. */
export function requestCloudSave(id?: string): void {
  cloudSaveListeners.forEach((listener) => {
    try {
      listener(id);
    } catch {
      // Backup requests are hints after local commits. A broken subscriber cannot
      // fail that completed operation or keep other backup providers from hearing it.
    }
  });
}
export function subscribeCloudSaveRequests(
  listener: (id?: string) => void,
): () => void {
  cloudSaveListeners.add(listener);
  return () => cloudSaveListeners.delete(listener);
}
