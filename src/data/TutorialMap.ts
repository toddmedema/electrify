import type { FacilityShoppingType, TerritoryTileId } from "../Types";
import { FORECASTING_TUTORIAL_ID } from "./TutorialConstruction";
import { VALLEY_BOARD } from "./TerritoryTiles";

export interface TutorialBuildGuide {
  name: FacilityShoppingType["name"];
  site: TerritoryTileId;
  size: number;
  storage?: true;
}

export const TUTORIAL_PEAKER = {
  name: "Natural Gas Peaker",
  site: "champlain:site-9",
  size: 20_000_000,
} as const satisfies TutorialBuildGuide;

export const TUTORIAL_SOLAR = {
  name: "Solar",
  site: "champlain:site-1",
  size: 50_000_000,
} as const satisfies TutorialBuildGuide;

export const TUTORIAL_BATTERY = {
  name: "Battery",
  site: "champlain:site-8",
  size: 100_000_000,
  storage: true,
} as const satisfies TutorialBuildGuide;

export const TUTORIAL_OIL = {
  name: "Oil",
  site: "champlain:site-1",
  size: 70_000_000,
} as const satisfies TutorialBuildGuide;

const compactLessons = new Set([0, 1, 2, 3, 4, FORECASTING_TUTORIAL_ID]);

export const hasCompactTutorialMap = (scenarioId: number) =>
  compactLessons.has(scenarioId);

/**
 * The compact board is ready before the first objective is assigned. Practice (-2) and a
 * finished walkthrough keep the full valley.
 */
export function showsGuidedTutorialMap(
  tutorialStep: number,
  tutorialStarter: boolean,
  activeStep: boolean,
): boolean {
  return activeStep || (tutorialStep === -1 && tutorialStarter);
}

// Electricity and Generators share Burlington, the same connected lots, and the same view.
export const TUTORIAL_MAP_FOCUS = { q: -2, r: -3 };
export const TUTORIAL_STARTER_TILES: ReadonlySet<TerritoryTileId> = new Set([
  "champlain:city",
  "champlain:site-0",
  TUTORIAL_SOLAR.site,
  "champlain:site-2",
  "champlain:site-5",
  "champlain:site-7",
  TUTORIAL_BATTERY.site,
  TUTORIAL_PEAKER.site,
  "champlain:site-11",
]);

export const TUTORIAL_BOARD = VALLEY_BOARD.filter(({ q, r }) => {
  const dq = q - TUTORIAL_MAP_FOCUS.q;
  const dr = r - TUTORIAL_MAP_FOCUS.r;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) <= 3;
});

/** Place the original equipment independently of dispatch order and blueprint sizing. */
export function tutorialStartingTile(
  facility: Pick<FacilityShoppingType, "name">,
): TerritoryTileId | undefined {
  switch (facility.name) {
    case "Coal":
      return "champlain:site-5";
    case "Solar":
      return "champlain:site-2";
    case "Pumped Hydro":
      return "champlain:site-9";
  }
  return undefined;
}
