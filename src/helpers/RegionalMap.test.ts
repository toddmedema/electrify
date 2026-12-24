import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  connectedCityTiles,
  getRegionalGeography,
  hexRadius,
  regionalHexes,
  REGIONAL_MAP_RADIUS,
} from "../data/RegionalGeography";
import { catalogueWater } from "../data/PhysicalSoloWater";
import { regionalMapCenter } from "../data/RegionalProjection";
import { LEGACY_SCENARIOS } from "../data/LegacyCampaign";
import { LEGACY_HYDRO_SITES } from "../data/LegacyCampaign";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { updateWorldEvents } from "../engine/Stories";
import { createNextState } from "@reduxjs/toolkit";
import { projectSiteQuote, projectMapSites } from "./ProjectBuild";
import { parseSave, serializeSave } from "../SaveGame";
import { closingCompany } from "../testing/LegacyCampaignProtocolFixtures";
import { SCENARIOS } from "../data/Scenarios";
import { CHERNOBYL_SCENARIO_ID } from "../data/ChernobylScenario";
import { parseDataCenterCustomerSources } from "../data/DataCenterCustomers";
import { createGame } from "../testing/Simulator";
import { supportsCoopScenario } from "../multiplayer/ScenarioAvailability";
import { createWorld } from "../multiplayer/World";
import { coopSeats } from "../testing/MultiplayerFixtures";
import { loadSimData } from "../testing/SimData";
import type { GameType, LocationType } from "../Types";
import { createDataCenterScenario } from "./DataCenterScenario";
import { MAX_REGIONAL_PLACEMENT_RADIUS } from "./BoardGrowth";
import { isCityTerrain } from "./CityTerrain";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import { getScenarioLocation } from "./Locations";
import { getBuildFacilityQuote } from "../data/Facilities";
import {
  getHydroAvailability,
  getHydroSite,
  validHydroClaims,
} from "../data/HydroSites";
import gameReducer, {
  buildFacility,
  sellFacility,
  continueLegacyCampaign,
} from "../reducers/Game";
import { chooseScenarioResponse } from "../reducers/GameActions";
import { pendingScenarioChoice } from "./ScenarioChoices";
import { currentTick } from "./GameSelectors";
import {
  openingMunicipalities,
  regionalMapViews,
  regionalProjectSites,
} from "./RegionalMap";
import {
  purchaseRegionalConnection,
  regionalConnectionQuotes,
} from "./RegionalConnections";
import { isGeneralBuildingLand } from "./TerritoryTiles";

const publicData = (file: string): unknown =>
  JSON.parse(
    readFileSync(resolve(__dirname, "../../public/data", file), "utf8"),
  );
const { cities } = publicData("weather/index.json") as {
  cities: Record<string, LocationType>;
};
const customerSources = parseDataCenterCustomerSources(
  publicData("data-center-customers.json"),
);

it("fades from property, including newly bought land, independently of intertie status", () => {
  const game = createGame({ scenarioId: 111, seed: 61 });
  const views = () => regionalMapViews(game);
  const levels = () =>
    Object.fromEntries(
      views().map(({ tile, visibilityDistance }) => [
        tile.id,
        visibilityDistance,
      ]),
    );
  const before = levels();
  expect(new Set(Object.values(before))).toEqual(new Set([0, 1, 2, 3]));
  const line = game.transmission!.lines[0];
  expect(line.yearsToBuildLeft).toBe(0);
  line.paused = true;
  expect(levels()).toEqual(before);
  game.timeline[0].cash = 1e9;
  const quote = regionalConnectionQuotes(game, views()).values().next().value!;
  expect(before[quote.tileId]).toBe(1);
  expect(
    purchaseRegionalConnection(game, {
      tileId: quote.tileId,
      quoteKey: quote.quoteKey,
    }),
  ).toBe(true);
  expect(levels()[quote.tileId]).toBe(0);
});

it("has an opening city and period-correct reference for every official location", () => {
  for (const scenario of [...SCENARIOS, ...LEGACY_SCENARIOS]) {
    const location = getScenarioLocation(scenario)!;
    expect(
      getRegionalGeography(location, scenario.startingYear, scenario.id),
    ).toEqual(
      expect.objectContaining({
        city: location.name.split(",")[0],
        utility: expect.stringMatching(/\S/),
      }),
    );
  }
  const nameAt = (id: string, year: number, scenarioId = 999) =>
    getRegionalGeography(cities[id], year, scenarioId, customerSources).utility;
  expect(nameAt("SF", 1880)).toBe("San Francisco model grid");
  expect(nameAt("SJU", 2000)).toBe("Puerto Rico Electric Power Authority");
  expect(nameAt("SJU", 2026)).toBe("LUMA Energy");
  expect(nameAt("Paris", 2010)).toBe("ERDF");
  expect(nameAt("Paris", 2023)).toBe("Enedis");
  expect(nameAt("Kyiv", 1986)).toBe("Kyivenergo");
  expect(nameAt("Johannesburg", 2016, 113)).toBe("Eskom");
  expect(nameAt("Johannesburg", 2016)).toBe("City Power Johannesburg");
});

it("keeps Sonoran desert lowlands open and adds relief where local elevations vary", () => {
  const terrain = (id: string, version: 2 | 3) => {
    const { terrainAt } = getRegionalGeography(
      cities[id],
      2026,
      999,
      undefined,
      version,
    );
    return regionalHexes(REGIONAL_MAP_RADIUS).map(terrainAt);
  };
  expect(terrain("Phoenix", 2)).toContain("forest");
  expect(terrain("Phoenix", 3)).not.toContain("forest");
  expect(terrain("Phoenix", 3)).toContain("hills");
  const tucson = getRegionalGeography(cities.Tucson, 2026, 999, undefined, 3);
  expect(tucson.terrainAt({ q: 3, r: 0 })).toBe("mountain");
  expect(terrain("Tucson", 3)).not.toContain("forest");
  expect(terrain("KansasCity", 3)).not.toContain("mountain");
  expect(terrain("Seattle", 3)).toContain("forest");
  expect(tucson.groundClimate).toBe("arid");
  expect(
    getRegionalGeography(cities.Seattle, 2026, 999, undefined, 3).groundClimate,
  ).toBe("lush");
});

