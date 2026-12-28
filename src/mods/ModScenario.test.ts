import { validRenewalPrices } from "../helpers/BuildValidation";
import { currentTick } from "../helpers/GameSelectors";
import { initEconomyFromCsv } from "../data/Economy";
import { loadSimData } from "../testing/SimData";
import { replacementValue } from "../helpers/Hazards";
import { retrofitCost } from "../helpers/Retrofit";
import { matchScenario } from "../multiplayer/World";
import { validBrowseState } from "../multiplayer/Browse";
import reducer, {
  cancelRetrofit,
  quit,
  renewFacility,
  tickState,
} from "../reducers/Game";
import { TICKS_PER_MONTH } from "../Constants";
import { TextEncoder } from "util";
import { modIssue, modScenario, modValidationDiagnostics } from "./ModScenario";
import { MOD_API_VERSION, ModPackage, validateMod } from "./ModSchema";
import { createGame } from "../testing/Simulator";
import { DEFAULT_CUSTOM_SCENARIO, SCENARIOS } from "../data/Scenarios";
import { GENERATORS, STORAGE } from "../data/Facilities";
import { inEraMoney } from "../data/FuelPrices";
import { inEraRate } from "../data/RetailRates";
import { CHERNOBYL_SCENARIO } from "../data/ChernobylScenario";
import { runMonths } from "../testing/SimulationTestHelpers";
import {
  validScenarioMod,
  modRuntimeDigest,
  modSetupDigest,
} from "../helpers/ScenarioMod";
import { standardCustomRate } from "../helpers/CustomSetup";
import { policyTotalCost } from "../helpers/Policies";
import { serializeSave, parseSave } from "../SaveGame";
import { store } from "../Store";
import { playOutOnTheStore } from "../testing/LiveClockFixture";
import { startAchievements } from "../desktop/AchievementObserver";
import * as User from "../reducers/User";
import type { GameType, ScenarioModType } from "../Types";
import { roundTrip } from "../testing/SaveForgery";
Object.assign(global, { TextEncoder });
const fixture = (): ModPackage => ({
  schemaVersion: 1,
  gameApi: MOD_API_VERSION,
  id: "test-grid",
  title: "Test Grid",
  creator: "Creator",
  version: "1",
  seed: 42,
  baseScenarioId: 999,
  description: "Plan a reliable community grid.",

  facilities: {
    Solar: { buildCost: 0.5 },
    Battery: { annualOperatingCost: 2 },
  },
  programs: { efficiency: 0.5 },
});

test("valid content resolves to a detached scenario carrying only its runtime effects", () => {
  const pack = fixture();
  const scenario = modScenario(pack, "123");
  expect(scenario.id).toBe(999);
  expect(scenario.seed).toBe(42);
  expect(scenario.mod).toEqual(
    expect.objectContaining({
      source: expect.objectContaining({
        id: "test-grid",
        title: "Test Grid",
        creator: "Creator",
        version: "1",
        workshopId: "123",
      }),
      facilities: pack.facilities,
      programs: pack.programs,
    }),
  );
  expect(scenario).not.toHaveProperty("modPackage");
  pack.facilities!.Solar!.buildCost = 9;
  expect(scenario.mod!.facilities!.Solar!.buildCost).toBe(0.5);
  expect(modIssue({ ...fixture(), gameApi: MOD_API_VERSION + 1 })).toMatch(
    /gameApi must be 1/,
  );
  expect(modIssue(fixture())).toBeUndefined();
  expect(() => modScenario({ ...fixture(), baseScenarioId: 998 })).toThrow(
    /baseScenarioId is not a scenario/,
  );
  expect(() =>
    modScenario({
      ...fixture(),
      officialArcs: [{ scenarioId: 998, includeChoices: true }],
    }),
  ).toThrow();
  expect(() => validateMod({ ...fixture(), engineScript: "bad" })).toThrow(
    /engineScript is not a supported field/,
  );
});

