import type { FacilityShoppingType, GameType, TerritoryTileId } from "../Types";
import { hexRadius } from "../data/RegionalGeography";
import { type TutorialBuildGuide, withinGuidedMap } from "../data/TutorialMap";
import { regionalMapViews, regionalProjectSites } from "./RegionalMap";
import type { TerritoryTileView } from "./TerritoryMapState";

/** Where a lesson's worked project goes on this game's board, if anywhere. */
export function tutorialGuideSite(
  game: GameType,
  guide: TutorialBuildGuide,
  views: readonly TerritoryTileView[] = regionalMapViews(game),
): TerritoryTileId | undefined {
  const technology = {
    name: guide.name,
    fuel: guide.fuel,
    peakWh: guide.storage ? guide.size : undefined,
  } as Pick<FacilityShoppingType, "name" | "fuel" | "peakWh">;
  return regionalProjectSites(views, technology)
    .filter(withinGuidedMap)
    .sort((a, b) => hexRadius(a) - hexRadius(b) || a.q - b.q || a.r - b.r)[0]
    ?.id;
}