it("keeps schematic hills on an unsampled high-elevation custom map", () => {
  const location: LocationType = {
    ...cities.Phoenix,
    id: "custom-highland",
    lat: 36,
    long: -111,
    elevation: 1650,
  };
  const terrain = (version: 2 | 3) =>
    regionalHexes(REGIONAL_MAP_RADIUS).map(
      getRegionalGeography(location, 2026, 999, undefined, version).terrainAt,
    );
  const original = terrain(2);
  expect(original).toContain("hills");
  expect(terrain(3)).toEqual(original);
});

it("keeps the Pacific beyond the opening window on expanded sampled boards", () => {
  const offshore = { q: -6, r: 0 };
  const original = getRegionalGeography(cities.SF, 2026, 999, undefined, 2);
  const sampled = getRegionalGeography(cities.SF, 2026, 999, undefined, 3);
  expect(original.terrainAt(offshore)).not.toBe("ocean");
  expect(sampled.terrainAt(offshore)).toBe("ocean");
});

it("uses the drawn water direction and keeps local references distinct from fallback utilities", () => {
  const terrainAt = (id: string) =>
    getRegionalGeography(cities[id], 2026, 999).terrainAt;
  expect(terrainAt("SF")({ q: -5, r: 0 })).toBe("ocean");
  expect(terrainAt("SF")({ q: 5, r: 0 })).not.toBe("ocean");
  expect(terrainAt("SJU")({ q: 0, r: -5 })).toBe("ocean");
  expect(terrainAt("SJU")({ q: 0, r: 5 })).not.toBe("ocean");
  expect(terrainAt("Delhi")({ q: 1, r: 0 })).toBe("river");
  expect(terrainAt("BurlingtonVT")({ q: -1, r: 0 })).toBe("lake");
  expect(terrainAt("Tokyo")({ q: 3, r: 1 })).toBe("ocean");
  expect(terrainAt("Riyadh")({ q: 3, r: 1 })).not.toBe("ocean");
  expect(
    getRegionalGeography(cities.Sydney, 2050, 999, customerSources).utility,
  ).toMatch(/Ausgrid/);
  const arbitrary = {
    ...cities.Tokyo,
    id: "IndependentlySelected",
    name: "Example City",
  };
  expect(
    getRegionalGeography(arbitrary, 2050, 999, customerSources).utility,
  ).toBe("Example City model grid");
});

it("renders isolated inland water as lakes, including a lone edge sample", () => {
  const { terrainAt } = getRegionalGeography(cities.Manassas, 2026, 106);
  expect(terrainAt({ q: 1, r: 2 })).toBe("lake");
  expect(terrainAt({ q: 0, r: 5 })).toBe("lake");
});

it("keeps coastal water, including a clipped shore with a known offshore point", () => {
  const oslo = getRegionalGeography(cities.Oslo, 2026, 999);
  const sanFrancisco = getRegionalGeography(cities.SF, 2026, 100);
  expect(oslo.terrainAt({ q: -5, r: 5 })).toBe("ocean");
  expect(sanFrancisco.terrainAt({ q: -4, r: 0 })).toBe("ocean");
});

it("preserves tidal water where the sampled harbor opening is too narrow", () => {
  const { terrainAt } = getRegionalGeography(cities.Auckland, 2026, 999);
  expect(terrainAt({ q: -2, r: 2 })).toBe("ocean");
  expect(terrainAt({ q: -1, r: 2 })).toBe("ocean");
});

it.each([
  { city: "Austin", upstream: { q: -5, r: 1 }, downstream: { q: 3, r: 2 } },
  { city: "Paris", upstream: { q: -3, r: -2 }, downstream: { q: 5, r: -1 } },
  { city: "Madrid", upstream: { q: 0, r: -5 }, downstream: { q: -2, r: 5 } },
])(
  "keeps the main river connected across $city",
  ({ city, upstream, downstream }) => {
    const { terrainAt } = getRegionalGeography(cities[city], 2026, 999);
    const river = [upstream];
    const seen = new Set([`${upstream.q},${upstream.r}`]);
    for (const { q, r } of river) {
      for (const [dq, dr] of HEX_NEIGHBORS) {
        const next = { q: q + dq, r: r + dr };
        const key = `${next.q},${next.r}`;
        if (
          seen.has(key) ||
          hexRadius(next) > REGIONAL_MAP_RADIUS ||
          terrainAt(next) !== "river"
        )
          continue;
        seen.add(key);
        river.push(next);
      }
    }
    expect(terrainAt(upstream)).toBe("river");
    expect(river).toContainEqual(downstream);
  },
);

it("leaves room between river arms through the sampled region and expanded board", () => {
  const cells = regionalHexes(REGIONAL_MAP_RADIUS + 4);
  const crowded: { city: string; q: number; r: number }[] = [];
  for (const [city, location] of Object.entries(cities)) {
    const { terrainAt } = getRegionalGeography(location, 2026, 999);
    for (const { q, r } of cells) {
      if (terrainAt({ q, r }) !== "river") continue;
      const arms = HEX_NEIGHBORS.filter(
        ([dq, dr]) => terrainAt({ q: q + dq, r: r + dr }) === "river",
      );
      const sidesTouch = arms.some(([aq, ar], index) =>
        arms
          .slice(index + 1)
          .some(([bq, br]) => hexRadius({ q: aq - bq, r: ar - br }) === 1),
      );
      if (sidesTouch) crowded.push({ city, q, r });
    }
  }
  expect(crowded).toEqual([]);
});