test("message events after the resolved scenario end are rejected", () => {
  const notice = {
    id: "late",
    startMonth: 13,
    title: "Late",
    message: "Too late.",
  };
  expect(() =>
    modScenario({
      ...fixture(),
      scenario: { durationMonths: 12 },
      events: [notice],
    }),
  ).toThrow(/events\[0\].startMonth.*month 13.*month 12/);
  expect(() =>
    modScenario({
      ...fixture(),
      scenario: { durationMonths: 13 },
      events: [notice],
    }),
  ).not.toThrow();
});

test("money the author left unset follows a changed starting year", () => {
  const custom = modScenario({
    ...fixture(),
    scenario: { startingYear: 2060 },
  });
  expect(custom.cash).toBe(
    inEraMoney(DEFAULT_CUSTOM_SCENARIO.cash, 2060, 2020),
  );
  expect(custom.cash).not.toBe(DEFAULT_CUSTOM_SCENARIO.cash);
  expect(custom.dollarsPerkWh).toBe(
    standardCustomRate({ ...DEFAULT_CUSTOM_SCENARIO, startingYear: 2060 }),
  );
  const base = SCENARIOS.find((s) => s.id === 114)!;
  const authored = modScenario({
    ...fixture(),
    baseScenarioId: 114,
    scenario: { startingYear: 2000 },
  });
  expect(authored.cash).toBe(inEraMoney(base.cash, 2000, base.startingYear));
  expect(authored.dollarsPerkWh).toBe(
    inEraRate(base.dollarsPerkWh, 2000, base.startingYear),
  );
  expect(authored.dollarsPerkWh).not.toBe(base.dollarsPerkWh);
  expect(authored.feePerKgCO2e).toBe(
    inEraMoney(base.feePerKgCO2e, 2000, base.startingYear),
  );
  const unchanged = modScenario({ ...fixture(), baseScenarioId: 114 });
  expect(unchanged.cash).toBe(base.cash);
  expect(unchanged.dollarsPerkWh).toBe(base.dollarsPerkWh);
  const explicit = modScenario({
    ...fixture(),
    scenario: { startingYear: 2060, cash: 5, dollarsPerkWh: 0.2 },
  });
  expect(explicit.cash).toBe(5);
  expect(explicit.dollarsPerkWh).toBe(0.2);
});

test("Hurricane Season imports require room for the latest restoration across difficulties", () => {
  const pack = (durationMonths: number): ModPackage => ({
    ...fixture(),
    officialArcs: [{ scenarioId: 104, includeChoices: true }],
    scenario: { durationMonths },
  });
  for (const months of [180, 234]) {
    expect(modValidationDiagnostics(pack(months))).toContainEqual(
      expect.objectContaining({
        code: "outside-term",
        path: "rules.officialArcs[104].restoration-2018",
        severity: "error",
        message: expect.stringContaining("month 235"),
      }),
    );
  }
  const events = modScenario(pack(235), undefined, "CEO").mod!.rules.arcEvents!;
  expect(events.map((event) => event.source?.phaseId).sort()).toEqual([
    "landfall",
    "landfall-2018",
    "outlook",
    "outlook-2018",
    "restoration",
    "restoration-2018",
  ]);
});

test("mod event selection carries its future demand into the chosen era without replacing author prices or duration", () => {
  const scenario = modScenario({
    ...fixture(),
    officialArcs: [{ scenarioId: 106, includeChoices: true }],
    scenario: {
      startingYear: 2040,
      dollarsPerkWh: 0.3,
      durationMonths: 120,
    },
  });
  expect(scenario.loadAdditions).toEqual([
    expect.objectContaining({ label: "Data Centers", startsYear: 2046 }),
  ]);
  expect(scenario.dollarsPerkWh).toBe(0.3);
  expect(scenario.durationMonths).toBe(120);
  expect(() =>
    modScenario({
      ...fixture(),
      officialArcs: [{ scenarioId: 106, includeChoices: true }],
      scenario: { startingYear: 2040, durationMonths: 72 },
    }),
  ).toThrow(/outside this 72-month run/);
});

test("base scenario existing industrial loads remain present when the era changes", () => {
  const scenario = modScenario({
    ...fixture(),
    baseScenarioId: 114,
    scenario: { startingYear: 2040 },
  });
  expect(scenario.loadAdditions).toEqual([
    expect.objectContaining({
      label: "Copperbelt mines",
      startsYear: 2040,
      peakW: 65000000,
    }),
  ]);
});

