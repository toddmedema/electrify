import { isCoalRepower, type GameType } from "../Types";

export const TRANSITION_GRANT_KEY =
  "story:100:carbon-fee-ratchet:transition-grant";
export const TRANSITION_ASSET = "scenario-100-coal";
export const TRANSITION_TERMS = {
  saleRestricted: true,
  permanentShutdownMonth: 49,
} as const;

/** A sale or conversion retires the original identity. A conversion underway already commits it. */
export function transitionPlant(game: GameType) {
  return game.facilities.find(
    (facility) =>
      facility.startingAssetId === TRANSITION_ASSET &&
      facility.fuel === "Coal" &&
      !isCoalRepower(facility.upgradeInProgress?.upgrade),
  );
}