it("gives each river reach in the sampled regions an outlet", () => {
  const cells = regionalHexes(REGIONAL_MAP_RADIUS);
  const stranded: { city: string; q: number; r: number }[] = [];
  for (const [city, location] of Object.entries(cities)) {
    const { terrainAt } = getRegionalGeography(location, 2026, 999);
    const remaining = new Set(
      cells
        .filter((cell) => terrainAt(cell) === "river")
        .map(({ q, r }) => `${q},${r}`),
    );
    for (const root of cells) {
      if (!remaining.delete(`${root.q},${root.r}`)) continue;
      const reach = [root];
      let outlet = false;
      for (const { q, r } of reach) {
        for (const [dq, dr] of HEX_NEIGHBORS) {
          const next = { q: q + dq, r: r + dr };
          const terrain = terrainAt(next);
          if (
            terrain === "lake" ||
            terrain === "ocean" ||
            (terrain === "river" && hexRadius(next) > REGIONAL_MAP_RADIUS)
          )
            outlet = true;
          if (remaining.delete(`${next.q},${next.r}`)) reach.push(next);
        }
      }
      if (!outlet) stranded.push({ city, ...root });
    }
  }
  expect(stranded).toEqual([]);
});

it("keeps the three rivers connected at Pittsburgh's confluence", () => {
  const { terrainAt } = getRegionalGeography(cities.PIT, 2026, 103);
  const confluences = regionalHexes(REGIONAL_MAP_RADIUS).filter(
    ({ q, r }) =>
      terrainAt({ q, r }) === "river" &&
      HEX_NEIGHBORS.filter(
        ([dq, dr]) => terrainAt({ q: q + dq, r: r + dr }) === "river",
      ).length === 3,
  );
  expect(confluences).toHaveLength(1);
});

it("uses researched utility names for the selected starting year", () => {
  const nameAt = (id: string, year: number) =>
    getRegionalGeography(cities[id], year, 999, customerSources).utility;
  expect(nameAt("London", 1980)).toBe("London Electricity Board");
  expect(nameAt("London", 2005)).toBe("EDF Energy Networks");
  expect(nameAt("London", 2010)).toBe("UK Power Networks");
  expect(nameAt("Vienna", 2025)).toBe("Vienna model grid");
  expect(nameAt("Vienna", 2026)).toMatch(/^Wiener Netze/);
});

it("uses the city label for an imported Havana without a local utility reference", () => {
  const location = { ...cities.Havana, region: "constructor" };
  expect(
    getRegionalGeography(location, 2026, 999, customerSources).utility,
  ).toBe("Havana model grid");
});

it("keeps every selectable city's center and renders it without a customer-source download", () => {
  for (const location of Object.values(cities)) {
    const geography = getRegionalGeography(location, 2026, 999, undefined, 3);
    expect(geography.groundClimate).toMatch(/^(arid|dry|temperate|lush)$/);
    expect(geography.city).toMatch(/\S/);
    expect(geography.utility).toMatch(/\S/);
    expect(geography.terrainAt({ q: 0, r: 0 })).toBe("city");
  }
});

it("honors offshore and hydro metadata on an embedded location without an atlas match", () => {
  const embedded = {
    ...cities.HNL,
    id: "CustomCoast",
    name: "Custom coast",
    offshore: true,
    resources: { hydro: true },
  };
  const terrainAt = getRegionalGeography(embedded, 2026, 999).terrainAt;
  const terrains = regionalHexes(5).map(terrainAt);
  expect(terrains).toEqual(expect.arrayContaining(["river", "ocean"]));
  expect(terrainAt({ q: 0, r: 0 })).toBe("city");
});

const positions = (game: GameType) =>
  Object.fromEntries(
    regionalMapViews(game).flatMap(({ tile, facility, operatingFacility }) =>
      facility && operatingFacility ? [[operatingFacility.id, tile.id]] : [],
    ),
  );

it("keeps seeded plant positions on dispatch reorder, sale and reconstruction of the same save", () => {
  const game = createGame({ scenarioId: 106, seed: 931 });
  const beginning = positions(game);
  expect(Object.keys(beginning)).toHaveLength(game.facilities.length);
  expect(
    positions({ ...game, facilities: [...game.facilities].reverse() }),
  ).toEqual(beginning);
  expect(positions(JSON.parse(JSON.stringify(game)) as GameType)).toEqual(
    beginning,
  );
  const [sold, ...rest] = game.facilities;
  expect(positions({ ...game, facilities: rest })).toEqual(
    Object.fromEntries(
      Object.entries(beginning).filter(([id]) => Number(id) !== sold.id),
    ),
  );
  expect(positions({ ...game, seed: 1942 })).not.toEqual(beginning);
});

it("retains other dam placements when a crowded regional hydro fleet sells a plant", () => {
  const scenario = createDataCenterScenario(cities.Vienna, 2025, 5_000_000);
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 123 });
  const before = positions(game);
  const retired = game.facilities.find((facility) => facility.hydroSiteId)!;
  expect(game.commissionedHydroSiteIds).toContain(retired.hydroSiteId);
  const sold = gameReducer(game, sellFacility(retired.id));
  expect(sold.retiredRegionalDams).toContainEqual({
    siteId: retired.hydroSiteId,
    tileId: before[retired.id],
  });
  expect(positions(sold)).toEqual(
    Object.fromEntries(
      Object.entries(before).filter(([id]) => Number(id) !== retired.id),
    ),
  );
});

function expectOuterOcean(
  location: LocationType,
  views: ReturnType<typeof regionalMapViews>,
) {
  const water = catalogueWater({
    id: location.id,
    ...regionalMapCenter(location),
  })!;
  const lost = views.flatMap(({ tile }) =>
    hexRadius(tile) > REGIONAL_MAP_RADIUS &&
    tile.terrain !== "ocean" &&
    water(tile)?.terrain === "ocean"
      ? [tile.id]
      : [],
  );
  expect({ city: location.id, lost }).toEqual({ city: location.id, lost: [] });
}

it.each(SCENARIOS.filter(supportsCoopScenario))(
  "$name keeps surveyed ocean beyond the starting area in co-op",
  (scenario) => {
    loadSimData(scenario.location ?? scenario.locationId);
    const world = createWorld(
      { scenarioId: scenario.id, difficulty: "Manager" },
      coopSeats(2),
      "match",
      "epoch",
    );
    const game = world.grids[0];
    expectOuterOcean(game.location, regionalMapViews(game));
  },
);

