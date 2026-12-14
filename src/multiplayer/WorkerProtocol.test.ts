import "../Store";
import { REGIONAL_MULTIPLAYER_VERSION } from "../data/MultiplayerRegions";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { createGame } from "../testing/Simulator";
import { getSimLocation, simCities } from "../testing/SimData";
import { createWorld } from "./World";
import { newMatchSpec } from "./WorkerProtocol";

type ScenarioMod = NonNullable<
  NonNullable<typeof COOP_TEST_SPEC.customScenario>["mod"]
>;

test("starts a two-company region anywhere nearby playable cities can connect", () => {
  const location = getSimLocation("Helsinki")!;
  const nearby = getSimLocation("Tallinn")!;
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        location,
        locationId: location.id,
      },
    },
    2,
    [location, nearby],
  );
  // New regional launches use the physical shared board, not the published v4 board.
  expect(spec.territorialVersion).toBe(5);
  expect(spec.regionalLocations?.map(({ id }) => id)).toEqual([
    "Helsinki",
    "Tallinn",
  ]);
  expect(newMatchSpec(spec, 2, [])).toBe(spec);
});

test.each([
  "PIT",
  "Berlin",
  "Tokyo",
  "Nairobi",
  "Sydney",
  "SaoPaulo",
  "Jakarta",
  "Palermo",
  "Hobart",
])("%s can form a region from the shipped catalogue", (id) => {
  const location = getSimLocation(id)!;
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        location,
        locationId: id,
      },
    },
    2,
    simCities(),
  );
  expect(spec.territorialVersion).toBe(REGIONAL_MULTIPLAYER_VERSION);
  expect(spec.regionalLocations).toHaveLength(2);
  expect(spec.regionalLocations?.[0].id).toBe(id);
});

test("requires the available connected cities to cover the whole roster", () => {
  const location = getSimLocation("Helsinki")!;
  const spec = {
    ...COOP_TEST_SPEC,
    customScenario: {
      ...COOP_TEST_SPEC.customScenario!,
      location,
      locationId: location.id,
    },
  };
  const catalogue = [
    location,
    getSimLocation("Tallinn")!,
    getSimLocation("Reykjavik")!,
  ];
  expect(() => newMatchSpec(spec, 3, catalogue)).toThrow(/3 players/);
  const iceland = getSimLocation("Reykjavik")!;
  expect(() =>
    newMatchSpec(
      {
        ...spec,
        customScenario: {
          ...spec.customScenario,
          location: iceland,
          locationId: iceland.id,
        },
      },
      2,
      simCities(),
    ),
  ).toThrow(/2 players/);
});

test("a legacy custom match can restart without nearby cities", () => {
  const location = getSimLocation("Reykjavik")!;
  const spec = {
    ...COOP_TEST_SPEC,
    territorialVersion: 3 as const,
    customScenario: {
      ...COOP_TEST_SPEC.customScenario!,
      location,
      locationId: location.id,
    },
  };

  expect(newMatchSpec(spec, 2, [location])).toEqual(spec);
});

test("authored and modded launches keep their own maps", () => {
  const modded = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        mod: {} as ScenarioMod,
      },
    },
    2,
  );
  expect(modded.territorialVersion).toBeUndefined();

  // Restarting a resumed authored campaign launches its saved spec again.
  createGame({ scenarioId: 104 });
  const authored = newMatchSpec({ scenarioId: 104, difficulty: "Employee" }, 2);
  expect(authored.territorialVersion).toBeUndefined();
  expect(() =>
    createWorld(authored, coopSeats(2), "authored-restart", "opening"),
  ).not.toThrow();
});
