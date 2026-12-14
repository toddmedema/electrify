/**
 * The reducers used to form an import cycle: Card needed Game's action creators while its own
 * slice was being built, and Game reached back to Store (which builds Card) and to Scenarios
 * (which imports Card). Whichever of those modules an entry point happened to load first decided
 * whether the store assembled or blew up with "Cannot read properties of undefined (reading
 * 'type')" or "No reducer provided for key card".
 *
 * Each case here loads one module in isolation as the first thing in a fresh registry, which is
 * what used to crash. They pass only while the cycle stays broken.
 */
export {}; // Every module here is loaded with require(), so this marks the file as one itself

describe("module import order", () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it("accepts saved regional plots when geography loads before Hydro", () => {
    require("../data/RegionalGeography");
    const { regionalTileCoordinates } = require("../helpers/RegionalMap");
    expect(regionalTileCoordinates("frontier:1:0")).toEqual({ q: 1, r: 0 });
  });

  it("builds the store when the game reducer is loaded first", () => {
    const gameReducer = require("./Game").default;
    expect(typeof gameReducer).toBe("function");
    const { store } = require("../Store");
    expect(store.getState().game.inGame).toBe(false);
    expect(store.getState().card.name).toBe("MAIN_MENU");
  });

  it("builds the store when the card reducer is loaded first", () => {
    const cardReducer = require("./Card").default;
    expect(typeof cardReducer).toBe("function");
    expect(require("../Store").store.getState().card.name).toBe("MAIN_MENU");
  });

  it("builds the store when the scenarios are loaded first", () => {
    expect(require("../data/Scenarios").SCENARIOS.length).toBeGreaterThan(0);
    expect(require("../Store").store.getState().game.inGame).toBe(false);
  });

  it("loads scenario data for simulation workers without Material UI", () => {
    // Scenario data is shared with every forecasting worker. A presentation dependency here
    // also ships the component library and its styling runtime to those workers.
    jest.doMock("@mui/material", () => {
      throw new Error("Scenario data must not load Material UI");
    });
    try {
      expect(require("../data/Scenarios").SCENARIOS.length).toBeGreaterThan(0);
    } finally {
      jest.dontMock("@mui/material");
    }
  });

  it("runs a detached simulation without initializing the live store", () => {
    jest.doMock("../Store", () => {
      throw new Error("Detached simulation initialized the store");
    });
    try {
      const { runSimulation } = require("../testing/Simulator");
      expect(runSimulation({ scenarioId: 100, months: 1 }).outcome).toBe(
        "inProgress",
      );
    } finally {
      jest.dontMock("../Store");
    }
  });

  it("builds the store when it is loaded first", () => {
    expect(require("../Store").store.getState().card.name).toBe("MAIN_MENU");
  });

  it("initializes standard graphics when the store is loaded outside a browser", () => {
    const windowProperty = Object.getOwnPropertyDescriptor(
      globalThis,
      "window",
    )!;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: undefined,
    });
    try {
      const readSettings = () => require("../Store").store.getState().settings;
      expect(readSettings).not.toThrow();
      expect(readSettings().highQualityGraphics).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "window", windowProperty);
    }
  });
});
