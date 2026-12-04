import { store } from "../../Store";
import {
  delta,
  loaded,
  quit,
  tutorialCompleteDialog,
} from "../../reducers/Game";
import { navigate, navigateBack } from "../../reducers/Card";
import { change } from "../../reducers/Settings";
import { getNextTutorial } from "../../data/Scenarios";
import { delta as uiDelta, victoryOpen } from "../../reducers/UI";
import { VictoryType } from "../../Types";
import { mapDispatchToProps } from "./VictoryDialogContainer";
import { mapDispatchToProps as newGame } from "../views/NewGameContainer";
import { mapDispatchToProps as newGameDetails } from "../views/NewGameDetailsContainer";
import { mapStateToProps as audioProps } from "./AudioContainer";

jest.mock("../../SaveSession", () => ({
  saveSessionMiddleware:
    () => (next: (action: unknown) => unknown) => (action: unknown) =>
      next(action),
  runSaveTransition: (proceed: () => void) => {
    proceed();
    return Promise.resolve(true);
  },
}));

afterEach(() => {
  store.dispatch(quit());
  store.dispatch(uiDelta({ previewDifficulty: undefined }));
  store.dispatch(change({ audioEnabled: true }));
});

it("restarts a later failed CEO term at the beginning of the campaign with its original difficulty", () => {
  const victory: VictoryType = {
    scenarioId: 122,
    scenarioName: "The Price of Power",
    difficulty: "CEO",
    score: 0,
    breakdown: {},
    ranked: false,
    outcome: "bankrupt",
  };
  store.dispatch(
    delta({
      difficulty: "Employee",
      inGame: true,
      scenarioId: 122,
      utilityLogo: "sunburst",
    }),
  );
  store.dispatch(victoryOpen(victory));
  const playing = audioProps(store.getState()).musicRunId;
  mapDispatchToProps(store.dispatch).onRetry(victory);
  expect(playing).toBeDefined();
  expect(audioProps(store.getState()).musicRunId).toBe(playing);
  expect(store.getState().game.scenarioId).toBe(117);
  expect(store.getState().game.difficulty).toBe("CEO");
  expect(store.getState().game.utilityLogo).toBe("sunburst");
  expect(store.getState().game.date.monthsElapsed).toBe(0);
  expect(store.getState().card.name).toBe("LOADING");
  expect(store.getState().ui.victory).toBeNull();
});

// Retry does not branch on outcome: cover each difficulty and all terminal outcomes
// without repeating the same assertions for their full cross product.
it.each([
  ["bankrupt", "Intern"],
  ["fired", "Employee"],
  ["completed", "Manager"],
  ["bankrupt", "VP"],
  ["completed", "CEO"],
] as const)(
  "retrying a %s scenario preserves %s difficulty",
  (outcome, difficulty) => {
    const victory: VictoryType = {
      scenarioId: 101,
      scenarioName: "Rise of Renewables",
      difficulty,
      score: 100,
      breakdown: { supply: 100 },
      ranked: true,
      outcome,
    };
    store.dispatch(
      delta({
        scenarioId: victory.scenarioId,
        difficulty,
        inGame: true,
        utilityLogo: "grid-pylon",
        date: { ...store.getState().game.date, monthsElapsed: 144 },
      }),
    );
    // A difficulty preview from browsing another scenario must not affect this retry.
    store.dispatch(uiDelta({ previewDifficulty: "Employee" }));
    store.dispatch(victoryOpen(victory));

    mapDispatchToProps(store.dispatch).onRetry(victory);

    const { game, card, ui } = store.getState();
    expect(game.scenarioId).toBe(victory.scenarioId);
    expect(game.difficulty).toBe(difficulty);
    expect(game.utilityLogo).toBe("grid-pylon");
    expect(game.inGame).toBe(false);
    expect(game.date.monthsElapsed).toBe(0);
    expect(game.timeline).toEqual([]);
    expect(card.name).toBe("LOADING");
    expect(ui.victory).toBeNull();
  },
);

it("keeps the same music session through a Next Tutorial handoff and later panel navigation", () => {
  jest.useFakeTimers();
  store.dispatch(delta({ inGame: true, scenarioId: 0 }));
  const playing = audioProps(store.getState()).musicRunId;
  const nextTutorial = getNextTutorial(0)!;
  store.dispatch(
    tutorialCompleteDialog({ title: "Mission complete!", nextTutorial }),
  );
  const seen = new Set<string | undefined>();
  const unsubscribe = store.subscribe(() => {
    seen.add(audioProps(store.getState()).musicRunId);
  });
  try {
    store.getState().ui.dialog.action!({} as React.MouseEvent<HTMLElement>);
    expect(store.getState().game.scenarioId).toBe(nextTutorial.id);
    expect(store.getState().card.name).toBe("LOADING");
    store.dispatch(loaded());
    store.dispatch(navigate("SETTINGS"));
    store.dispatch(navigateBack());
    expect(playing).toBeDefined();
    expect(seen).toEqual(new Set([playing]));
  } finally {
    unsubscribe();
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

it("keeps music through victory's New Game chooser and stops carrying it when leaving the chooser", () => {
  store.dispatch(delta({ inGame: true, scenarioId: 101 }));
  const playing = audioProps(store.getState()).musicRunId;
  store.dispatch(change({ audioEnabled: false }));
  const seen = new Set<string | undefined>();
  const unsubscribe = store.subscribe(() => {
    seen.add(audioProps(store.getState()).musicRunId);
  });
  try {
    const { onQuit } = mapDispatchToProps(store.dispatch);
    onQuit();
    expect(store.getState().card.name).toBe("NEW_GAME");
    store.dispatch(navigate("NEW_GAME_DETAILS"));
    store.dispatch(navigateBack());
    expect(store.getState().card.name).toBe("NEW_GAME");
    expect(audioProps(store.getState()).musicRunId).toBe(playing);
    store.dispatch(navigate("NEW_GAME_DETAILS"));
    newGameDetails(store.dispatch).onStart(102);
    expect(store.getState().game.scenarioId).toBe(102);
    expect(store.getState().card.name).toBe("LOADING");
    expect(playing).toBeDefined();
    expect(seen).toEqual(new Set([playing]));
    expect(audioProps(store.getState()).enabled).toBe(false);

    onQuit();
    store.dispatch(navigateBack());
    expect(store.getState().card.name).toBe("MAIN_MENU");
    expect(audioProps(store.getState()).musicRunId).toBeUndefined();
  } finally {
    unsubscribe();
  }
});

it("keeps music when the player picks a tutorial from the results chooser", () => {
  store.dispatch(delta({ inGame: true, scenarioId: 101 }));
  const playing = audioProps(store.getState()).musicRunId;
  expect(playing).toBeDefined();
  const seen = new Set<string | undefined>();
  const unsubscribe = store.subscribe(() => {
    seen.add(audioProps(store.getState()).musicRunId);
  });
  try {
    mapDispatchToProps(store.dispatch).onQuit();
    expect(store.getState().card.name).toBe("NEW_GAME");
    newGame(store.dispatch).onTutorial(0);
    expect(store.getState().game.scenarioId).toBe(0);
    expect(store.getState().card.name).toBe("LOADING");
    store.dispatch(loaded());
    expect(seen).toEqual(new Set([playing]));
  } finally {
    unsubscribe();
  }
});