const regularGame = () =>
  createGame({
    scenarioId: 999,
    scenario: { ...DEFAULT_CUSTOM_SCENARIO },
    seed: 42,
    difficulty: "Manager",
  });
const moddedGame = (pack = fixture()) =>
  createGame({
    scenarioId: 999,
    scenario: modScenario(pack, undefined, "Manager"),
    seed: 42,
    difficulty: "Manager",
  });

test("facility and program modifiers are run-local and survive save loading", () => {
  const regular = regularGame();
  const modded = moddedGame();
  const solar = (game: GameType) =>
    GENERATORS(game, 1e8, [10], [100]).find((g) => g.name === "Solar")!;
  const moddedSolar = solar(modded);
  const standardSolar = solar(regular);
  expect(moddedSolar.landCost).toBeGreaterThan(0);
  expect(moddedSolar.landCost).toBe(standardSolar.landCost);
  expect(moddedSolar.buildCost - moddedSolar.landCost!).toBe(
    (standardSolar.buildCost - standardSolar.landCost!) * 0.5,
  );
  expect(STORAGE(modded, 1e8)[0].annualOperatingCost).toBe(
    STORAGE(regular, 1e8)[0].annualOperatingCost * 2,
  );
  expect(policyTotalCost(modded, "efficiency", 1)).toBe(
    policyTotalCost(regular, "efficiency", 1) * 0.5,
  );
  expect(modded.runIdentity).toBeUndefined();
  const save = serializeSave(modded);
  const restored = parseSave(JSON.parse(JSON.stringify(save)));
  expect(restored?.game.customScenario?.mod).toEqual(
    modded.customScenario!.mod,
  );
  expect(solar(restored!.game).buildCost).toBe(solar(modded).buildCost);
  const invalid = JSON.parse(JSON.stringify(save));
  invalid.game.customScenario.mod.programs.solar = -1;
  expect(parseSave(invalid)).toBeNull();
});

test("first-release runtime snapshots reject unknown names, oversized text and forged official identity", () => {
  for (const mutate of [
    (mod: ScenarioModType) =>
      Object.assign(mod.facilities!, { "Retired Plant": { buildCost: 2 } }),
    (mod: ScenarioModType) =>
      Object.assign(mod.programs!, { retiredProgram: 2 }),
    (mod: ScenarioModType) => {
      mod.source.title = "x".repeat(500);
    },
  ]) {
    const save = roundTrip(moddedGame());
    mutate(save.game.customScenario.mod);
    expect(parseSave(save)).toBeNull();
  }
  const wrongId = roundTrip(moddedGame());
  wrongId.game.customScenario.id = 100;
  expect(parseSave(wrongId)).toBeNull();
});

test("mod notifications are committed once and survive save loading", () => {
  const game = moddedGame({
    ...fixture(),
    events: [
      {
        id: "review-grid",
        startMonth: 1,
        title: "Review grid",
        message: "Check the first month.",
      },
    ],
  });
  expect(
    game.eventLog.filter((event) => event.title === "Review grid"),
  ).toHaveLength(1);
  for (let i = 0; i < TICKS_PER_MONTH; i++) tickState(game);
  expect(
    game.eventLog.filter((event) => event.title === "Review grid"),
  ).toHaveLength(1);
  const restored = parseSave(roundTrip(game))!;
  expect(restored.game.reportedEventKeys).toContain(
    "mod:test-grid:review-grid",
  );
  for (let i = 0; i < 4; i++) tickState(restored.game);
  expect(
    restored.game.eventLog.filter((event) => event.title === "Review grid"),
  ).toHaveLength(1);
});