it.each([...SCENARIOS, ...LEGACY_SCENARIOS])(
  "$name keeps the surveyed ocean across five rings past the starting territory",
  (scenario) => {
    const game = createGame({ scenarioId: scenario.id, scenario, seed: 931 });
    const views = regionalMapViews(game);
    expectOuterOcean(game.location, views);
    const board = new Set(views.map(({ tile }) => `${tile.q},${tile.r}`));
    for (const { tile, owned } of views) {
      if (!owned) continue;
      for (const { q, r } of regionalHexes(5))
        expect(board.has(`${tile.q + q},${tile.r + r}`)).toBe(true);
    }
  },
);

it("projects real facilities, reserves their cells and connects them to the city", () => {
  const game = createGame({ scenarioId: 106, seed: 931 });
  const views = regionalMapViews(game);
  const city = views.find((view) => view.owned && view.tile.city)!;
  expect(city.tile.city?.name).toBe("Manassas");
  expect(city.owned).toBe(true);
  expect(city.ownerName).toBe("City of Manassas Electric Department");
  const developed = new Set(
    views
      .filter((view) => view.owned && view.developed)
      .map(({ tile }) => `${tile.q}:${tile.r}`),
  );
  const reachable = new Set(["0:0"]);
  for (const coordinate of reachable) {
    const [q, r] = coordinate.split(":").map(Number);
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const next = `${q + dq}:${r + dr}`;
      if (developed.has(next)) reachable.add(next);
    }
  }
  expect(reachable).toEqual(developed);
  expect(
    views
      .filter((view) => view.operatingFacility)
      .map((view) => view.operatingFacility),
  ).toEqual(expect.arrayContaining(game.facilities));
  // Every offered route begins at company property and crosses only eligible plots.
  const owned = new Set(views.filter((v) => v.owned).map((v) => v.tile.id));
  const connectable = views.filter((view) => view.connectable);
  expect(connectable.length).toBeGreaterThan(0);
  for (const view of connectable) {
    expect(view).toMatchObject({ owned: false, reserved: false });
    expect(view.tile.city).toBeUndefined();
    expect(
      isGeneralBuildingLand(view.tile) ||
        (view.tile.terrain === "river" && !view.buildSite) ||
        (view.tile.terrain === "lake" &&
          (view.tile.singleLake || !!view.tile.hydroSiteId) &&
          !view.buildSite),
    ).toBe(true);
    const path = view.route!.tileIds.map(
      (id) => views.find((v) => v.tile.id === id)!.tile,
    );
    expect(path[path.length - 1]).toEqual(view.tile);
    for (const [index, step] of path.entries()) {
      expect(
        HEX_NEIGHBORS.some(([dq, dr]) => {
          const id = `frontier:${step.q + dq}:${step.r + dr}` as const;
          return index ? path[index - 1].id === id : owned.has(id);
        }),
      ).toBe(true);
    }
  }
  expectConnectedBuildSites(game);
});

function expectConnectedBuildSites(game: GameType) {
  const views = regionalMapViews(game);
  const city = views.find(({ tile, owned }) => owned && tile.city)!;
  const developed = new Set(
    views
      .filter((view) => view.developed && view.owned && !view.connection)
      .map(({ tile }) => `${tile.q}:${tile.r}`),
  );
  const reachable = new Set([`${city.tile.q}:${city.tile.r}`]);
  for (const key of reachable) {
    const [q, r] = key.split(":").map(Number);
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const next = `${q + dq}:${r + dr}`;
      if (developed.has(next)) reachable.add(next);
    }
  }
  const available = views.filter(({ buildSite }) => buildSite);
  expect(available.length).toBeGreaterThanOrEqual(2);
  for (const { tile, reserved, operatingFacility } of available) {
    expect(reachable.has(`${tile.q}:${tile.r}`)).toBe(true);
    expect(reserved || !!operatingFacility).toBe(false);
    expect(isGeneralBuildingLand(tile)).toBe(true);
  }
}

it("starts every regional map with two vacant connected sites even without a fleet", () => {
  const game = createGame({ scenarioId: 106, seed: 931 });
  for (const location of Object.values(cities)) {
    const empty = {
      ...game,
      location,
      municipalUtilities: undefined,
      facilities: [],
      commissionedHydroSiteIds: [],
    };
    expectConnectedBuildSites({
      ...empty,
      municipalUtilities: openingMunicipalities(empty),
    });
  }
});

it("excludes detached river tiles from Solar sites while retaining urban rivers and Hydro", () => {
  const game = {
    ...createGame({ scenarioId: 106, seed: 931 }),
    location: cities.Atlanta,
  };
  const views = regionalMapViews(game);
  const detached = views.find(({ tile }) => tile.id === "frontier:-2:0")!;
  expect(detached.tile.terrain).toBe("river");
  expect(detached.tile.urbanRiver).toBeUndefined();
  expect(detached.reserved).toBe(false);

  const solar = regionalProjectSites(views, { name: "Solar", fuel: "Sun" });
  expect(solar.some((tile) => tile.urbanRiver)).toBe(true);
  expect(solar.some((tile) => tile.terrain !== "river")).toBe(true);
  const hydro = regionalProjectSites(views, { name: "Hydro", fuel: "Hydro" });
  expect(hydro.some((tile) => tile.hydroSiteId)).toBe(true);

  expect(solar.map((tile) => tile.id)).not.toContain(detached.tile.id);
  expect(detached.buildSite).toBe(false);
});

it("keeps the outlying rate for a detached SF parcel in pre-municipal saves", () => {
  const game = {
    ...createGame({ scenarioId: 106, seed: 931 }),
    location: cities.SF,
    municipalUtilities: undefined,
    facilities: [],
  };
  const views = regionalMapViews(game);
  const parcel = views.find(({ tile }) => tile.id === "frontier:2:0")!.tile;
  expect(parcel.terrain).toBe("plains");
  const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
  const land = (id?: typeof parcel.id) =>
    getBuildFacilityQuote(game, project, undefined, id)!.landCost;
  expect(land()).toBeGreaterThan(0);
  expect(land(parcel.id)).toBe(land());
});

