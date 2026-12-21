import type { GameType } from "../Types";

/** Admission and checkpoint hydration bind the marker to the validated Standard opening. */
export function standardCoopAchievements(game: GameType): boolean {
  return (
    game.multiplayer?.standardSetup === true &&
    game.customScenario?.coopSetupMode === "standard"
  );
}
