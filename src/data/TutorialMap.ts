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
  alternative?: TutorialBuildGuide;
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

export const TUTORIAL_WIND = {
  name: "Wind",
  fuel: "Wind",
  size: 100_000_000,
} as const satisfies TutorialBuildGuide;

export const TUTORIAL_OIL = {
  alternative: TUTORIAL_WIND,
  name: "Oil",
  fuel: "Oil",
  size: 50_000_000,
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

export const withinGuidedMap = (
  tile: { q: number; r: number },
  radius = GUIDED_MAP_RADIUS,
) => hexRadius(tile) <= radius;

/**
 * The guided view keeps every plant the company runs in sight: it widens past
 * `GUIDED_MAP_RADIUS` to the farthest one, for instance a reservoir past a city's coast.
 */
export function guidedMapViews<
  T extends { tile: { q: number; r: number }; owned?: boolean } & {
    operatingFacility?: unknown;
  },
>(views: readonly T[]): T[] {
  const radius = views.reduce(
    (farthest, { tile, owned, operatingFacility }) =>
      owned && operatingFacility
        ? Math.max(farthest, hexRadius(tile))
        : farthest,
    GUIDED_MAP_RADIUS,
  );
  return views.filter(({ tile }) => withinGuidedMap(tile, radius));
}

/** Quote each worked project at its own size before comparing technology costs and output. */
export function guidedBuildOptions<T extends FacilityShoppingType>(
  guide: TutorialBuildGuide,
  quote: (size: number) => T[],
): T[] {
  return [guide, guide.alternative].flatMap((choice) =>
    choice
      ? quote(choice.size).filter((option) => option.name === choice.name)
      : [],
  );
}
