import type { AppStore } from "./Store";

let registered: AppStore | null = null;

/** Resolve the installed window for save sessions and other browser entry points. */
export function registerStore(store: AppStore) {
  registered = store;
}

export function getStore(): AppStore {
  if (!registered) {
    throw new Error(
      "The store was used before it was created. Import ./Store somewhere first.",
    );
  }
  return registered;
}
