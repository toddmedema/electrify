import { TICKS_PER_MONTH } from "./Constants";
import { parseSave, serializeSave } from "./SaveGame";
import { SAVE_SCHEMA_VERSION } from "./SaveSchema";
import { upgradeSave } from "./SaveUpgrade";
import { getTimeFromTimeline } from "./helpers/DateTime";
import { acquisitionQuote, expansionNetWorth } from "./helpers/Expansion";
import { facilityCashBack } from "./helpers/Financials";
import { currentTick } from "./helpers/GameSelectors";
import reducer, { tickState } from "./reducers/Game";
import { acquireUtility } from "./reducers/GameActions";
import { createGame } from "./testing/Simulator";
import type { GameType, SaveGameType } from "./Types";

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

// Schema 41 was the last format with the hand-made board.
const RETIRED_BOARD_SCHEMA = 41;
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

/**
 * A Valley run as the hand-made board saved it: Valley Electric bought with the old loan IDs,
 * Vergennes bought on credit through its town lot, an ordinary lot and placed plants.
 */
function retiredValleySave() {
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
  const raw = retiredSave(advance(bought, 2));
  const old = raw.game;
  // Bought this month, so no recorded month close predates the town's acquisition.
  const minute = old.date.minute;
  raw.schemaVersion = RETIRED_BOARD_SCHEMA;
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
  old.timeline = old.timeline.map((tick) => ({
    ...tick,
    territories: {},
  }));
  return raw;
}

it("moves a Valley run onto the regional board with its acquisitions, debt and net worth", () => {
  const raw = retiredValleySave();
  const before = bookValue(raw.game);
  const game = parseSave(json(raw))!.game;
  expect(game).toBeDefined();
  expect(game).not.toHaveProperty("territoryNetwork");
  expect(game.regionalMapVersion).toBe(3);
  expect(game.facilities[0]).not.toHaveProperty("tileId");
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