it("keeps connected city land and surrounding ocean across the catalogue", () => {
  const game = createGame({ scenarioId: 106, seed: 931 });
  for (const location of Object.values(cities)) {
    const empty = {
      ...game,
      location,
      municipalUtilities: undefined,
      facilities: [],
    };
    const views = regionalMapViews({
      ...empty,
      municipalUtilities: openingMunicipalities(empty),
    });
    expectOuterOcean(location, views);
    const atHome = views.find(({ tile }) => tile.q === 0 && tile.r === 0)!;
    const owned = new Set(
      views
        .filter(({ owned, developed }) => owned && developed)
        .map(({ tile }) => tile.id),
    );
    const city = connectedCityTiles(
      views.filter((view) => !view.acquisitionId).map(({ tile }) => tile),
      atHome.tile,
    );
    expect(city.map(({ id }) => id)).toEqual(
      expect.arrayContaining([atHome.tile.id]),
    );
    const municipalities = views.filter((view) => view.acquisitionId);
    for (const view of municipalities) {
      expect(view.tile.city?.name || view.facility).toBeTruthy();
      expect(view.owned || view.connectable || view.buildSite).toBeFalsy();
    }
    const urban = new Set(
      views
        .filter((view) => view.tile.city)
        .flatMap(({ tile }) =>
          connectedCityTiles(
            views.map((view) => view.tile),
            tile,
          ),
        ),
    );
    expect(
      views
        .filter(({ tile }) => isCityTerrain(tile) && !urban.has(tile))
        .map(({ tile }) => [location.id, tile.id]),
    ).toEqual([]);
    expect(city.every(({ id }) => owned.has(id))).toBe(true);
    for (const tile of city.slice(1)) {
      expect(views.find((view) => view.tile === tile)?.buildSite).toBe(
        tile.landmark !== "protected",
      );
    }
    expect(
      views.filter(
        ({ tile, buildSite }) => buildSite && tile.terrain !== "city",
      ).length,
    ).toBeGreaterThanOrEqual(2);
  }
  for (const id of ["LA", "SF", "NewYork", "Paris", "Delhi"]) {
    const empty = {
      ...game,
      location: cities[id],
      facilities: [],
      municipalUtilities: undefined,
    };
    const tiles = regionalMapViews({
      ...empty,
      municipalUtilities: openingMunicipalities(empty),
    });
    expect(
      tiles.filter(({ tile, owned }) => owned && tile.terrain === "city")
        .length,
    ).toBeGreaterThan(1);
  }
});

it("keeps two connected sites with a dense fleet or a Data Center start", () => {
  const scenario = createDataCenterScenario(cities.HNL, 2025, 5_000_000);
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 931 });
  expectConnectedBuildSites(game);
  const existingPlant = game.facilities.find(({ name }) => name === "Solar")!;
  expectConnectedBuildSites({
    ...game,
    facilities: Array.from({ length: 105 }, (_, index) => ({
      ...existingPlant,
      id: index + 1,
    })),
  });
});

it("keeps the surveyed Carbon Fee terrain when its hydro catalogue exceeds the visible water", () => {
  const game = createGame({ scenarioId: 100, seed: 931 });
  const geography = getRegionalGeography(
    game.location,
    game.startingYear,
    game.scenarioId,
    undefined,
    game.regionalMapVersion,
  );
  const landConvertedToWater = regionalMapViews(game).flatMap(({ tile }) =>
    tile.schematicResource &&
    tile.terrain === "lake" &&
    geography.terrainAt(tile) !== "river" &&
    geography.terrainAt(tile) !== "lake"
      ? [tile.id]
      : [],
  );
  expect(landConvertedToWater).toEqual([]);
});

it("also provides two connected sites in the opening Legacy generation", () => {
  expectConnectedBuildSites(createGame({ scenarioId: 117, seed: 931 }));
});

it("offers Legacy First Falls on surveyed freshwater at its 1895 unlock", () => {
  const game = createGame({ scenarioId: 117, seed: 123 });
  const siteId = "legacy-sierra-first-falls";
  const project = { name: "Hydro", fuel: "Hydro", peakW: 750_000 } as const;
  const opening = regionalMapViews(game);
  expect(regionalProjectSites(opening, project)).toEqual([]);
  const later = { ...game, date: { ...game.date, year: 1895 } };
  const onMap = regionalProjectSites(regionalMapViews(later), project);
  expect(onMap).toEqual([
    expect.objectContaining({ hydroSiteId: siteId, maxPeakW: 750_000 }),
  ]);
  const site = onMap[0];
  expect(site).toHaveProperty("damOutlet");
  expect(site.passageOnly).toBeUndefined();
  const quote = getBuildFacilityQuote(later, project, undefined, site.id);
  expect(quote).toMatchObject({ hydroSiteId: siteId, peakW: 750_000 });
});

const hydroProject = { name: "Hydro", fuel: "Hydro" } as const;
const legacyHydroCells = [
  "frontier:13:-9",
  "frontier:16:-11",
  "frontier:18:-13",
  "frontier:18:-18",
];

