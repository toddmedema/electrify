import { useSyncExternalStore } from "react";

// The persistent couch shell owns each controller. The setup page supplies a DOM
// outlet so the roster shares the form's scroll container and reading order.
let slot: HTMLDivElement | null = null;
const listeners = new Set<() => void>();

export function setSetupRosterSlot(element: HTMLDivElement | null) {
  if (element === slot) return;
  slot = element;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useSetupRosterSlot = () =>
  useSyncExternalStore(subscribe, () => slot);
