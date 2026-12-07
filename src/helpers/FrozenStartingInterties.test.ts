import cloneDeep from "lodash.clonedeep";
import type { ScenarioType } from "../Types";
import { modScenario } from "../mods/ModScenario";
import type { ModPackage } from "../mods/ModSchema";
import { modPackage } from "../testing/ModFixtures";
import { createGame } from "../testing/Simulator";
import {
  accessContextForGame,
  effectiveCorridor,
  effectiveMarket,
} from "../data/IntertieAccess";
import {
  modRuntimeDigest,
  modSetupDigest,
  validScenarioMod,
} from "./ScenarioMod";
import {
  frozenWildfireStartingIntertieAccess,
  validFrozenStartingIntertieAccess,
} from "./FrozenStartingInterties";
import { validOfficialArcIds } from "./CustomSetup";
import { parseSave, serializeSave } from "../SaveGame";
import { tickState } from "../reducers/Game";

const pack = (): ModPackage =>
  modPackage({
    id: "frozen-intertie",
    title: "Frozen intertie",
    creator: "Test",
    description: "Prepare a replacement supply.",
    seed: 7,
    baseScenarioId: 111,
    officialArcs: [],
    objectives: [],
  });
test("fresh base-111 community setup freezes the 60 MW local connection and its purchased access", () => {
  const scenario = modScenario(pack(), undefined, "Employee", 1e8);
  expect(validScenarioMod(scenario.mod, scenario)).toBe(true);
  expect(scenario.startingInterties).toEqual(["california-north"]);
  const game = createGame({
    scenarioId: 999,
    scenario,
    difficulty: "Employee",
    seed: 7,
  });
  expect(game.transmission!.lines).toEqual([
    expect.objectContaining({
      corridorId: "california-north",
      capacityW: 60e6,
      yearsToBuildLeft: 0,
      loanAmountLeft: 0,
      financed: false,
    }),
  ]);
  const context = accessContextForGame(game);
  expect(effectiveCorridor("california-north", context)!.capacityW).toBe(60e6);
  expect(effectiveCorridor("california-south", context)!.capacityW).toBe(
    22.5e6,
  );
  expect(effectiveMarket("california-north", context)!.availableSupplyW).toBe(
    45e6,
  );
  expect(scenario.startingIntertieAccess).toEqual(
    frozenWildfireStartingIntertieAccess(),
  );
});

test("forged frozen allocation, source, location and starting assets fail even with recomputed digests", () => {
  const original = modScenario(pack(), undefined, "Employee", 1e8);
  const edits: ((scenario: ScenarioType) => void)[] = [
    (scenario) => {
      delete scenario.startingInterties;
      delete scenario.startingIntertieAccess;
    },
    (scenario) => {
      delete scenario.startingIntertieAccess;
    },
    (scenario) => {
      scenario.startingIntertieAccess!.allocations[0].capacityW = 500e6;
    },
    (scenario) => {
      scenario.startingIntertieAccess!.allocations[0].availableSupplyW = 500e6;
    },
    (scenario) => {
      scenario.mod!.parameters.baseScenarioId = 999;
    },
    (scenario) => {
      scenario.locationId = "SF";
    },
    (scenario) => {
      scenario.startingInterties!.push("california-south");
    },
    (scenario) => {
      scenario.startingInterties = undefined;
    },
  ];
  for (const edit of edits) {
    const scenario = cloneDeep(original);
    edit(scenario);
    scenario.mod!.setupDigest = modSetupDigest(scenario);
    scenario.mod!.runtimeDigest = modRuntimeDigest(scenario.mod!);
    expect(validScenarioMod(scenario.mod, scenario)).toBe(false);
  }
  expect(validScenarioMod(original.mod, original)).toBe(true);
  const reordered = frozenWildfireStartingIntertieAccess();
  reordered.allocations.reverse();
  expect(validFrozenStartingIntertieAccess(reordered)).toBe(true);
});

test("current111 is an official arc a community package can select", () => {
  expect(validOfficialArcIds([111])).toBe(true);
});

test("a schema-35 Wildfire mod keeps its original frozen scenario and inherited intertie", () => {
  const scenario = modScenario(pack(), undefined, "Employee", 1e8);
  const game = createGame({
    scenarioId: 999,
    scenario,
    difficulty: "Employee",
    seed: 7,
  });
  const historical = cloneDeep(scenario);
  const [north, south] = historical.startingIntertieAccess!.allocations;
  north.availableSupplyW = 40e6;
  north.importAccessWByTier = [40e6, 45e6, 50e6, 55e6];
  south.availableSupplyW = 15e6;
  south.importAccessWByTier = [15e6, 17e6, 19e6, 21e6];
  historical.mod!.setupDigest = modSetupDigest(historical);
  historical.mod!.runtimeDigest = modRuntimeDigest(historical.mod!);
  const line = {
    ...game.transmission!.lines[0],
    capacityW: 40e6,
    buildCost: 14.4e6,
    annualOperatingCost: 288000,
  };
  const save = {
    ...serializeSave(game),
    schemaVersion: 35,
    game: {
      ...game,
      customScenario: historical,
      transmission: { ...game.transmission!, lines: [line] },
    },
  };
  const loaded = parseSave(save)!;
  expect(loaded?.game.customScenario).toEqual(historical);
  expect(loaded.game.transmission?.lines[0]).toMatchObject(line);
  tickState(loaded.game);
  expect(parseSave(serializeSave(loaded.game))?.game.customScenario).toEqual(
    historical,
  );

  const forged = cloneDeep(historical.startingIntertieAccess!);
  forged.allocations[0].importAccessWByTier = [40e6, 45e6, 50e6, 500e6];
  expect(validFrozenStartingIntertieAccess(forged)).toBe(false);
});

test("removing both researched starting facts cannot enable generic regional access after rehash", () => {
  const original = modScenario(pack(), undefined, "Employee", 1e8);
  const game = createGame({
    scenarioId: 999,
    scenario: original,
    difficulty: "Employee",
    seed: 7,
  });
  const edited = cloneDeep(original);
  delete edited.startingIntertieAccess;
  delete edited.startingInterties;
  edited.mod!.setupDigest = modSetupDigest(edited);
  edited.mod!.runtimeDigest = modRuntimeDigest(edited.mod!);
  const unsafeContext = accessContextForGame({
    ...game,
    customScenario: edited,
  });
  expect(effectiveCorridor("california-north", unsafeContext)!.capacityW).toBe(
    750e6,
  );
  expect(validScenarioMod(edited.mod, edited)).toBe(false);
  expect(validScenarioMod(original.mod, original)).toBe(true);
  expect(
    effectiveCorridor("california-north", accessContextForGame(game))!
      .capacityW,
  ).toBe(60e6);
});
