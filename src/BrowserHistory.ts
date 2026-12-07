import type { CardNameType } from "./Types";

// A returning document can reconstruct these screens without restoring a live game.
// Public scenarios, challenges and setups are reconstructed from the address instead.
const menuCards: readonly CardNameType[] = [
  "MAIN_MENU",
  "NEW_GAME",
  "CUSTOM_GAME",
  "MANUAL",
  "SETTINGS",
  "MODS",
  "SAVED_GAMES",
  "ACHIEVEMENTS",
];

export interface BrowserCardEntry {
  id: string;
  position: number;
  menu?: CardNameType;
  entry?: string;
  manualTrail?: string[];
}

export function browserCardEntry(): BrowserCardEntry | undefined {
  const value = window.history.state?.electrifyCard;
  if (
    typeof value?.id !== "string" ||
    !Number.isSafeInteger(value.position) ||
    value.position < 0
  )
    return;
  return {
    id: value.id,
    position: value.position,
    menu: menuCards.includes(value.menu) ? value.menu : undefined,
    entry: typeof value.entry === "string" ? value.entry : undefined,
    manualTrail:
      Array.isArray(value.manualTrail) &&
      value.manualTrail.every((item: unknown) => typeof item === "string")
        ? value.manualTrail
        : undefined,
  };
}

export function returningToBrowserCard() {
  const visit = performance.getEntriesByType?.("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  return visit?.type === "back_forward" && !!browserCardEntry();
}

export function writeBrowserCard(
  entry: BrowserCardEntry,
  push: boolean,
  url?: string,
) {
  const state = { ...window.history.state, electrifyCard: entry };
  if (push) window.history.pushState(state, "", url);
  else window.history.replaceState(state, "", url);
}

// Invite capture also runs on the lightweight home screen, before the game store exists.
export function replaceBrowserUrl(url: string) {
  window.history.replaceState(window.history.state, "", url);
}
