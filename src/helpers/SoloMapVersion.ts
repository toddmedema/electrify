import { CURRENT_REGIONAL_MAP_VERSION } from "../data/RegionalGeography";
import type { GameType } from "../Types";
import { authoredWildfire } from "./AuthoredWildfire";
import { isSoloRegionalGame } from "./ExpansionContext";

/** Only ordinary solo runs use the surveyed regional map. */
export function soloMapVersion(
  game: Pick<GameType, "scenarioId" | "customScenario" | "multiplayer">,
): GameType["regionalMapVersion"] {
  return !isSoloRegionalGame(game) || authoredWildfire(game)
    ? undefined
    : CURRENT_REGIONAL_MAP_VERSION;
}
