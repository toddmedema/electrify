import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import {
  tileFitsFacility,
  tileSupportsFacilityTechnology,
  territoryTilePowerLimit,
} from "./TerritoryTiles";

/** The co-op board's tile rules; the solo regional board places projects through RegionalMap. */
const tile = (
  terrain: TerritoryTileDefinition["terrain"],
  siteKind: "general" | "hydro" | "geothermal" | "wind",
  maxPeakW: number,
): TerritoryTileDefinition => ({
  id: "frontier:2:0",
  territoryId: "frontier:2:0",
  q: 2,
  r: 0,
  terrain,
  siteKind,
  maxPeakW,
});

it("preserves special resource requirements, resource caps and water restrictions", () => {
  const ordinary = tile("plains", "general", 40e6);
  const hydro = tile("river", "hydro", 30e6);
  const geothermal = tile("hills", "geothermal", 20e6);
  const lake = tile("lake", "general", 40e6);
  for (const fuel of ["Hydro", "Geothermal", "Offshore Wind"] as const)
    expect(tileSupportsFacilityTechnology(ordinary, { fuel })).toBe(false);
  for (const site of [hydro, geothermal]) {
    const fuel = site.siteKind === "hydro" ? "Hydro" : "Geothermal";
    expect(tileFitsFacility(site, { fuel, peakW: site.maxPeakW! })).toBe(true);
    expect(tileFitsFacility(site, { fuel, peakW: site.maxPeakW! + 1 })).toBe(
      false,
    );
    expect(tileSupportsFacilityTechnology(site, { fuel: "Wind" })).toBe(false);
    expect(territoryTilePowerLimit(site)).toBe(site.maxPeakW);
  }
  for (const fuel of ["Wind", "Sun", "Natural Gas", "Offshore Wind"] as const)
    expect(tileSupportsFacilityTechnology(lake, { fuel })).toBe(false);
  const ocean = tile("ocean", "wind", 40e6);
  expect(tileFitsFacility(ocean, { fuel: "Offshore Wind", peakW: 20e6 })).toBe(
    true,
  );
  expect(tileSupportsFacilityTechnology(ocean, { fuel: "Wind" })).toBe(false);
  expect(tileSupportsFacilityTechnology(ocean, { fuel: "Sun" })).toBe(false);
  expect(territoryTilePowerLimit(ocean)).toBe(ocean.maxPeakW);
});

it("caps general projects by terrain while named sites keep their physical power limit", () => {
  const hills = tile("hills", "general", 40e6);
  const wind = { fuel: "Wind" as const, peakW: 450e6 };
  expect(tileFitsFacility(hills, wind)).toBe(true);
  expect(tileFitsFacility(hills, { ...wind, peakW: 450e6 + 1 })).toBe(false);
  const named = tile("river", "hydro", 30e6);
  expect(tileFitsFacility(named, wind)).toBe(false);
  expect(tileSupportsFacilityTechnology(named, wind)).toBe(false);
  expect(
    tileFitsFacility(named, { fuel: "Hydro", peakW: named.maxPeakW! }),
  ).toBe(true);
  expect(
    tileFitsFacility(named, { fuel: "Hydro", peakW: named.maxPeakW! + 1 }),
  ).toBe(false);
});
