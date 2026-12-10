import "../Store";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { createGame } from "../testing/Simulator";
import { getSimLocation } from "../testing/SimData";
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
  expect(spec.regionalLocations?.map(({ id }) => id)).toEqual([
    "Helsinki",
    "Tallinn",
  ]);
});

test("new custom launches use regional openings for eligible cities and fleets", () => {
  expect(newMatchSpec(COOP_TEST_SPEC).territorialVersion).toBe(4);
  const customScenario = COOP_TEST_SPEC.customScenario!;
  expect(
    newMatchSpec({
      ...COOP_TEST_SPEC,
      customScenario: { ...customScenario, locationId: "PIT" },
    }).territorialVersion,
  ).toBe(3);
  expect(
    newMatchSpec({
      ...COOP_TEST_SPEC,
      customScenario: {
        ...customScenario,
        facilities: [{ name: "Pumped Hydro", peakWh: 1e9 }],
      },
    }).territorialVersion,
  ).toBe(3);
});

test("authored and modded launches keep their own maps", () => {
  const modded = newMatchSpec({
    ...COOP_TEST_SPEC,
    customScenario: {
      ...COOP_TEST_SPEC.customScenario!,
      mod: {} as ScenarioMod,
    },
  });
  expect(modded.territorialVersion).toBeUndefined();

  // Restarting a resumed authored campaign launches its saved spec again.
  createGame({ scenarioId: 104 });
  const authored = newMatchSpec({ scenarioId: 104, difficulty: "Employee" });
  expect(authored.territorialVersion).toBeUndefined();
  expect(() =>
    createWorld(authored, coopSeats(2), "authored-restart", "opening"),
  ).not.toThrow();
});
