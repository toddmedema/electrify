import type { GameType } from "../Types";
import { validUtilityExpansion } from "../helpers/ExpansionValidation";
import cloneDeep from "lodash.clonedeep";
import { BURLINGTON } from "../data/UtilityExpansion";
import { currentTick } from "../helpers/GameSelectors";
import { acquisitionQuote } from "../helpers/Expansion";
import { hasUtilityMarket } from "../helpers/UtilityMarket";
import { borderingGame } from "../testing/AcquisitionFixtures";
import {
  modRuntimeDigest,
  modSetupDigest,
  validScenarioMod,
} from "../helpers/ScenarioMod";
import { serializeSave, parseSave } from "../SaveGame";
import reducer, { generateForecastTimeline, tickState } from "../reducers/Game";
import { acquireUtility } from "../reducers/GameActions";
import { createGame } from "../testing/Simulator";
import { copyOfficialGame } from "../testing/OfficialScenarioExecutionFixtures";
import { loadSimData } from "../testing/SimData";
import { modScenario, modValidationDiagnostics } from "./ModScenario";
import type { ModPackage } from "./ModSchema";

const pack = (): ModPackage => ({
  schemaVersion: 1,
  gameApi: 1,
  id: "community-valley",
  title: "Community Valley",
  creator: "Planner",
  version: "1",
  description: "Keep the regional utility supplied.",
  baseScenarioId: 116,
  seed: 12345,
  scenario: { cash: 1e9, dollarsPerkWh: 0.105 },
  facilities: { Solar: { buildCost: 0.5 } },
  programs: { efficiency: 0.5 },
  events: [
    {
      id: "local-notice",
      title: "Local plan",
      message: "Prepare the expanded utility.",
      startMonth: 2,
    },
  ],
});

beforeEach(() => loadSimData(BURLINGTON));

function scenarioWithInterties(intertiesEnabled: boolean | undefined) {
  const scenario = modScenario(pack());
  if (intertiesEnabled === undefined) delete scenario.intertiesEnabled;
  else scenario.intertiesEnabled = intertiesEnabled;
  scenario.mod!.setupDigest = modSetupDigest(scenario);
  scenario.mod!.runtimeDigest = modRuntimeDigest(scenario.mod!);
  return scenario;
}

it("rejects disabled expansion interties even after setup and runtime digests are recomputed", () => {
  const scenario = scenarioWithInterties(false);
  expect(validScenarioMod(scenario.mod)).toBe(true);
  expect(validScenarioMod(scenario.mod, scenario)).toBe(false);
});

it("rejects disabled expansion interties with the normal launch validation error", () => {
  const scenario = scenarioWithInterties(false);
  expect(() =>
    createGame({
      scenarioId: 999,
      scenario,
      seed: 12345,
      difficulty: "Employee",
    }),
  ).toThrow(/This mod's runtime snapshot is invalid/);
});

it.each([undefined, true])(
  "preserves inherited expansion connections and saved terms with intertiesEnabled %s",
  (intertiesEnabled) => {
    const scenario = scenarioWithInterties(intertiesEnabled);
    expect(validScenarioMod(scenario.mod, scenario)).toBe(true);
    const game = createGame({
      scenarioId: 999,
      scenario,
      seed: 12345,
      difficulty: "Employee",
    });

    expect(currentTick(game)!.entitlementImportCapacityW).toBeGreaterThan(0);
    const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(game))));
    expect(restored).not.toBeNull();
    expect(restored!.game.transmission).toEqual(game.transmission);
  },
);