test("a modded run that reaches its end is unranked, submits no score and earns no achievements", () => {
  jest.useFakeTimers();
  const submit = jest.spyOn(User, "submitHighscore");
  try {
    store.dispatch(quit());
    const game = moddedGame({ ...fixture(), scenario: { durationMonths: 6 } });
    playOutOnTheStore(game, 6);
    jest.runOnlyPendingTimers();
    const victory = store.getState().ui.victory;
    expect(victory).toEqual(
      expect.objectContaining({
        scenarioName: "Test Grid",
        ranked: false,
        modded: true,
      }),
    );
    expect(submit).not.toHaveBeenCalled();
  } finally {
    submit.mockRestore();
    jest.useRealTimers();
  }
  const submitAchievements = jest.fn(async () => {});
  const state = {
    game: {
      customScenario: modScenario(fixture()),
      desktopAchievements: { earned: ["FIRST_SPARK"] },
    },
    saves: { transitioning: false },
  };
  const stop = startAchievements(
    {
      getState: () => state as never,
      subscribe: () => () => {},
    },
    { submitAchievements } as never,
  );
  stop();
  expect(submitAchievements).not.toHaveBeenCalled();
});

test("mod runs cannot enter co-op through custom setup or the wire", () => {
  const regular = {
    scenarioId: 999,
    difficulty: "Manager" as const,
    customScenario: { ...DEFAULT_CUSTOM_SCENARIO },
  };
  expect(matchScenario(regular).scenario.id).toBe(999);
  const customScenario = modScenario(fixture());
  expect(() => matchScenario({ ...regular, customScenario })).toThrow();
  const browse = {
    session: "test",
    revision: 0,
    phase: "browsing",
    card: "CUSTOM_GAME",
    difficulty: "Manager",
    custom: regular.customScenario,
  };
  expect(validBrowseState(browse)).toBe(true);
  expect(validBrowseState({ ...browse, custom: customScenario })).toBe(false);
});

test("D1 rejects every unavailable inherited asset before launch", () => {
  expect(() =>
    modScenario({
      ...fixture(),
      baseScenarioId: 108,
      scenario: { startingYear: 1980 },
    }),
  ).toThrow(/unavailable/);
  expect(() =>
    modScenario({ ...fixture(), baseScenarioId: 108 }),
  ).not.toThrow();
});

test("D4 rejects edited saved factors beyond the package bounds", () => {
  const save = roundTrip(moddedGame());
  save.game.customScenario.mod.facilities.Solar.buildCost = 1e308;
  save.game.customScenario.mod.runtimeDigest = modRuntimeDigest(
    save.game.customScenario.mod,
  );
  expect(parseSave(save)).toBeNull();
  save.game.customScenario.mod.facilities.Solar.buildCost = 10;
  save.game.customScenario.mod.runtimeDigest = modRuntimeDigest(
    save.game.customScenario.mod,
  );
  expect(parseSave(save)).not.toBeNull();
});

test("diagnostics retain every independently unavailable asset and event path", () => {
  const diagnostics = modValidationDiagnostics({
    ...fixture(),
    baseScenarioId: 108,
    scenario: { startingYear: 1980, durationMonths: 6 },
    events: [
      {
        id: "review",
        startMonth: 12,
        title: "Review",
        message: "Review the grid.",
      },
    ],
  });
  expect(
    diagnostics
      .filter((d) => d.code === "starting-asset-unavailable")
      .map((d) => d.path),
  ).toHaveLength(3);
  for (const asset of ["Solar", "Natural Gas CC", "Battery"])
    expect(
      diagnostics.some(
        (d) =>
          d.code === "starting-asset-unavailable" && d.message.includes(asset),
      ),
    ).toBe(true);
  expect(diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: "outside-term",
        path: "events[0].startMonth",
        severity: "error",
      }),
    ]),
  );
});

test("runtime snapshots reject edited event count, month and text even with a fresh digest", () => {
  const original = moddedGame({
    ...fixture(),
    events: [
      {
        id: "review",
        startMonth: 2,
        title: "Review",
        message: "Check the grid.",
      },
    ],
  });
  for (const mutate of [
    (mod: ScenarioModType) => {
      mod.rules.events = Array.from({ length: 101 }, (_, i) => ({
        ...mod.rules.events[0],
        id: `event-${i}`,
        key: `mod:test-grid:event-${i}`,
      }));
    },
    (mod: ScenarioModType) => {
      mod.rules.events[0].startMonth = -1;
    },
    (mod: ScenarioModType) => {
      mod.rules.events[0].possibleStartMonths = { from: 1200, to: 1200 };
    },
    (mod: ScenarioModType) => {
      mod.rules.events[0].title = "x".repeat(101);
    },
    (mod: ScenarioModType) => {
      mod.rules.events[0].message = "x".repeat(501);
    },
    (mod: ScenarioModType) => {
      mod.rules.events[0].title = "Unsafe\u202e";
    },
  ]) {
    const save = roundTrip(original);
    mutate(save.game.customScenario.mod);
    save.game.customScenario.mod.runtimeDigest = modRuntimeDigest(
      save.game.customScenario.mod,
    );
    expect(parseSave(save)).toBeNull();
  }
});