it("keeps Legacy's four surveyed sites fixed across generations, seeds and board growth", () => {
  for (const seed of [4, 123, 931]) {
    for (const scenario of LEGACY_SCENARIOS) {
      const game = createGame({ scenarioId: scenario.id, seed });
      const views = regionalMapViews(game);
      const offered = regionalProjectSites(views, hydroProject);
      const available = LEGACY_HYDRO_SITES.filter(
        ({ availableFromYear }) => game.date.year >= availableFromYear,
      );
      expect(offered.map(({ hydroSiteId }) => hydroSiteId).sort()).toEqual(
        available.map(({ id }) => id).sort(),
      );
      const locked = new Set(
        LEGACY_HYDRO_SITES.flatMap((site, index) =>
          game.date.year < site.availableFromYear
            ? [legacyHydroCells[index]]
            : [],
        ),
      );
      expect(
        views
          .filter(({ tile }) => locked.has(tile.id))
          .every(
            (view) =>
              view.reserved && !view.connectable && !view.tile.hydroSiteId,
          ),
      ).toBe(true);
      for (const site of available) {
        const index = LEGACY_HYDRO_SITES.findIndex(({ id }) => id === site.id);
        const view = views.find(
          ({ tile }) => tile.id === legacyHydroCells[index],
        );
        expect(view?.tile).toMatchObject({
          hydroSiteId: site.id,
          maxPeakW: site.maxPeakW,
          siteKind: "hydro",
        });
        expect(view?.tile).toHaveProperty("damOutlet");
        expect(view?.tile.passageOnly).toBeUndefined();
        expect(view?.tile.schematicResource).toBeUndefined();
        expect(["river", "lake"]).toContain(view?.tile.terrain);
        expect(view?.reserved).toBe(false);
      }
    }
  }
  const game = createGame({ scenarioId: 117, seed: 123 });
  let previous = regionalMapViews(game);
  for (const year of [1895, 1902, 1922, 1942]) {
    const later = { ...game, date: { ...game.date, year } };
    const views = regionalMapViews(later);
    const previousTerrain = new Map(
      previous.map(({ tile }) => [tile.id, tile.terrain]),
    );
    expect(
      views
        .filter(({ tile }) => previousTerrain.has(tile.id))
        .every(({ tile }) => tile.terrain === previousTerrain.get(tile.id)),
    ).toBe(true);
    expect(views.length).toBeGreaterThanOrEqual(previous.length);
    expect(
      Math.max(...views.map(({ tile }) => hexRadius(tile))),
    ).toBeLessThanOrEqual(MAX_REGIONAL_PLACEMENT_RADIUS);
    previous = views;
  }
});

it("lets First Light pay for a three-year head start on the same First Falls site", () => {
  const ready = createNextState(
    createGame({ scenarioId: 117, seed: 611 }),
    (draft) => {
      const minute = 120 * MINUTES_PER_MONTH;
      draft.timeline = draft.timeline.map((tick) => ({
        ...tick,
        minute: tick.minute - draft.date.minute + minute,
        cash: 1e6,
      }));
      draft.date = getDateFromMinute(minute, draft.startingYear);
    },
  );
  const project = { ...hydroProject, peakW: 200000 };
  const sites = (game: GameType) =>
    regionalProjectSites(regionalMapViews(game), project);
  expect(sites(ready)).toEqual([]);
  const decision = pendingScenarioChoice(ready);
  expect(decision?.id).toBe("story:117:legacy-generation-1:survey");
  const answer = (optionId: string) =>
    chooseScenarioResponse({ decisionId: decision!.id, optionId });
  const deferred = gameReducer(ready, answer("defer"));
  const early = gameReducer(ready, answer("survey"));
  expect(deferred.meaningfulDecisions).toEqual(ready.meaningfulDecisions);
  expect(early.meaningfulDecisions).toHaveLength(
    ready.meaningfulDecisions.length + 1,
  );
  expect(pendingScenarioChoice(deferred)).toBeUndefined();
  expect(sites(deferred)).toEqual([]);
  expect(currentTick(deferred)!.cash - currentTick(early)!.cash).toBeCloseTo(
    15000,
  );
  expect(gameReducer(early, answer("survey"))).toBe(early);
  expect(sites(early)).toEqual([
    expect.objectContaining({ hydroSiteId: LEGACY_HYDRO_SITES[0].id }),
  ]);
  expect(sites(deferred)).toEqual([]);
  const built = gameReducer(
    early,
    buildFacility({ facility: project, financed: true }),
  );
  expect(built.facilities.find((f) => f.fuel === "Hydro")?.hydroSiteId).toBe(
    LEGACY_HYDRO_SITES[0].id,
  );
  expect(validHydroClaims(built)).toBe(true);
  expect(
    validHydroClaims({ ...built, worldEvents: deferred.worldEvents }),
  ).toBe(false);
});

it("opens First Falls with the actual event, buys the same route for explicit and catalogue orders", () => {
  const opening = createGame({ scenarioId: 117, seed: 123 });
  const later = createNextState(opening, (draft) => {
    const minute = 13 * 12 * MINUTES_PER_MONTH;
    draft.timeline = draft.timeline.map((tick) => ({
      ...tick,
      minute: tick.minute - draft.date.minute + minute,
      cash: 1e9,
    }));
    draft.date = getDateFromMinute(minute, draft.startingYear);
    updateWorldEvents(draft);
  });
  expect(
    later.worldEvents.occurrences.some(({ key }) =>
      key.endsWith(":hydro-opportunity"),
    ),
  ).toBe(true);
  const project = { ...hydroProject, peakW: 750_000 };
  const site = regionalProjectSites(regionalMapViews(later), project)[0];
  const priced = projectSiteQuote(later, project, site.id);
  expect([
    ...projectMapSites(later, project, regionalMapViews(later)).values(),
  ]).toContainEqual(priced);
  if (!priced.facility || !priced.connection)
    throw new Error("Missing First Falls route");
  expect(priced.connectionCost).toBeGreaterThan(0);
  expect(priced.facility).toMatchObject({
    hydroSiteId: LEGACY_HYDRO_SITES[0].id,
  });
  const catalogue = getBuildFacilityQuote(later, project)!;
  expect(priced.facility?.buildCost).toEqual(catalogue.buildCost);
  expect(priced.facility?.yearsToBuild).toEqual(catalogue.yearsToBuild);
  expect(
    getBuildFacilityQuote(later, {
      ...project,
      hydroSiteId: LEGACY_HYDRO_SITES[0].id,
    }),
  ).toBeUndefined();
  for (const explicit of [true, false]) {
    const built = gameReducer(
      later,
      buildFacility({
        facility: project,
        financed: false,
        ...(explicit ? { tileId: site.id } : {}),
      }),
    );
    const dam = built.facilities.find(
      ({ hydroSiteId }) => hydroSiteId === LEGACY_HYDRO_SITES[0].id,
    );
    expect(dam?.tileId).toBe(site.id);
    expect(
      regionalMapViews(built).find(({ tile }) => tile.id === site.id)
        ?.operatingFacility?.id,
    ).toBe(dam?.id);
    expect(built.regionalConnections).toEqual(
      priced.connection.purchases.map((step) => ({
        ...step,
        minute: later.date.minute,
      })),
    );
    expect(
      gameReducer(
        built,
        buildFacility({ facility: project, financed: false, tileId: site.id }),
      ),
    ).toBe(built);
    const canceled = gameReducer(built, sellFacility(dam!.id));
    expect(regionalProjectSites(regionalMapViews(canceled), project)).toEqual([
      expect.objectContaining({
        id: site.id,
        hydroSiteId: LEGACY_HYDRO_SITES[0].id,
      }),
    ]);
  }
});

