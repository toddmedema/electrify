import { buildFacilityWithDuration } from "../testing/BuildFacilityWithDuration";
import { regionalMapViews } from "../helpers/RegionalMap";
import cloneDeep from "lodash.clonedeep";
import { LOCATIONS } from "../Constants";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { GENERATORS } from "../data/Facilities";
import { getHydroAvailability } from "../data/HydroSites";
import { createGame } from "../testing/Simulator";
import { parseSave, serializeSave } from "../SaveGame";
import { GameType, ScenarioFacilityType } from "../Types";
import gameReducer, { buildFacility, sellFacility, tickState } from "./Game";
const options = { scenarioId: 103, seed: 123 };
function dispatch(state: GameType, action: Parameters<typeof gameReducer>[1]) {
  return cloneDeep(gameReducer(state, action));
}
function quote(state: GameType) {
  return GENERATORS(state, 1000000, [], []).find((g) => g.name === "Hydro")!;
}
it("round trips historical and reserved claims through real save validation after sale", () => {
  let state = createGame(options);
  state = buildFacilityWithDuration(state, quote(state), 0);
  const id = state.facilities[0].hydroSiteId!;
  state = dispatch(state, sellFacility(state.facilities[0].id));
  state = dispatch(
    state,
    buildFacility({ facility: quote(state), financed: false }),
  );
  const saved = JSON.parse(JSON.stringify(serializeSave(state)));
  const parsed = parseSave(saved)!;
  expect(parsed).not.toBeNull();
  expect(parsed.game.commissionedHydroSiteIds).toEqual([id]);
  expect(parsed.game.facilities).toEqual(state.facilities);
  const malformed = [
    undefined,
    [id, id],
    ["invented"],
    [state.facilities[0].hydroSiteId],
  ];
  for (const claims of malformed) {
    const bad = cloneDeep(saved);
    bad.game.commissionedHydroSiteIds = claims;
    expect(parseSave(bad)).toBeNull();
  }
  const bad = cloneDeep(saved);
  bad.game.hydroInventoryKey = "scenario:114";
  expect(parseSave(bad)).toBeNull();
  const spoof = cloneDeep(saved);
  spoof.game.location.lat += 1;
  expect(parseSave(spoof)).toBeNull();
});
it("restores a sold dam's chosen river tile when its save is reopened", () => {
  const state = createGame({ scenarioId: 114, seed: 123 });
  const dam = state.facilities.find(({ hydroSiteId }) => hydroSiteId)!;
  const views = regionalMapViews(state);
  const original = views.find(
    ({ operatingFacility }) => operatingFacility?.id === dam.id,
  )!;
  const chosen = views.find(
    ({ tile, reserved }) => tile.terrain === "river" && !reserved,
  )!.tile;
  expect(chosen.id).not.toBe(original.tile.id);
  const placed = {
    ...state,
    facilities: state.facilities.map((facility) =>
      facility === dam ? { ...dam, tileId: chosen.id } : facility,
    ),
  };
  const current = regionalMapViews(placed).find(
    ({ tile }) => tile.id === chosen.id,
  )!;
  expect(current.operatingFacility?.id).toBe(dam.id);
  const retired = dispatch(placed, sellFacility(dam.id));
  const saved = JSON.parse(JSON.stringify(serializeSave(retired)));
  const reopened = parseSave(saved);
  expect(reopened).not.toBeNull();
  const preserved = regionalMapViews(reopened!.game).find(
    ({ tile }) => tile.id === chosen.id,
  )!;
  expect(preserved.tile.terrain).toBe("river");
  expect(preserved.offMapRiverEdge).toBe(current.offMapRiverEdge);
  expect(preserved.reservoirSite).toBe(true);
  expect(preserved.facility).toBeUndefined();
  expect(reopened!.game.retiredRegionalDams).toEqual([
    { siteId: dam.hydroSiteId, tileId: chosen.id },
  ]);
  const roundTrip = parseSave(
    JSON.parse(JSON.stringify(serializeSave(reopened!.game))),
  );
  expect(roundTrip?.game).toEqual(reopened!.game);
  for (let tick = 0; tick < 3; tick++) {
    tickState(reopened!.game);
    tickState(roundTrip!.game);
  }
  expect(roundTrip!.game).toEqual(reopened!.game);
  expect(reopened!.game.retiredRegionalDams).toEqual(
    retired.retiredRegionalDams,
  );

  const edited = cloneDeep(saved);
  edited.game.retiredRegionalDams[0].tileId = "frontier:0:0";
  expect(parseSave(edited)).toBeNull();

  const old = JSON.parse(JSON.stringify(serializeSave(placed)));
  old.schemaVersion = 36;
  expect(parseSave(old)?.game.facilities).toEqual(old.game.facilities);
  const active = JSON.parse(JSON.stringify(serializeSave(placed)));
  active.game.retiredRegionalDams = saved.game.retiredRegionalDams;
  expect(parseSave(active)).toBeNull();
});

it("rejects invalid starting Hydro through initialization without silently dropping plants", () => {
  for (const facilities of [
    [{ name: "Coal", fuel: "Hydro" as const, peakW: 1000000 }],
    [{ name: "Hydro", peakW: 1e12 }],
    [{ name: "Hydro", peakW: 1000000, peakWh: 1000000 }],
    // Deliberately both a generator and storage, which the type system otherwise forbids
    [
      {
        fuel: "Hydro" as const,
        peakW: 1000000,
        peakWh: 1000000,
      } as unknown as ScenarioFacilityType,
    ],
  ]) {
    expect(() =>
      createGame({
        scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
        scenario: {
          ...DEFAULT_CUSTOM_SCENARIO,
          location: LOCATIONS.PIT,
          facilities,
        },
      }),
    ).toThrow("Hydro");
  }
  expect(() =>
    createGame({
      scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
      scenario: {
        ...DEFAULT_CUSTOM_SCENARIO,
        location: LOCATIONS.PIT,
        startingYear: 1880,
        facilities: [{ name: "Hydro", peakW: 1000000 }],
      },
    }),
  ).toThrow("unavailable");
});
it("keeps authored order and exact integer watts while reserving explicit starts first", () => {
  const s = createGame(options);
  const site = getHydroAvailability(s, 1000000).largest!;
  const game = createGame({
    scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
    scenario: {
      ...DEFAULT_CUSTOM_SCENARIO,
      location: { ...LOCATIONS.PIT, resources: { hydro: false } },
      facilities: [
        { name: "Hydro", peakW: 1000001, label: "First dam" },
        { name: "Coal", peakW: 10000000 },
        {
          name: "Hydro",
          peakW: site.maxPeakW,
          hydroSiteId: site.id,
          label: "Big dam",
        },
      ],
    },
  });
  expect(game.facilities.map((f) => f.name)).toEqual([
    "First dam",
    "Coal",
    "Big dam",
  ]);
  expect(game.facilities.map((f) => f.id)).toEqual([1, 2, 3]);
  expect(game.facilities[0].peakW).toBe(1000001);
  expect(game.facilities[2].hydroSiteId).toBe(site.id);
  expect(game.commissionedHydroSiteIds).toHaveLength(2);
});
