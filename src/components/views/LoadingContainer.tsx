import { loadSimulationData } from "../../data/SimulationData";
import { activeScenario } from "../../helpers/GameSelectors";
import type { Dispatch, UnknownAction } from "@reduxjs/toolkit";
import type { AppDispatch, AppThunk } from "../../Store";
import { connect } from "react-redux";
import { logEvent } from "../../Globals";
import { getStartingCustomers } from "../../data/LocationProfiles";
import { getScenarioLocation } from "../../helpers/Locations";
import { navigate } from "../../reducers/Card";
import { initGame, loaded, delta } from "../../reducers/Game";
import { isResumedGame } from "../../SaveGame";
import { validRenewalPrices } from "../../helpers/BuildValidation";
import { validUtilityExpansion } from "../../helpers/ExpansionValidation";
import { validPowerAgreements } from "../../helpers/PowerAgreements";
import { validTerritoryPurchasePrices } from "../../helpers/TerritoryValidation";
import {
  completeSaveLoading,
  failSaveLoading,
  getLoadingGeneration,
  isCurrentLoadingGeneration,
  quitSavedGame,
} from "../../SaveSession";
import { AppStateType, GameType, TutorialStepType } from "../../Types";
import Loading, { DispatchProps, StateProps } from "./Loading";
import { loadMapWorkspace } from "../base/MapWorkspaceLoader";

/**
 * The player-facing form of a weather download failure: where, and what to do. The loader's own
 * message (with the fetch error) stays in the log. Other failures pass through unchanged.
 */
export function weatherFailureMessage(
  failure: string,
  locationName: string,
): string {
  if (!failure.startsWith("Could not fetch the weather")) return failure;
  console.warn(failure);
  return `Could not load the weather for ${locationName}. Check your connection and try again.`;
}

export function restoreTutorialAfterLoading(
  dispatch: Dispatch<UnknownAction>,
  tutorialSteps: TutorialStepType[],
  tutorialStep: number,
  restorePane = true,
): void {
  const destination = tutorialSteps[tutorialStep]?.card;
  // When loading still owns navigation, loaded() mounts Facilities first. Restore the authored pane after
  // a capstone reset so Finances/Pricing retries do not strand their HUD on the fleet, and so
  // future capstones can safely start anywhere.
  if (destination && restorePane) {
    dispatch(navigate(destination));
  }
  dispatch(delta({ tutorialStep }));
}

// A previous load's delayed callback can outlive a quick capstone retry. Do not
// navigate away from the new loading screen or rewind a step the player has left.
export function restoreLoadedTutorial(
  requestedGame: GameType,
  tutorialSteps: TutorialStepType[],
): AppThunk {
  return (dispatch, getState) => {
    const state = getState();
    const current = state.game;
    if (
      !current.inGame ||
      current.scenarioId !== requestedGame.scenarioId ||
      current.tutorialStep !== requestedGame.tutorialStep
    ) {
      return;
    }
    restoreTutorialAfterLoading(
      dispatch,
      tutorialSteps,
      requestedGame.tutorialStep >= 0 ? requestedGame.tutorialStep : 0,
      // Still initialize the objective, but never dismiss a screen opened since loaded().
      state.card.name === "FACILITIES",
    );
  };
}

const mapStateToProps = (state: AppStateType): StateProps => {
  return {
    game: state.game,
  };
};

let pendingLoad:
  { generation: number; onError: Array<(message: string) => void> } | undefined;

export const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => {
  return {
    onExit: () => void quitSavedGame({ toScenarioList: true }),
    load: async (game: GameType, onError: (message: string) => void) => {
      const request = getLoadingGeneration();
      // StrictMode and transitions can mount two loading views for the same request.
      if (pendingLoad?.generation === request) {
        pendingLoad.onError.push(onError);
        return;
      }
      const load = { generation: request, onError: [onError] };
      pendingLoad = load;
      const reportError = (message: string) => {
        if (isCurrentLoadingGeneration(request))
          load.onError.forEach((notify) => notify(message));
      };
      // resume() has already restored the whole slice by the time a saved game reaches this
      // screen, so all that's left is re-reading the CSVs it couldn't carry
      const resumed = isResumedGame(game);
      const params = {
        id: game.scenarioId,
        difficulty: game.difficulty,
        resumed,
      };
      // Use fixed stages only. Error messages can contain URLs or save details.
      let stage = "scenario";
      try {
        const scenario = activeScenario(game);
        if (!scenario)
          throw new Error("Mission not found. Choose another mission.");
        // Resumes keep the location their forecasts were built from.
        const location = resumed
          ? game.location
          : getScenarioLocation(scenario);
        if (!location)
          throw new Error("We couldn't find this mission's location.");
        stage = "assets";
        await Promise.all([
          loadSimulationData(location).catch((error: unknown) => {
            if (stage === "assets") stage = "data";
            const message =
              error instanceof Error ? error.message : String(error);
            throw new Error(weatherFailureMessage(message, location.name));
          }),
          loadMapWorkspace().catch(() => {
            if (stage === "assets") stage = "workspace";
            throw new Error(
              "Could not load the game screen. Check your connection and try again.",
            );
          }),
        ]);
        if (!isCurrentLoadingGeneration(request)) return;
        stage = "validation";
        // Import can check ledger structure before the CSV loads; finish its dated
        // price checks before opening the save or allowing the first elapsed tick.
        if (resumed && !validPowerAgreements(game))
          throw new Error(
            "This save's agreement history does not match its terms. Your saved progress has been preserved.",
          );
        if (resumed && !validTerritoryPurchasePrices(game))
          throw new Error(
            "This save's land purchase history does not match its terms. Your saved progress has been preserved.",
          );
        if (resumed && game.utilityExpansion && !validUtilityExpansion(game))
          throw new Error(
            "This save's acquisition history does not match its terms. Your saved progress has been preserved.",
          );
        if (resumed && !validRenewalPrices(game))
          throw new Error(
            "This save's retrofit payment does not match its terms. Your saved progress has been preserved.",
          );
        if (!resumed) {
          stage = "init";
          // A new game uses the scenario's authored opening fleet.
          dispatch(
            initGame({
              facilities: scenario.facilities,
              cash: scenario.cash,
              customers:
                scenario.startingCustomers || getStartingCustomers(location),
              location,
              seed: scenario.seed,
            }),
          );
        }

        stage = "save";
        if (!(await completeSaveLoading(request))) return;
        stage = "open";
        dispatch(loaded());
        logEvent(resumed ? "scenario_resume" : "scenario_start", params);

        if (scenario.tutorialSteps && (!resumed || game.tutorialCampaign)) {
          // Restore a saved chapter or capstone retry after the destination mounts.
          // A fresh walkthrough arrives with -1 and starts at the first objective.
          setTimeout(() => {
            if (isCurrentLoadingGeneration(request))
              dispatch(restoreLoadedTutorial(game, scenario.tutorialSteps!));
          }, 300);
        }
      } catch (error) {
        if (isCurrentLoadingGeneration(request))
          logEvent("scenario_load_failed", { ...params, stage });
        await failSaveLoading(request, error);
        reportError(
          error instanceof Error
            ? error.message
            : "Couldn't load game data. Check your connection and try again.",
        );
      } finally {
        if (pendingLoad === load) pendingLoad = undefined;
      }
    },
  };
};

const LoadingContainer = connect(mapStateToProps, mapDispatchToProps)(Loading);

export default LoadingContainer;