it("mod base 116 preserves source rights, company customers, obligations and exact save/forecast behavior", () => {
  const scenario = modScenario(pack());
  let game = createGame({
    scenarioId: 999,
    scenario,
    seed: 12345,
    difficulty: "Employee",
  });
  expect(hasUtilityMarket(game)).toBe(true);
  expect(game.utilityExpansion!.networkAssets).toEqual([]);
  expect(game.objectiveProgress!.retentionBaseline).toBe(90000);
  expect(game.objectiveProgress!.entries.map(({ id }) => id)).toEqual([
    "acquire-neighbor",
  ]);
  expect(currentTick(game)!.entitlementImportCapacityW).toBeGreaterThan(0);
  // The mod inherits the base board's rule: a purchase needs land on the seller's border.
  expect(acquisitionQuote(game, "ridge-electric")).toBeUndefined();
  game = borderingGame(["ridge-electric"], { scenarioId: 999, scenario });
  const quote = acquisitionQuote(game, "ridge-electric")!;
  expect(quote).toBeDefined();
  game = copyOfficialGame(
    reducer(
      game,
      acquireUtility({
        targetId: quote.targetId,
        financed: true,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  expect(
    game.utilityExpansion!.acquisitions.map((receipt) => receipt.targetId),
  ).toEqual(["ridge-electric"]);
  const before = JSON.parse(JSON.stringify(serializeSave(game)));
  const now = currentTick(game)!;
  const forecast = generateForecastTimeline(game, now.cash, now.customers, 8);
  expect(
    forecast.every(
      (tick) => !Object.prototype.hasOwnProperty.call(tick, "areaTicks"),
    ),
  ).toBe(true);
  expect(
    forecast.every((tick) => tick.entitlementImportCapacityW! > 209e6),
  ).toBe(true);
  expect(JSON.stringify(serializeSave(game).game)).toBe(
    JSON.stringify(before.game),
  );
  expect(serializeSave(game).commitmentForecast).toEqual(
    before.commitmentForecast,
  );
  const saved = parseSave(before);
  expect(saved).not.toBeNull();
  const resumed = saved!.game;
  for (let tick = 0; tick < 8; tick++) {
    tickState(game);
    tickState(resumed);
  }
  expect(JSON.stringify(serializeSave(resumed).game)).toBe(
    JSON.stringify(serializeSave(game).game),
  );
});

it.each([
  ["startingYear", { startingYear: 2006 }],
  ["durationMonths", { durationMonths: 120 }],
  ["startingCustomers", { startingCustomers: 100000 }],
  ["startingDemandScale", { startingDemandScale: 2 }],
  ["location", { location: { ...BURLINGTON, lat: 43.6489, long: -72.3193 } }],
  [
    "startingFleet",
    { startingFleet: [{ name: "Natural Gas CC", peakMW: 100 }] },
  ],
])(
  "rejects incompatible expansion opening override %s with its exact field",
  (field, change) => {
    expect(modValidationDiagnostics({ ...pack(), scenario: change })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: `scenario.${field}`,
          code: "expansion-opening",
          severity: "error",
        }),
      ]),
    );
  },
);

it.each([116, 999])(
  "pins immutable expansion headers for native/mod scenario %s without pinning mutable cohorts",
  (scenarioId) => {
    const scenario = scenarioId === 999 ? modScenario(pack()) : undefined;
    const game = createGame({
      scenarioId,
      ...(scenario ? { scenario } : {}),
      seed: 12345,
      difficulty: "Employee",
    });
    const original = JSON.parse(JSON.stringify(serializeSave(game)));
    expect(validUtilityExpansion(original.game)).toBe(true);
    expect(parseSave(original)).not.toBeNull();
    const mutations: ((game: GameType) => void)[] = [
      (game) => {
        game.startingYear = 2006;
      },
      (game) => {
        game.startingDemandScale *= 2;
      },
      (game) => {
        game.demandShapeExponent = 1;
      },
      (game) => {
        game.location = { ...game.location, lat: game.location.lat + 0.1 };
      },
    ];
    for (const mutate of mutations) {
      const forged = cloneDeep(original);
      mutate(forged.game);
      expect(validUtilityExpansion(forged.game)).toBe(false);
      expect(parseSave(forged)).toBeNull();
    }
  },
);

it("recognizes a published market snapshot from before Agreements without allowing changes to prices", () => {
  const scenario = cloneDeep(modScenario(pack()));
  delete scenario.startingAgreements;
  for (const notice of scenario.utilityMarket!.notices!)
    notice.text = notice.text.replace("nuclear agreement", "nuclear trade");
  const valid = () => {
    scenario.mod!.setupDigest = modSetupDigest(scenario);
    scenario.mod!.runtimeDigest = modRuntimeDigest(scenario.mod!);
    return validScenarioMod(scenario.mod, scenario);
  };
  expect(valid()).toBe(true);
  const game = createGame({
    scenarioId: 999,
    scenario: cloneDeep(scenario),
    seed: 12345,
    difficulty: "Employee",
  });
  expect(game.transmission?.lines).toEqual([]);
  const capacity = currentTick(game)!.entitlementImportCapacityW!;
  expect(capacity).toBeGreaterThan(0);
  const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(game))));
  expect(restored).not.toBeNull();
  expect(currentTick(restored!.game)!.entitlementImportCapacityW).toBe(
    capacity,
  );
  currentTick(game)!.entitlementImportCapacityW = capacity + 1e9;
  expect(parseSave(serializeSave(game))).toBeNull();
  scenario.utilityMarket!.home.entitlements[0].pricePerMWh++;
  expect(valid()).toBe(false);
});