test("launch rechecks the inherited fleet instead of silently dropping assets", () => {
  const scenario = modScenario(
    { ...fixture(), baseScenarioId: 108 },
    undefined,
    "Manager",
  );
  scenario.startingYear = 1980;
  scenario.mod!.parameters.startingYear = 1980;
  scenario.mod!.rules.startingYear = 1980;
  scenario.mod!.setupDigest = modSetupDigest(scenario);
  scenario.mod!.runtimeDigest = modRuntimeDigest(scenario.mod!);
  expect(() =>
    createGame({ scenarioId: 999, scenario, seed: 42, difficulty: "Manager" }),
  ).toThrow(/unavailable in 1980/);
});

test.each(SCENARIOS.filter((s) => !s.tutorialSteps))(
  "the bundled $name setup is a launchable valid neighbor",
  (base) => {
    expect(() =>
      modScenario({ ...fixture(), baseScenarioId: base.id }),
    ).not.toThrow();
  },
);

test("Chernobyl mod bases preserve their March recovery contract and deterministic saves", () => {
  const scenario = modScenario({
    ...fixture(),
    baseScenarioId: CHERNOBYL_SCENARIO.id,
  });
  expect(scenario).toMatchObject({
    startingMonth: 3,
    durationMonths: 60,
    reliabilityFailureDisabled: true,
    retainCustomersDuringShortages: true,
  });
  expect(scenario.mod!.parameters).toMatchObject({
    startingMonth: 3,
    durationMonths: 60,
  });
  expect(scenario.mod!.rules.durationMonths).toBe(62);
  expect(validScenarioMod(scenario.mod)).toBe(true);
  const game = createGame({ scenarioId: 999, scenario, seed: 42 });
  expect(game.date).toMatchObject({ monthNumber: 3, year: 1986 });
  expect(
    game.facilities
      .filter((facility) => facility.fuel === "Uranium")
      .map((facility) => facility.cashBackMultiplier),
  ).toEqual([0, 0, 0, 0]);
  expect(parseSave(roundTrip(game))).not.toBeNull();
  runMonths(game, 2);
  expect(parseSave(roundTrip(game))).not.toBeNull();
  expect(
    game.worldEvents.occurrences.some((event) =>
      event.key.includes(":disaster"),
    ),
  ).toBe(true);
  const longest = modScenario({
    ...fixture(),
    baseScenarioId: CHERNOBYL_SCENARIO.id,
    scenario: { durationMonths: 1200 },
  });
  expect(longest.mod!.rules.durationMonths).toBe(1202);
  expect(validScenarioMod(longest.mod, longest)).toBe(true);
});

function inheritedStorage(
  name: "Pumped Hydro" | "Battery" | "Iron-Air Battery",
  label: string,
  ageYears: number,
) {
  const scenario = modScenario(
    {
      ...fixture(),
      scenario: {
        startingYear: 2035,
        startingFleet: [{ id: "site", name, peakMWh: 100, ageYears }],
      },
    },
    undefined,
    "Manager",
  );
  // A resolved mod can supply a local label in place of the catalog name.
  scenario.facilities[0].label = label;
  scenario.mod!.setupDigest = modSetupDigest(scenario);
  scenario.mod!.runtimeDigest = modRuntimeDigest(scenario.mod!);
  expect(validScenarioMod(scenario.mod, scenario)).toBe(true);
  return createGame({
    scenarioId: 999,
    scenario,
    seed: 42,
    difficulty: "Manager",
  });
}