it("preserves the on-map hydro build and its site through a Legacy save round trip", () => {
  const opening = gameReducer(closingCompany(), continueLegacyCampaign());
  expect(opening.scenarioId).toBe(118);
  expect(parseSave(serializeSave(opening))).not.toBeNull();
  const game = createNextState(opening, (draft) => {
    currentTick(draft)!.cash = 1e9;
  });
  const project = { ...hydroProject, peakW: 750_000 };
  const site = regionalProjectSites(regionalMapViews(game), project).find(
    ({ hydroSiteId }) => hydroSiteId === LEGACY_HYDRO_SITES[0].id,
  )!;
  const built = gameReducer(
    game,
    buildFacility({ facility: project, financed: false, tileId: site.id }),
  );
  expect(built.facilities.some(({ tileId }) => tileId === site.id)).toBe(true);
  const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(built))));
  expect(restored).not.toBeNull();
  expect(
    regionalMapViews(restored!.game).find(({ tile }) => tile.id === site.id)
      ?.operatingFacility,
  ).toMatchObject({ hydroSiteId: LEGACY_HYDRO_SITES[0].id, tileId: site.id });

  const untiled = createNextState(built, (draft) => {
    delete draft.facilities.find(({ tileId }) => tileId === site.id)!.tileId;
  });
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(untiled)))) === null,
  ).toBe(true);
  const reopened = restored!.game;
  const dam = reopened.facilities.find(
    ({ hydroSiteId }) => hydroSiteId === LEGACY_HYDRO_SITES[0].id,
  )!;
  expect(
    regionalMapViews(reopened).find((view) => view.tile.id === site.id)
      ?.operatingFacility?.id,
  ).toBe(dam.id);
  expect(
    regionalProjectSites(regionalMapViews(reopened), project).some(
      ({ id }) => id === site.id,
    ),
  ).toBe(false);
  const canceled = gameReducer(reopened, sellFacility(dam.id));
  expect(
    regionalProjectSites(regionalMapViews(canceled), project),
  ).toContainEqual(
    expect.objectContaining({
      id: site.id,
      hydroSiteId: LEGACY_HYDRO_SITES[0].id,
    }),
  );
});

it("keeps all four historical reactors on adjacent, distinct plots north of Kyiv", () => {
  const game = createGame({ scenarioId: CHERNOBYL_SCENARIO_ID, seed: 931 });
  const views = regionalMapViews(game);
  const units = views.filter(({ operatingFacility }) =>
    operatingFacility?.startingAssetId?.startsWith("chernobyl-unit-"),
  );
  expect(units).toHaveLength(4);
  expect(new Set(units.map(({ tile }) => tile.id)).size).toBe(4);
  expect(Math.max(...units.map(({ tile }) => tile.r))).toBeLessThan(0);
  expect(units.filter(({ tile }) => tile.terrain === "plains")).toHaveLength(4);
  expect(regionalHexes(5)).toHaveLength(91);
});

it.each([1, 6, 931, 12345])(
  "preserves Wildfire's opening grid and quotes the same routes to all reservoir plots at seed %i",
  (seed) => {
    const game = createGame({ scenarioId: 111, difficulty: "Intern", seed });
    const original = {
      ...game,
      location: {
        ...game.location,
        resources: { ...game.location.resources, hydro: false },
      },
    };
    const opening = regionalMapViews(original);
    const mapped = regionalMapViews(game);
    const sites = regionalProjectSites(mapped, hydroProject);
    expect(sites).toHaveLength(15);
    expect(regionalProjectSites(opening, hydroProject)).toHaveLength(0);
    expect(regionalConnectionQuotes(game, mapped)).toEqual(
      regionalConnectionQuotes(original, opening),
    );
    const terrain = (views: ReturnType<typeof regionalMapViews>) =>
      views.map(({ tile, operatingFacility }) => [
        tile.id,
        tile.terrain,
        operatingFacility?.id,
      ]);
    const dams = new Set(sites.map(({ id }) => id));
    expect(terrain(mapped.filter(({ tile }) => !dams.has(tile.id)))).toEqual(
      terrain(opening.filter(({ tile }) => !dams.has(tile.id))),
    );
    expect(
      opening
        .filter(({ tile }) => dams.has(tile.id))
        .every(
          ({ tile, owned, operatingFacility, route }) =>
            tile.terrain === "plains" &&
            !owned &&
            !operatingFacility &&
            (route?.tileIds.length ?? 0) > 1,
        ),
    ).toBe(true);
  },
);

it.each(SCENARIOS)(
  "$name maps every available dam on distinct freshwater",
  (scenario) => {
    const game = createGame({ scenarioId: scenario.id, scenario, seed: 931 });
    const { status, remaining } = getHydroAvailability(game, 1e6);
    if (status === "prohibited" || status === "unavailable") return;
    const sites = regionalProjectSites(regionalMapViews(game), hydroProject);
    expect(sites.map((site) => site.hydroSiteId).sort()).toEqual(
      remaining.map((site) => site.id).sort(),
    );
    for (const site of sites) {
      expect(["lake", "river"]).toContain(site.terrain);
      expect(site.damOutlet).toBeDefined();
      expect(site.maxPeakW).toBe(getHydroSite(site.hydroSiteId!)!.maxPeakW);
    }
  },
);

