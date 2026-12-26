import * as copy from "../../data/ScenarioEventDetailsCopy";
import { waitFor } from "@testing-library/react";
import * as simulationData from "../../data/SimulationData";
import * as workspace from "../base/MapWorkspaceLoader";
import { initWeather } from "../../data/Weather";
import * as Weather from "../../data/Weather";
import * as Economy from "../../data/Economy";
import * as FuelPrices from "../../data/FuelPrices";
import { createGame } from "../../testing/Simulator";
import { TICKS_PER_MONTH } from "../../Constants";
import gameReducer, { renewFacility, tickState } from "../../reducers/Game";
import { retrofitCost } from "../../helpers/Retrofit";
import { parseSave, serializeSave } from "../../SaveGame";
import { currentTick } from "../../helpers/GameSelectors";
import {
  ownsRegionalTile,
  purchaseRegionalConnection,
  regionalConnectionQuotes,
} from "../../helpers/RegionalConnections";
import cardReducer, {
  initialCard,
  navigate,
  navigateBack,
} from "../../reducers/Card";
import { loaded, start, resume, launchRun } from "../../reducers/GameActions";
import { UnknownAction } from "@reduxjs/toolkit";
import { TUTORIALS } from "../../data/Scenarios";
import { store } from "../../Store";
import {
  restoreLoadedTutorial,
  restoreTutorialAfterLoading,
  weatherFailureMessage,
  mapDispatchToProps,
} from "./LoadingContainer";

function loadEvents() {
  return (
    window.electrifyAnalyticsQueue?.filter(({ name }) =>
      name.startsWith("scenario_"),
    ) ?? []
  );
}

it("opens a save when optional event copy is unavailable", async () => {
  const game = createGame({ scenarioId: 116, seed: 12345 });
  const data = jest
    .spyOn(simulationData, "loadSimulationData")
    .mockResolvedValue(undefined);
  const unavailable = jest
    .spyOn(copy, "prepareScenarioEventDetails")
    .mockRejectedValueOnce(new Error("Offline"));
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const dispatch = jest.fn();
  const onError = jest.fn();
  try {
    store.dispatch(resume(game));
    await mapDispatchToProps(dispatch as never).load(game, onError);
    expect(dispatch.mock.calls).toEqual([[loaded()]]);
    expect(onError).not.toHaveBeenCalled();
    expect(unavailable).toHaveBeenCalled();
  } finally {
    data.mockRestore();
    unavailable.mockRestore();
    warn.mockRestore();
  }
});

it("reports a fresh start only after successful loading, including a retry", async () => {
  const game = gameReducer(undefined, start(116));
  const data = jest
    .spyOn(simulationData, "loadSimulationData")
    .mockRejectedValueOnce(new Error("private URL"))
    .mockResolvedValueOnce(undefined);
  const loading = mapDispatchToProps(jest.fn());
  const params = { id: 116, difficulty: game.difficulty, resumed: false };
  try {
    await loading.load(game, jest.fn());
    expect(loadEvents()).toEqual([
      {
        name: "scenario_load_failed",
        params: { ...params, stage: "data", app_version: expect.any(String) },
      },
    ]);
    await loading.load(game, jest.fn());
    expect(loadEvents().map(({ name }) => name)).toEqual([
      "scenario_load_failed",
      "scenario_start",
    ]);
    expect(loadEvents()[1].params).toMatchObject(params);
  } finally {
    data.mockRestore();
  }
});

it("opens the replacement save while the old city is still downloading", async () => {
  const game = createGame({ scenarioId: 116, seed: 12345 });
  let finish!: () => void;
  const load = jest
    .spyOn(simulationData, "loadSimulationData")
    .mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(undefined);
  const dispatch = jest.fn();
  const onError = jest.fn();
  const loading = mapDispatchToProps(dispatch as never);
  store.dispatch(resume(game));
  const first = loading.load(game, onError);
  await new Promise((resolve) => setTimeout(resolve, 0));
  // A Burlington acquisition ledger cannot move to Los Angeles. Use a real LA save.
  const replacement = createGame({ scenarioId: 111, seed: 12345 });
  store.dispatch(resume(replacement));
  const second = loading.load(replacement, onError);
  try {
    await waitFor(() => expect(dispatch.mock.calls).toEqual([[loaded()]]));
  } finally {
    finish();
    await Promise.all([first, second]);
    load.mockRestore();
  }
  expect(dispatch.mock.calls).toEqual([[loaded()]]);
  expect(onError).not.toHaveBeenCalled();
  expect(loadEvents()).toMatchObject([
    { name: "scenario_resume", params: { id: 111, resumed: true } },
  ]);
});

