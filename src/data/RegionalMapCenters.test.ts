import "../Store";
import { LOCATIONS } from "../Constants";
import { isCityTerrain } from "../helpers/CityTerrain";
import { createMultiplayerTerritory } from "../helpers/MultiplayerTerritory";
import { createWorld } from "../multiplayer/World";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { getSimLocation, loadSimData } from "../testing/SimData";
import {
  PUBLISHED_SHARED_MULTIPLAYER_VERSION,
  REGIONAL_MULTIPLAYER_VERSION,
} from "./MultiplayerRegions";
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
  expect(physicalSoloWaterRegions(5).CAMountains?.slice(0, 2)).toEqual([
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

  expect(physicalSoloWaterRegions(4).CAMountains?.slice(0, 2)).toEqual([
    location.lat,
    location.long,
  ]);
  expect(
    getRegionalGeography(location, 2025, 999, undefined, 4).terrainAt(hub),
  ).toBe("lake");
});

test("the current solo atlas centers on Bridgetown's surveyed historic district", () => {
  const location = getSimLocation("Bridgetown")!;
  expect(physicalSoloWaterRegions(5).Bridgetown?.slice(0, 2)).toEqual([
    historicBridgetown.lat,
    historicBridgetown.long,
  ]);
  expect(physicalSoloWaterRegions(4).Bridgetown?.slice(0, 2)).toEqual([
    location.lat,
    location.long,
  ]);
  const geography = getRegionalGeography(location, 2025, 999, undefined, 5);
  expect(geography.terrainAt(hub)).toBe("city");
  expect(geography.terrainAt({ q: -1, r: 0 })).toBe("ocean");
  expect(geography.terrainAt({ q: 1, r: 0 })).not.toBe("ocean");
});

test("current co-op uses the corrected center and released co-op keeps its original center", () => {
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
    const openingCenter = (version: 5 | 6) => {
      layout.mockClear();
      createMultiplayerTerritory(
        { ...game, location: sierra, facilities: [] },
        0,
        2,
        version,
        opening,
      );
      return layout.mock.calls[0][0].coordinates(hub);
    };
    const current = openingCenter(REGIONAL_MULTIPLAYER_VERSION);
    expect(current.lat).toBeCloseTo((echoSummit.lat + sacramento.lat) / 2, 8);
    expect(current.long).toBeCloseTo(
      (echoSummit.long + sacramento.long) / 2,
      8,
    );

    const published = openingCenter(PUBLISHED_SHARED_MULTIPLAYER_VERSION);
    expect(published.lat).toBeCloseTo((sierra.lat + sacramento.lat) / 2, 8);
    expect(published.long).toBeCloseTo((sierra.long + sacramento.long) / 2, 8);
  } finally {
    layout.mockRestore();
  }
});
