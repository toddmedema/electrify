import { CURRENT_REGIONAL_MAP_VERSION } from "../data/RegionalGeography";
import type { GameType } from "../Types";
import { authoredWildfire } from "./AuthoredWildfire";

/** Every solo board is a surveyed regional board; a co-op match builds its own. */
export function isSoloRegionalGame(
  game: Pick<GameType, "multiplayer">,
): boolean {
  return !game.multiplayer;
}

/** The surveyed map a solo run records. The authored wildfire board keeps its own terrain. */
export function soloMapVersion(
  game: Pick<GameType, "scenarioId" | "customScenario" | "multiplayer">,
): GameType["regionalMapVersion"] {
  return !isSoloRegionalGame(game) || authoredWildfire(game)
    ? undefined
    : CURRENT_REGIONAL_MAP_VERSION;
}