it("waits for the game screen before opening a save and shares that wait across mounts", async () => {
  const game = createGame({ scenarioId: 116, seed: 12345 });
  const data = jest
    .spyOn(simulationData, "loadSimulationData")
    .mockResolvedValue(undefined);
  const actualWorkspace = workspace.loadMapWorkspace();
  let release!: () => void;
  const loadingWorkspace = jest
    .spyOn(workspace, "loadMapWorkspace")
    .mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      }).then(() => actualWorkspace),
    );
  const dispatch = jest.fn();
  const onError = jest.fn();
  const loading = mapDispatchToProps(dispatch as never);
  store.dispatch(resume(game));
  const first = loading.load(game, onError);
  try {
    await loading.load(game, onError);
    expect(loadingWorkspace).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalled();
    expect(loadEvents()).toEqual([]);
  } finally {
    release();
    await first;
    loadingWorkspace.mockRestore();
    data.mockRestore();
  }
  expect(dispatch.mock.calls).toEqual([[loaded()]]);
  expect(onError).not.toHaveBeenCalled();
  expect(loadEvents().map(({ name }) => name)).toEqual(["scenario_resume"]);
});

it("restores a connection bought at a dated price and rejects forged prices after the economy loads", async () => {
  const game = createGame({ scenarioId: 116, seed: 12345 });
  for (let i = 0; i < TICKS_PER_MONTH; i++) tickState(game);
  currentTick(game)!.cash = 3e9;
  const { tileId, quoteKey, price } = [
    ...regionalConnectionQuotes(game).values(),
  ].sort((a, b) => a.price - b.price)[0];
  expect(price).toBeGreaterThan(0);
  expect(purchaseRegionalConnection(game, { tileId, quoteKey })).toBe(true);
  const wire = JSON.parse(JSON.stringify(serializeSave(game)));
  const economy = jest.spyOn(Economy, "initEconomy");
  const available = jest.spyOn(Economy, "hasEconomy");
  const fuel = jest
    .spyOn(FuelPrices, "initFuelPrices")
    .mockImplementation((done) => done?.());
  const weather = jest
    .spyOn(Weather, "initWeather")
    .mockImplementation((_location, done) => done?.());
  try {
    economy.mockImplementation((done) => {
      available.mockReturnValue(true);
      done?.();
    });
    for (const forged of [false, true]) {
      if (forged) wire.game.regionalConnections[0].price += 1e6;
      available.mockReturnValue(false);
      const parsed = parseSave(wire);
      expect(parsed).not.toBeNull();
      expect(ownsRegionalTile(parsed!.game, tileId)).toBe(true);
      const dispatch = jest.fn();
      const onError = jest.fn();
      await mapDispatchToProps(dispatch as never).load(parsed!.game, onError);
      expect(dispatch.mock.calls).toEqual(forged ? [] : [[loaded()]]);
      expect(onError.mock.calls).toEqual(
        forged ? [[expect.stringContaining("land purchase history")]] : [],
      );
      expect(parseSave(wire) === null).toBe(forged);
    }
  } finally {
    available.mockRestore();
    economy.mockRestore();
    fuel.mockRestore();
    weather.mockRestore();
  }
});

