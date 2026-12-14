import "../Store";
import { LOCATIONS } from "../Constants";
import { isCityTerrain } from "../helpers/CityTerrain";
import { createMultiplayerTerritory } from "../helpers/MultiplayerTerritory";
import { createWorld } from "../multiplayer/World";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { getSimLocation, loadSimData } from "../testing/SimData";
import { REGIONAL_MULTIPLAYER_VERSION } from "./MultiplayerRegions";
import * as PhysicalWater from "./PhysicalWater";
import { physicalSoloWaterRegions } from "./PhysicalSoloWaterAsset";
import {
  CURRENT_REGIONAL_MAP_VERSION,
  getRegionalGeography,
} from "./RegionalGeography";
import { nearestRegionalHex, regionalProjection } from "./RegionalProjection";

const echoSummit = { lat: 38.8129628, long: -120.0301833 };
const historicBridgetown = { lat: 13.097, long: -59.614 };
const hub = { q: 0, r: 0 };

test("the current solo map puts Echo Summit on land and Lake Tahoe to its north", () => {
  const location = LOCATIONS.CAMountains;
  expect(physicalSoloWaterRegions().CAMountains?.slice(0, 2)).toEqual([
    echoSummit.lat,
    echoSummit.long,
  ]);
  const lake = nearestRegionalHex(
    regionalProjection(echoSummit).project(location),
  );
  const geography = getRegionalGeography(
    location,
    2025,
    999,
    undefined,
    CURRENT_REGIONAL_MAP_VERSION,
  );
  expect(
    isCityTerrain({
      terrain: geography.terrainAt(hub),
      urbanRiver: geography.urbanRiverAt(hub) || undefined,
    }),
  ).toBe(true);
  expect(geography.terrainAt(lake)).toBe("lake");
});

test("a mod outside the Echo Summit survey keeps its own origin and terrain", () => {
  const location = { ...LOCATIONS.CAMountains, lat: 38.86, long: -120.03 };
  const map = getRegionalGeography(
    location,
    2025,
    999,
    undefined,
    CURRENT_REGIONAL_MAP_VERSION,
  );
  expect(map.center).toMatchObject({ lat: location.lat, long: location.long });
  expect(map.terrainAt(hub)).toBe("city");
  expect(map.waterMaskAt).toBeUndefined();
});

test("the current solo atlas centers on Bridgetown's surveyed historic district", () => {
  const location = getSimLocation("Bridgetown")!;
  expect(physicalSoloWaterRegions().Bridgetown?.slice(0, 2)).toEqual([
    historicBridgetown.lat,
    historicBridgetown.long,
  ]);
  const geography = getRegionalGeography(location, 2025, 999, undefined, 5);
  expect(geography.terrainAt(hub)).toBe("city");
  expect(geography.terrainAt({ q: -1, r: 0 })).toBe("ocean");
  expect(geography.terrainAt({ q: 1, r: 0 })).not.toBe("ocean");
});

test("co-op centers the opening on the surveyed cities", () => {
  loadSimData("SF");
  const game = createWorld(COOP_TEST_SPEC, coopSeats(2), "board", "epoch")
    .grids[0];
  const sierra = LOCATIONS.CAMountains;
  const sacramento = getSimLocation("Sacramento")!;
  const opening = {
    locations: [sierra, sacramento],
    plots: [[], []],
    backupW: [0, 0],
  };
  const layout = jest.spyOn(PhysicalWater, "physicalWater");
  try {
    createMultiplayerTerritory(
      { ...game, location: sierra, facilities: [] },
      0,
      2,
      REGIONAL_MULTIPLAYER_VERSION,
      opening,
    );
    const current = layout.mock.calls[0][0].coordinates(hub);
    expect(current.lat).toBeCloseTo((echoSummit.lat + sacramento.lat) / 2, 8);
    expect(current.long).toBeCloseTo(
      (echoSummit.long + sacramento.long) / 2,
      8,
    );
  } finally {
    layout.mockRestore();
  }
});
