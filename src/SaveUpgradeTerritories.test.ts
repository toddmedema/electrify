import { TICKS_PER_MONTH } from "./Constants";
import { parseSave, serializeSave } from "./SaveGame";
import { SAVE_SCHEMA_VERSION } from "./SaveSchema";
import { upgradeSave } from "./SaveUpgrade";
import { getTimeFromTimeline, MINUTES_PER_MONTH } from "./helpers/DateTime";
import { acquisitionQuote, expansionNetWorth } from "./helpers/Expansion";
import { facilityCashBack } from "./helpers/Financials";
import { currentTick } from "./helpers/GameSelectors";
import reducer, { tickState } from "./reducers/Game";
import { acquireUtility } from "./reducers/GameActions";
import { createGame } from "./testing/Simulator";
import type { GameType, SaveGameType, ScenarioType } from "./Types";
import { getScenario } from "./data/Scenarios";
import {
  objectiveContextForGame,
  scenarioObjectiveDefinitions,
} from "./helpers/ObjectiveRules";
import { reissueObjectiveProgress } from "./helpers/ScenarioObjectives";
import { modRuntimeDigest, modSetupDigest } from "./helpers/ScenarioMod";
import { modScenario } from "./mods/ModScenario";

/** The hand-made board's record, which current types no longer describe. */
type RetiredGame = GameType & {
  territoryNetwork?: unknown;
  // Old lot IDs aren't regional tile IDs.
  facilities: (GameType["facilities"][number] & { tileId?: string })[];
};
type RetiredSave = Omit<SaveGameType, "game"> & { game: RetiredGame };
const retiredSave = (game: GameType) =>
  json(serializeSave(game)) as unknown as RetiredSave;

// The fixture buys Valley Electric directly; reaching Rutland's border isn't what this file tests.
jest.mock("./helpers/RegionalMap", () => ({
  ...jest.requireActual("./helpers/RegionalMap"),
  bordersCompetitor: () => true,
}));

// Schemas 42 and 43 saved the hand-made board; 41 predates recorded land costs.
const RETIRED_BOARD_SCHEMA = 42;
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

function advance(game: GameType, months: number) {
  for (let i = 0; i < months * TICKS_PER_MONTH; i++) tickState(game);
  return game;
}

/** What the old balance sheet counted: cash, fleet, acquisition ledger and board lots. */
function bookValue(game: GameType & { territoryNetwork?: unknown }) {
  const lots = (
    game.territoryNetwork as { tilePurchases?: { price: number }[] }
  )?.tilePurchases;
  const minute = game.date.minute;
  return (
    getTimeFromTimeline(minute, game.timeline)!.cash +
    game.facilities.reduce((sum, f) => sum + facilityCashBack(f, minute), 0) +
    expansionNetWorth(game, minute) +
    (lots ?? []).reduce((sum, receipt) => sum + receipt.price, 0)
  );
}

/** The ownership goal as the hand-made board named it: towns by their lots. */
const RETIRED_TARGETS: Readonly<Record<string, string>> = {
  "vergennes-electric": "parcel-1",
  "waterbury-light-power": "parcel-5",
  "bristol-power": "parcel-9",
  "middlebury-municipal-light": "parcel-11",
};
function retiredObjectives(scenario: ScenarioType, game: GameType) {
  return scenarioObjectiveDefinitions(scenario, game).map((objective) =>
    objective.metric === "utilityOwnership"
      ? {
          ...objective,
          targets: objective.targets.map((id) => RETIRED_TARGETS[id] ?? id),
        }
      : objective,
  );
}
/** Digest the recorded evidence as the hand-made board's goal did. */
function retiredEvidence(game: RetiredGame, scenario: ScenarioType) {
  const objectives = retiredObjectives(scenario, game);
  const context = objectiveContextForGame(game, {
    ...scenario,
    ...(scenario.mod
      ? {
          mod: {
            ...scenario.mod,
            rules: { ...scenario.mod.rules, objectives },
          },
        }
      : { utilityMarket: { ...scenario.utilityMarket!, objectives } }),
  });
  game.objectiveProgress = reissueObjectiveProgress(
    game.objectiveProgress!,
    objectives,
    context,
    game.objectiveProgress!.retentionBaseline,
  )!;
}

/**
 * A Valley run as the hand-made board saved it: Valley Electric bought with the old loan IDs,
 * Vergennes bought on credit through its town lot, an ordinary lot and placed plants.
 */
