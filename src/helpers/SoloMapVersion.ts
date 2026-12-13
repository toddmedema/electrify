import { CURRENT_REGIONAL_MAP_VERSION } from "../data/RegionalGeography";
import type { GameType } from "../Types";
import { authoredWildfire } from "./AuthoredWildfire";
import { isTutorialMapGame, isUtilityExpansionGame } from "./ExpansionContext";

/** Only ordinary solo runs use the surveyed regional map. */
export function soloMapVersion(
  game: Pick<GameType, "scenarioId" | "customScenario" | "multiplayer">,
): GameType["regionalMapVersion"] {
  return game.multiplayer ||
    isUtilityExpansionGame(game) ||
    isTutorialMapGame(game) ||
    authoredWildfire(game)
    ? undefined
    : CURRENT_REGIONAL_MAP_VERSION;
}