it.each([false, true])(
  "finishes agreement price validation after loading (forged payment: %s)",
  async (forged) => {
    const game = createGame({ scenarioId: 116, seed: 12345 });

    tickState(game);
    const wire = JSON.parse(JSON.stringify(serializeSave(game)));
    const row = wire.game.transmission.agreementAccounts[0].months[0];
    expect(row.payment).toBeGreaterThan(0);
    if (forged) {
      // Preserve the arithmetic while putting its rate above the authored ceiling.
      row.availableValue *= 1e6;
      row.usefulValue *= 1e6;
      row.payment *= 1e6;
    }
    const unloaded = jest.spyOn(Economy, "hasEconomy").mockReturnValue(false);
    const parsed = parseSave(wire);
    expect(parsed).not.toBeNull();
    unloaded.mockRestore();
    const economy = jest
      .spyOn(Economy, "initEconomy")
      .mockImplementation((done) => done?.());
    const fuel = jest
      .spyOn(FuelPrices, "initFuelPrices")
      .mockImplementation((done) => done?.());
    const weather = jest
      .spyOn(Weather, "initWeather")
      .mockImplementation((_location, done) => done?.());
    try {
      const dispatch = jest.fn();
      const onError = jest.fn();
      await mapDispatchToProps(dispatch as never).load(parsed!.game, onError);
      expect(onError.mock.calls).toEqual(
        forged ? [[expect.stringContaining("agreement history")]] : [],
      );
      expect(dispatch.mock.calls).toEqual(forged ? [] : [[loaded()]]);
      expect(parseSave(wire) === null).toBe(forged);
    } finally {
      economy.mockRestore();
      fuel.mockRestore();
      weather.mockRestore();
    }
  },
);

it.each([false, true])(
  "finishes renewal price validation after loading (forged payment: %s)",
  async (forged) => {
    const game = createGame({ scenarioId: 102, seed: 4242 });
    const plant = game.facilities.find((f) => f.peakW === 200000000)!;
    const quotedCost = retrofitCost(plant, game)!;
    currentTick(game)!.cash = quotedCost;
    const paid = gameReducer(
      game,
      renewFacility({ facilityId: plant.id, quotedCost }),
    );
    const wire = JSON.parse(JSON.stringify(serializeSave(paid)));
    if (forged) {
      // Keep the project, receipt and posted O&M in agreement. Only the dated quote can expose this edit.
      const work = wire.game.facilities.find(
        (f: { id: number }) => f.id === plant.id,
      ).upgradeInProgress;
      work.cost += 1e6;
      const tick = currentTick(wire.game)!;
      tick.expensesRenewal = work.cost;
      tick.expensesOM += 1e6;
      wire.game.worldEvents.occurrences.find((event: { key: string }) =>
        event.key.startsWith("retrofit:"),
      ).attributes.cost = work.cost;
    }
    const unloaded = jest.spyOn(Economy, "hasEconomy").mockReturnValue(false);
    const parsed = parseSave(wire);
    expect(parsed).not.toBeNull();
    unloaded.mockRestore();
    const data = jest
      .spyOn(simulationData, "loadSimulationData")
      .mockResolvedValue(undefined);
    try {
      const dispatch = jest.fn();
      const onError = jest.fn();
      await mapDispatchToProps(dispatch as never).load(parsed!.game, onError);
      expect(onError.mock.calls).toEqual(
        forged ? [[expect.stringContaining("retrofit payment")]] : [],
      );
      expect(dispatch.mock.calls).toEqual(forged ? [] : [[loaded()]]);
    } finally {
      data.mockRestore();
    }
  },
);

it("restores a capstone's authored pane after rebuilding its scenario", () => {
  const finances = TUTORIALS.find((tutorial) => tutorial.id === 4)!;
  const capstone = finances.tutorialSteps!.findIndex((step) => step.capstone);
  const dispatched: UnknownAction[] = [];

  restoreTutorialAfterLoading(
    ((action: UnknownAction) => {
      dispatched.push(action);
      return action;
    }) as never,
    finances.tutorialSteps!,
    capstone,
  );

  expect(dispatched).toEqual([
    expect.objectContaining({ type: "card/navigate", payload: "INSIGHTS" }),
    expect.objectContaining({
      type: "game/delta",
      payload: { tutorialStep: capstone },
    }),
  ]);
});

it.each([
  { inGame: false, tutorialStep: 4, scenarioId: 0, expectedActions: 0 },
  { inGame: true, tutorialStep: 2, scenarioId: 0, expectedActions: 0 },
  { inGame: true, tutorialStep: 3, scenarioId: 2, expectedActions: 0 },
  { inGame: true, tutorialStep: 4, scenarioId: 0, expectedActions: 2 },
])(
  "only restores the loaded tutorial that requested the callback: %p",
  (current) => {
    const state = store.getState();
    const requested = { ...state.game, scenarioId: 0, tutorialStep: 4 };
    const dispatch = jest.fn();
    restoreLoadedTutorial(
      requested,
      TUTORIALS.find((tutorial) => tutorial.id === 0)!.tutorialSteps!,
    )(
      dispatch,
      () => ({
        ...state,
        card: { ...state.card, name: "FACILITIES" },
        game: { ...requested, ...current },
      }),
      undefined,
    );
    expect(dispatch).toHaveBeenCalledTimes(current.expectedActions);
  },
);