function retiredValleySave(
  monthsAfterPurchase = 2,
  schema = RETIRED_BOARD_SCHEMA,
) {
  const game = advance(createGame({ scenarioId: 116, seed: 61 }), 3);
  currentTick(game)!.cash = 2e9;
  const quote = acquisitionQuote(game, "valley-electric")!;
  expect(quote).toBeDefined();
  const bought = json(
    reducer(
      game,
      acquireUtility({
        targetId: "valley-electric",
        financed: true,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  expect(bought.utilityExpansion!.acquisitions).toHaveLength(1);
  const raw = retiredSave(advance(bought, monthsAfterPurchase));
  const old = raw.game;
  // Bought this month, so no recorded month close predates the town's acquisition.
  const minute = old.date.minute;
  raw.schemaVersion = schema;
  delete old.regionalMapVersion;
  old.territoryNetwork = {
    version: 3,
    tilePurchases: [
      { tileId: "parcel-1:city", minute, price: 32e6 },
      { tileId: "parcel-0:site-1", minute, price: 3e6 },
      {
        tileId: "frontier:4:-1",
        minute,
        price: 5e6,
        connectionDistance: 2,
        connectionMinute: minute,
      },
    ],
  };
  for (const loan of old.utilityExpansion!.loans)
    loan.id = `scenario-116-${loan.targetId}-${loan.kind}`;
  old.utilityExpansion!.loans.push({
    id: "scenario-116-parcel-1-purchase",
    targetId: "parcel-1",
    kind: "purchase",
    principal: 40e6,
    loanAmountLeft: 39.5e6,
    loanMonthlyPayment: 400e3,
    interestRate: old.interestRate,
    months: 120,
    minuteCreated: minute,
  });
  old.facilities[0] = {
    ...old.facilities[0],
    territoryId: "champlain",
    tileId: "champlain:site-1",
  };
  // Schema 42 recorded the land share of a purchase; schema 41 had no such field.
  if (schema >= 42) old.facilities[0].landCost = 1.5e6;
  else delete old.facilities[0].landCost;
  old.timeline = old.timeline.map((tick) => ({
    ...tick,
    territories: {},
  }));
  retiredEvidence(old, getScenario(116)!);
  return raw;
}

it.each([41, 42, 43])(
  "moves a schema %i Valley run onto the regional board with its acquisitions, debt and net worth",
  (schema) => {
    const raw = retiredValleySave(2, schema);
    const before = bookValue(raw.game);
    const game = parseSave(json(raw))!.game;
    expect(game).toBeDefined();
    expect(game).not.toHaveProperty("territoryNetwork");
    // A migrated run carries the same map fields as a new one, or it could not be loaded again.
    const fresh = createGame({ scenarioId: 116, seed: 61 });
    expect(game.regionalMapVersion).toBe(fresh.regionalMapVersion);
    expect(game.regionalHydroSitingVersion).toBe(
      fresh.regionalHydroSitingVersion,
    );
    expect(parseSave(json(serializeSave(game)))).not.toBeNull();
    expect(game.facilities[0]).not.toHaveProperty("tileId");
    expect(game.facilities[0].landCost).toBe(schema >= 42 ? 1.5e6 : undefined);
    expect(game.facilities[0]).not.toHaveProperty("territoryId");
    expect(game.timeline.some((tick) => "territories" in tick)).toBe(false);
    const state = game.utilityExpansion!;
    expect(state.acquisitions.map((receipt) => receipt.targetId)).toEqual([
      "valley-electric",
      "vergennes-electric",
    ]);
    expect(state.acquisitions[1]).toMatchObject({
      minute: raw.game.date.minute,
      financed: true,
    });
    expect(state.loans.map((loan) => loan.id).sort()).toEqual([
      "acquisition-valley-electric-assumed",
      "acquisition-valley-electric-purchase",
      "acquisition-vergennes-electric-purchase",
    ]);
    const valleyLoans = raw.game.utilityExpansion!.loans.filter(
      (loan: { targetId: string }) => loan.targetId === "valley-electric",
    );
    for (const loan of valleyLoans)
      expect(state.loans).toContainEqual({
        ...loan,
        id: `acquisition-${loan.targetId}-${loan.kind}`,
      });
    expect(bookValue(game)).toBeCloseTo(before, 0);
  },
);

it("moves a Valley run kept going after its final month", () => {
  // Bought in month 3; 237 more months reach the 240-month term's end.
  const raw = retiredValleySave(237);
  expect(raw.game.date.monthsElapsed).toBe(240);
  // The town was bought within the term, so it joins the scored retention baseline.
  const network = raw.game.territoryNetwork as {
    tilePurchases: { minute: number }[];
  };
  for (const receipt of network.tilePurchases)
    receipt.minute -= MINUTES_PER_MONTH;
  for (const loan of raw.game.utilityExpansion!.loans)
    if (loan.targetId === "parcel-1") loan.minuteCreated -= MINUTES_PER_MONTH;
  const before = bookValue(raw.game);
  const game = parseSave(json(raw))!.game;
  expect(game).toBeDefined();
  expect(
    game.utilityExpansion!.acquisitions.map((receipt) => receipt.targetId),
  ).toEqual(["valley-electric", "vergennes-electric"]);
  expect(bookValue(game)).toBeCloseTo(before, 0);
  expect(parseSave(json(serializeSave(game)))).not.toBeNull();
});

it("moves a Valley mod saved before markets were data onto its base's market", () => {
  const scenario = modScenario({
    schemaVersion: 1,
    gameApi: 1,
    id: "community-valley",
    title: "Community Valley",
    creator: "Planner",
    version: "1",
    description: "Keep the regional utility supplied.",
    baseScenarioId: 116,
    seed: 61,
    scenario: { cash: 1e9, dollarsPerkWh: 0.105 },
  });
  const game = advance(
    createGame({ scenarioId: 999, scenario, seed: 61, difficulty: "Employee" }),
    2,
  );
  const raw = retiredSave(game);
  raw.schemaVersion = RETIRED_BOARD_SCHEMA;
  delete raw.game.regionalMapVersion;
  raw.game.territoryNetwork = { version: 3, tilePurchases: [] };
  const custom = raw.game.customScenario!;
  retiredEvidence(raw.game, custom);
  delete custom.utilityMarket;
  custom.mod!.rules.objectives = retiredObjectives(custom, raw.game);
  custom.mod!.setupDigest = modSetupDigest(custom);
  custom.mod!.runtimeDigest = modRuntimeDigest(custom.mod!);

  const migrated = parseSave(json(raw))!.game;
  expect(migrated).toBeDefined();
  expect(migrated.customScenario!.utilityMarket).toEqual(
    getScenario(116)!.utilityMarket,
  );
  expect(
    migrated.customScenario!.mod!.rules.objectives.find(
      ({ metric }) => metric === "utilityOwnership",
    ),
  ).toMatchObject({
    targets: getScenario(116)!.utilityMarket!.competitors.map(({ id }) => id),
  });
  expect(migrated.objectiveProgress!.entries.map(({ id }) => id)).toEqual(
    game.objectiveProgress!.entries.map(({ id }) => id),
  );
  expect(parseSave(json(serializeSave(migrated)))).not.toBeNull();
  expect(() => advance(migrated, 1)).not.toThrow();
});

it("refunds a dam on a retired hydro lot at its book value", () => {
  const raw = retiredValleySave();
  const dam = raw.game.facilities.find(({ name }) => name === "Hydro")!;
  expect(dam).toBeDefined();
  raw.game.commissionedHydroSiteIds = raw.game.commissionedHydroSiteIds.map(
    (id) => (id === dam.hydroSiteId ? "scenario-116-parcel-7-hydro" : id),
  );
  dam.hydroSiteId = "scenario-116-parcel-7-hydro";
  const before = bookValue(raw.game);
  const game = parseSave(json(raw))!.game;
  expect(game.facilities.map(({ id }) => id)).not.toContain(dam.id);
  expect(game.commissionedHydroSiteIds).not.toContain(
    "scenario-116-parcel-7-hydro",
  );
  expect(bookValue(game)).toBeCloseTo(before, 0);
});

it("keeps a migrated Valley run idempotent and deterministic when resumed", () => {
  const raw = retiredValleySave();
  const first = parseSave(json(raw))!.game;
  const again = parseSave(json(serializeSave(first)))!.game;
  expect(json(again)).toEqual(json(first));
  const resumed = parseSave(json(raw))!.game;
  advance(first, 1);
  advance(resumed, 1);
  expect(json(resumed)).toEqual(json(first));
  expect(parseSave(json(serializeSave(first)))).not.toBeNull();
});

it("moves a map tutorial onto its regional board", () => {
  const game = createGame({ scenarioId: 0, seed: 7 });
  const raw = retiredSave(advance(game, 1));
  raw.schemaVersion = RETIRED_BOARD_SCHEMA;
  delete raw.game.regionalMapVersion;
  raw.game.territoryNetwork = {
    version: 3,
    tutorialStarter: true,
    tilePurchases: [{ tileId: "champlain:site-3", minute: 0, price: 2e6 }],
  };
  raw.game.facilities[0].tileId = "champlain:site-2";
  const cash = getTimeFromTimeline(
    raw.game.date.minute,
    raw.game.timeline,
  )!.cash;
  const migrated = parseSave(json(raw))!.game;
  expect(migrated).toBeDefined();
  expect(migrated).not.toHaveProperty("territoryNetwork");
  expect(migrated.facilities[0]).not.toHaveProperty("tileId");
  expect(currentTick(migrated)!.cash).toBeCloseTo(cash + 2e6, 0);
  expect(() => advance(migrated, 1)).not.toThrow();
});

it("leaves co-op grids, current saves and future schemas alone", () => {
  const raw = retiredValleySave();
  const coop = { ...raw, game: { ...raw.game, multiplayer: { seat: "a" } } };
  expect(upgradeSave(json(coop))!.game).toEqual(coop.game);
  const current = serializeSave(createGame({ scenarioId: 116, seed: 61 }));
  expect(parseSave(json(current))?.game).toEqual(json(current).game);
  expect(
    parseSave({ ...json(current), schemaVersion: SAVE_SCHEMA_VERSION + 1 }),
  ).toBeNull();
});

it.each([null, { tilePurchases: "lots" }, { tilePurchases: [{ price: 1 }] }])(
  "rejects a malformed retired board %p",
  (network) => {
    const raw = retiredValleySave();
    raw.game.territoryNetwork = network;
    expect(parseSave(raw)).toBeNull();
  },
);