test.each([
  ["Pumped Hydro", "Battery", 75, 0.3, 1e7, undefined],
  ["Battery", "Pumped Hydro", 20, 0.65, 2.5e7, 0.015],
  ["Iron-Air Battery", "Battery", 20, 0.52, 1e6, undefined],
] as const)(
  "uses the inherited %s technology for renewal even when labeled %s",
  (name, label, ageYears, share, peakW, fade) => {
    const game = inheritedStorage(name, label, ageYears);
    const plant = game.facilities[0];
    expect(plant).toMatchObject({
      name: label,
      startingAssetId: "site",
      peakWh: 1e8,
    });
    expect(plant.peakW).toBe(peakW);
    expect(plant.annualEnergyDegradation).toBe(fade);
    const quotedCost = Math.round(share * replacementValue(plant, game));
    expect(quotedCost).toBeGreaterThan(0);
    expect(retrofitCost({ ...plant, name }, game)).toBe(quotedCost);
    expect(retrofitCost(plant, game)).toBe(quotedCost);
    expect(retrofitCost({ ...plant, peakW: 1e6 }, game)).toBe(quotedCost);
    const purchased = reducer(
      game,
      renewFacility({ facilityId: plant.id, quotedCost }),
    );
    expect(purchased.facilities[0].upgradeInProgress?.cost).toBe(quotedCost);
    const saved = roundTrip(purchased);
    expect(parseSave(saved)).not.toBeNull();
    saved.game.facilities[0].annualEnergyDegradation =
      name === "Battery" ? undefined : 0.015;
    expect(parseSave(saved)).toBeNull();
  },
);

test("honors a paid schema 52 label-based renewal only on restore with matching receipts", () => {
  const game = inheritedStorage("Pumped Hydro", "Battery", 75);
  const facilityId = game.facilities[0].id;
  // Actual debit on the predecessor for this seed, before label collisions were fixed.
  const paid = 18_298_800;
  expect(reducer(game, renewFacility({ facilityId, quotedCost: paid }))).toBe(
    game,
  );
  const quotedCost = retrofitCost(game.facilities[0], game)!;
  const purchase = reducer(game, renewFacility({ facilityId, quotedCost }));
  function checkpoint(cost = paid) {
    const saved = roundTrip(purchase);
    const plant = saved.game.facilities[0];
    const tick = currentTick(saved.game)!;
    const charge = saved.game.worldEvents.occurrences.find(
      (event: GameType["worldEvents"]["occurrences"][number]) =>
        event.attributes.upgrade === "renewal",
    );
    const difference = cost - quotedCost;
    plant.upgradeInProgress.cost = cost;
    charge.attributes.cost = cost;
    tick.expensesRenewal = cost;
    plant.lifetimeExpenses += difference;
    tick.cash -= difference;
    tick.netWorth -= difference;
    tick.expensesOM += difference;
    return saved;
  }
  const missing = checkpoint();
  missing.game.worldEvents.occurrences = [];
  expect(parseSave(missing)).toBeNull();
  const mismatch = checkpoint();
  mismatch.game.facilities[0].upgradeInProgress.cost = quotedCost;
  expect(parseSave(mismatch)).toBeNull();
  const renamed = checkpoint();
  const scenario = renamed.game.customScenario;
  scenario.facilities[0].label = "Other";
  scenario.mod.setupDigest = modSetupDigest(scenario);
  scenario.mod.runtimeDigest = modRuntimeDigest(scenario.mod);
  expect(validScenarioMod(scenario.mod, scenario)).toBe(true);
  expect(validRenewalPrices(renamed.game)).toBe(false);
  expect(parseSave(renamed)).toBeNull();
  expect(parseSave(checkpoint(paid + 1))).toBeNull();

  const prior = checkpoint();
  initEconomyFromCsv("");
  try {
    expect(parseSave(prior)).not.toBeNull();
  } finally {
    loadSimData(game.location);
  }
  expect(validRenewalPrices(prior.game)).toBe(true);
  const restored = parseSave(prior);
  expect(restored).not.toBeNull();
  const canceled = reducer(restored!.game, cancelRetrofit(facilityId));
  expect(currentTick(canceled)!.cash).toBeCloseTo(
    currentTick(restored!.game)!.cash + paid,
  );
  expect(parseSave(roundTrip(canceled))).not.toBeNull();
});
