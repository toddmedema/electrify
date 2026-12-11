import type { GameType, TerritoryTileId } from "../Types";
import type { TutorialBuildGuide } from "../data/TutorialMap";
import { guidedProjectSite, regionalMapViews } from "./RegionalMap";
import type { TerritoryTileView } from "./TerritoryMapState";

/** Where a lesson's worked project goes on this game's board, if anywhere. */
export function tutorialGuideSite(
  game: GameType,
  guide: TutorialBuildGuide,
  views: readonly TerritoryTileView[] = regionalMapViews(game),
): TerritoryTileId | undefined {
  return guidedProjectSite(views, guide)?.id;
}
