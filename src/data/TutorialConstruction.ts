import type { GameType } from "../Types";

export const FORECASTING_TUTORIAL_ID = 5;

export const isForecastingProject = (
  facility: GameType["facilities"][number],
) => facility.startingAssetId === undefined && !("currentWh" in facility);

export function forecastingOpeningEvent(game: GameType) {
  if (game.scenarioId !== FORECASTING_TUTORIAL_ID || game.tutorialStep < 0)
    return undefined;
  // Use the first completed new generator that is still in the fleet. Opening an
  // expansion, a storage project, or another generator does not credit this row.
  return game.eventLog.findLast(
    ({ kind, actionTarget }) =>
      kind === "CONSTRUCTION" &&
      actionTarget?.card === "FACILITIES" &&
      actionTarget.facilityId !== undefined &&
      game.facilities.some(
        (facility) =>
          facility.id === actionTarget.facilityId &&
          isForecastingProject(facility),
      ),
  );
}