it("a delayed tutorial restoration cannot replace a screen the player opened", () => {
  const state = store.getState();
  const requested = {
    ...state.game,
    inGame: true,
    scenarioId: 1,
    tutorialStep: -1,
  };
  const dispatch = jest.fn();
  restoreLoadedTutorial(
    requested,
    TUTORIALS.find((tutorial) => tutorial.id === 1)!.tutorialSteps!,
  )(
    dispatch,
    () => ({
      ...state,
      game: requested,
      card: { ...state.card, name: "ACHIEVEMENTS" },
    }),
    undefined,
  );
  expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
    { type: "game/delta", payload: { tutorialStep: 0 } },
  ]);
});

it.each([start.type, resume.type, launchRun.type])(
  "%s finishes loading without taking navigation from the player's newer screen",
  (type) => {
    const loading = cardReducer(initialCard, { type });
    expect(cardReducer(loading, loaded()).name).toBe("FACILITIES");
    const gallery = cardReducer(loading, navigate("ACHIEVEMENTS"));
    expect(cardReducer(gallery, navigateBack()).name).toBe("LOADING");
    const completedGallery = cardReducer(gallery, loaded());
    expect(completedGallery.name).toBe("ACHIEVEMENTS");
    expect(completedGallery.ts).toBe(gallery.ts);
    expect(cardReducer(completedGallery, navigateBack()).name).toBe(
      "FACILITIES",
    );
    const manual = cardReducer(gallery, navigate("MANUAL"));
    const finished = cardReducer(manual, loaded());
    expect(finished.name).toBe("MANUAL");
    expect(finished.ts).toBe(manual.ts);
    const back = cardReducer(finished, navigateBack());
    expect(back.name).toBe("ACHIEVEMENTS");
    expect(cardReducer(back, navigateBack()).name).toBe("FACILITIES");
  },
);

it("names the place and the remedy for a weather download failure, logging the cause", () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const raw = "Could not fetch the weather for SF: Failed to fetch";
    expect(weatherFailureMessage(raw, "San Francisco, CA")).toBe(
      "Could not load the weather for San Francisco, CA. Check your connection and try again.",
    );
    expect(warn).toHaveBeenCalledWith(raw);
    const other = '"x" is not a location id weather can be loaded for';
    expect(weatherFailureMessage(other, "Anywhere")).toBe(other);
  } finally {
    warn.mockRestore();
  }
});

it.each([404, 503])(
  "preserves HTTP %s weather failures without connection advice",
  async (status) => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status });
    try {
      const failure = await new Promise<string | undefined>((resolve) =>
        initWeather("OfflineCity", resolve),
      );
      expect(weatherFailureMessage(failure!, "San Francisco, CA")).toBe(
        `Could not load the weather for OfflineCity: ${status} fetching OfflineCity's weather file`,
      );
    } finally {
      global.fetch = originalFetch;
    }
  },
);

it("preserves weather decoding failures without connection advice", async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(0),
  });
  try {
    const failure = await new Promise<string | undefined>((resolve) =>
      initWeather("OfflineCity", resolve),
    );
    expect(weatherFailureMessage(failure!, "San Francisco, CA")).toBe(
      "Could not load the weather for OfflineCity: Weather file is 0 bytes, too short to be one",
    );
  } finally {
    global.fetch = originalFetch;
  }
});

it("gives connection advice when the weather fetch rejects", async () => {
  const originalFetch = global.fetch;
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  global.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch"));
  try {
    const failure = await new Promise<string | undefined>((resolve) =>
      initWeather("OfflineCity", resolve),
    );
    expect(weatherFailureMessage(failure!, "San Francisco, CA")).toBe(
      "Could not load the weather for San Francisco, CA. Check your connection and try again.",
    );
  } finally {
    global.fetch = originalFetch;
    warn.mockRestore();
  }
});
