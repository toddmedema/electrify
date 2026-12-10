import type { FacilityShoppingType } from "../Types";
import { hexRadius } from "./RegionalGeography";

/**
 * A worked project for a lesson. Its site comes from the seeded regional board of the lesson's
 * own city: the vacant connected site that suits it nearest home.
 */
export interface TutorialBuildGuide {
  name: FacilityShoppingType["name"];
  fuel?: FacilityShoppingType["fuel"];
  size: number;
  storage?: true;
}

export const TUTORIAL_PEAKER = {
  name: "Natural Gas Peaker",
  fuel: "Natural Gas",
  size: 20_000_000,
} as const satisfies TutorialBuildGuide;

export const TUTORIAL_SOLAR = {
  name: "Solar",
  fuel: "Sun",
  size: 50_000_000,
} as const satisfies TutorialBuildGuide;

export const TUTORIAL_BATTERY = {
  name: "Battery",
  size: 200_000_000,
  storage: true,
} as const satisfies TutorialBuildGuide;

export const TUTORIAL_OIL = {
  name: "Oil",
  fuel: "Oil",
  size: 70_000_000,
} as const satisfies TutorialBuildGuide;

/** The guided view is a radius around the home city on the lesson's own board. */
export const GUIDED_MAP_RADIUS = 3;
export const TUTORIAL_MAP_FOCUS = { q: 0, r: 0 };

/**
 * The compact view is ready before the first objective is assigned. Practice (-2) and a
 * finished walkthrough keep the full board.
 */
export function showsGuidedTutorialMap(
  tutorialStep: number,
  compact: boolean,
  activeStep: boolean,
): boolean {
  return compact && (activeStep || tutorialStep === -1);
}

export const withinGuidedMap = (tile: { q: number; r: number }) =>
  hexRadius(tile) <= GUIDED_MAP_RADIUS;