it("gives each buildable dam a tile in every custom location", () => {
  const base = createGame({ scenarioId: 100, seed: 931 });
  for (const location of Object.values(cities)) {
    const game = {
      ...base,
      location,
      facilities: [],
      commissionedHydroSiteIds: [],
    };
    const { status, remaining } = getHydroAvailability(game, 1e6);
    if (status !== "available" && status !== "too-large") continue;
    const sites = regionalProjectSites(regionalMapViews(game), hydroProject);
    expect({
      city: location.id,
      ids: sites.map((site) => site.hydroSiteId).sort(),
    }).toEqual({
      city: location.id,
      ids: remaining.map((site) => site.id).sort(),
    });
  }
});

it("surveys named dams over the whole board a run opens with", () => {
  // Austin's wires end three rings out, and Inks Dam sits in the spare rings beyond them.
  const tiles = regionalMapViews(createGame({ scenarioId: 107, seed: 4 })).map(
    ({ tile }) => tile,
  );
  expect(tiles.find(({ id }) => id === "frontier:-3:-6")?.hydroSiteId).toBe(
    "inks-us",
  );
});

it("keeps a dam selectable when surveyed water extends past the build radius", () => {
  const base = createDataCenterScenario(cities.Dublin, 2025, 5e6);
  const scenario = {
    ...base,
    facilities: base.facilities.filter(
      ({ fuel, name }) => fuel !== "Hydro" && name !== "Hydro",
    ),
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 931 });
  const dam = getHydroSite("ardnacrusha-irl");
  expect(dam).toBeDefined();
  const findDam = (state: GameType) =>
    regionalProjectSites(regionalMapViews(state), hydroProject).find(
      (tile) => tile.hydroSiteId === dam!.id,
    );
  const original = findDam(game);
  expect(original).toBeDefined();
  const expanded: GameType = {
    ...game,
    facilities: game.facilities.map((facility, index) =>
      index === 0 ? { ...facility, tileId: "frontier:-14:0" } : facility,
    ),
  };
  // The board stops at ring 18, one short of the surveyed water beside this dam.
  const tiles = regionalMapViews(expanded).map(({ tile }) => tile);
  expect(Math.max(...tiles.map(hexRadius))).toBe(MAX_REGIONAL_PLACEMENT_RADIUS);
  expect(findDam(expanded)?.id).toBe(original!.id);
});

it("pins catalogue orders to the chosen dam and restores the site on cancellation", () => {
  const game = createGame({ scenarioId: 100, seed: 931 });
  currentTick(game)!.cash = 1e12;
  const peakW = 1e6;
  const project = { name: "Hydro", fuel: "Hydro", peakW } as const;
  const selected = getHydroAvailability(game, peakW).selected!;
  const sites = (state: GameType) =>
    regionalProjectSites(regionalMapViews(state), project).map(
      ({ id, hydroSiteId }) => ({ id, hydroSiteId }),
    );
  const before = sites(game);
  const chosen = before.find((site) => site.hydroSiteId === selected.id)!;
  const built = gameReducer(
    game,
    buildFacility({ facility: project, financed: false }),
  );
  const dam = built.facilities.find(
    ({ hydroSiteId }) => hydroSiteId === selected.id,
  )!;
  expect(dam.tileId).toBe(chosen.id);
  expect(sites(built)).toEqual(before.filter((site) => site !== chosen));
  const canceled = gameReducer(built, sellFacility(dam.id));
  expect(sites(canceled)).toEqual(before);
});

it("offers only named hydro sites and opens the same tile after sale", () => {
  const game = createGame({ scenarioId: 114, seed: 123 });
  currentTick(game)!.cash = 1e12;
  const views = regionalMapViews(game);
  const scenery = views.filter(
    ({ tile, facility }) =>
      (tile.terrain === "river" || tile.terrain === "lake") &&
      !tile.hydroSiteId &&
      !facility,
  );
  expect(scenery.length).toBeGreaterThan(0);
  for (const { tile } of scenery) {
    expect(tile.siteKind).toBe("general");
    expect(tile.maxPeakW).toBe(0);
  }
  const offered = regionalProjectSites(views, {
    name: "Hydro",
    fuel: "Hydro",
  });
  expect(offered.length).toBeGreaterThan(0);
  expect(
    offered.every(
      (tile) =>
        tile.hydroSiteId &&
        !tile.schematicResource &&
        !tile.passageOnly &&
        !tile.seasonalLake,
    ),
  ).toBe(true);
  expect(new Set(offered.map((tile) => tile.hydroSiteId)).size).toBe(
    offered.length,
  );
  expect(
    offered.some((tile) => scenery.some((view) => view.tile.id === tile.id)),
  ).toBe(false);
  const site = offered[0];
  const quote = getBuildFacilityQuote(game, {
    name: "Hydro",
    fuel: "Hydro",
    peakW: Math.min(10e6, site.maxPeakW),
  });
  expect(quote?.peakW).toBeLessThanOrEqual(site.maxPeakW);
  const built = gameReducer(
    game,
    buildFacility({ facility: quote!, financed: false, tileId: site.id }),
  );
  expect(
    built.facilities.find((facility) => facility.tileId === site.id),
  ).toMatchObject({ hydroSiteId: site.hydroSiteId });
  const operating = game.facilities.find((facility) => facility.hydroSiteId)!;
  const home = views.find(
    (view) => view.operatingFacility?.id === operating.id,
  )!;
  const placed = {
    ...game,
    facilities: game.facilities.map((facility) =>
      facility.id === operating.id
        ? { ...facility, tileId: home.tile.id }
        : facility,
    ),
  };
  const sold = gameReducer(placed, sellFacility(operating.id));
  expect(sold.retiredRegionalDams).toEqual(
    expect.arrayContaining([
      { siteId: operating.hydroSiteId, tileId: home.tile.id },
    ]),
  );
  const kept = regionalMapViews(sold).find(
    (view) => view.tile.id === home.tile.id,
  )!;
  expect(kept.tile.q).toBe(home.tile.q);
  expect(kept.tile.r).toBe(home.tile.r);
  expect(kept.reserved).toBe(false);
  expect(kept.tile).toMatchObject({
    hydroSiteId: operating.hydroSiteId,
    maxPeakW: home.tile.city ? 0 : home.tile.maxPeakW,
  });
  expect(kept.tile.terrain === "river" || kept.tile.terrain === "lake").toBe(
    true,
  );
});
