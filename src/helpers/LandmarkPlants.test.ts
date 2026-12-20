import { REGIONAL_MULTIPLAYER_VERSION } from "../data/MultiplayerRegions";
import { forecastCoopYearOne } from "./CustomGameForecast";

import { multiplayerTerritoryTile } from "./MultiplayerTerritory";
import { createWorld } from "../multiplayer/World";
import { coopSeats } from "../testing/MultiplayerFixtures";

import { facilityIconSrc } from "./FacilityIcon";
import { facilityAgeYears } from "./Financials";
import { parseSave, serializeSave } from "../SaveGame";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { createGame } from "../testing/Simulator";
import { getSimLocation, loadSimData } from "../testing/SimData";
import reducer, { sellFacility, togglePauseFacility } from "../reducers/Game";
import { regionalMapViews, regionalProjectSites } from "./RegionalMap";

it("keeps the Golden Gate out of offshore offers", () => {
  const views = regionalMapViews(createGame({ scenarioId: 101, seed: 12345 }));
  const gate = views.find(({ tile }) => tile.q === 0 && tile.r === -1)!;
  expect(gate.reserved).toBe(true);
  expect(
    regionalProjectSites(
      views,
      { name: "Offshore Wind", fuel: "Offshore Wind" },
      true,
    ),
  ).not.toContain(gate.tile);
});

it.each([112, 116])(
  "owns McNeil within the original 178 MW budget in %i",
  (scenarioId) => {
    const game = createGame({ scenarioId, seed: 12345 });
    const plant = game.facilities.find((f) => f.name === "McNeil");
    expect(plant).toMatchObject({
      fuel: "Biomass",
      peakW: 50e6,
      yearsToBuildLeft: 0,
    });
    expect(game.facilities.reduce((sum, f) => sum + f.peakW, 0)).toBe(178e6);
    expect(
      regionalMapViews(game).find((v) => v.operatingFacility === plant)?.tile,
    ).toMatchObject({ q: 0, r: 1 });
    expect(facilityAgeYears(plant!, game.date.minute)).toBe(21);
    expect(facilityIconSrc(plant!)).toBe("/images/biomass.svg");
    const paused = reducer(game, togglePauseFacility(plant!.id));
    expect(paused.facilities.find((f) => f.id === plant!.id)?.paused).toBe(
      true,
    );
    const sold = reducer(paused, sellFacility(plant!.id));
    expect(
      parseSave(
        JSON.parse(JSON.stringify(serializeSave(sold))),
      )?.game.facilities.some((f) => f.id === plant!.id),
    ).toBe(false);
    expect(sold.facilities.some((f) => f.id === plant!.id)).toBe(false);
    expect(
      regionalMapViews(sold).find(({ tile }) => tile.q === 0 && tile.r === 1)
        ?.operatingFacility,
    ).toBeUndefined();
  },
);

it.each([
  ["Anchorage", 2020, "Fire Island", 17.6e6],
  ["Cleveland", 2010, "Great Lakes Science Center", 225000],
  ["Manama", 2020, "Bahrain World Trade Center", 675000],
  ["Vienna", 2020, "Spittelau", 16e6],
  ["Copenhagen", 2020, "CopenHill", 55e6],
  ["CAMountains", 2020, "Loon Lake", 70e6],
  ["Dublin", 2000, "Poolbeg", 510e6],
  ["London", 1980, "Battersea B", 146e6],
] as const)(
  "places %s's operating landmark in %i",
  (locationId, startingYear, label, peakW) => {
    const scenario = {
      ...DEFAULT_CUSTOM_SCENARIO,
      locationId,
      location: getSimLocation(locationId)!,
      startingYear,
      facilities: [{ name: "Oil", fuel: "Oil" as const, peakW: 1e9 }],
    };
    const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
    const plant = game.facilities.find((f) => f.name === label);
    expect(plant).toMatchObject({ peakW, yearsToBuildLeft: 0 });
    expect(
      parseSave(
        JSON.parse(JSON.stringify(serializeSave(game))),
      )?.game.facilities.find((f) => f.name === label)?.peakW,
    ).toBe(peakW);
    expect(
      regionalMapViews(game).filter((v) => v.operatingFacility === plant),
    ).toHaveLength(1);
    expect(game.facilities.reduce((sum, f) => sum + f.peakW, 0)).toBe(1e9);
  },
);

it("opens Cleveland with the failed turbine paused and no loss of backup", () => {
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "Cleveland",
    location: getSimLocation("Cleveland")!,
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
  expect(game.facilities.find((f) => f.fuel === "Wind")).toMatchObject({
    paused: true,
    peakW: 225000,
  });
  expect(game.facilities.find((f) => f.fuel === "Natural Gas")?.peakW).toBe(
    500e6,
  );
});

it("does not duplicate Loon Lake and restores its sale", () => {
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "CAMountains",
    location: getSimLocation("CAMountains")!,
    facilities: [
      {
        name: "Hydro",
        fuel: "Hydro" as const,
        peakW: 70e6,
        hydroSiteId: "loon-lake-us",
      },
    ],
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
  expect(game.facilities).toMatchObject([{ name: "Loon Lake", peakW: 70e6 }]);
  const sold = reducer(game, sellFacility(game.facilities[0].id));
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(sold))))?.game.facilities,
  ).toEqual([]);
});

it("keeps a retired station protected and the original opening fleet intact", () => {
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "Dublin",
    location: getSimLocation("Dublin")!,
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
  expect(game.facilities).toMatchObject([
    { name: "Natural Gas Peaker", peakW: 500e6 },
  ]);
  expect(regionalMapViews(game).find((v) => v.tile.landmark)).toMatchObject({
    reserved: true,
    buildSite: false,
  });
});

it("assigns the landmark to its named co-op plot even when other land plants come first", () => {
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "Vienna",
    location: getSimLocation("Vienna")!,
  };
  loadSimData("Vienna");
  const world = createWorld(
    {
      scenarioId: scenario.id,
      customScenario: scenario,
      difficulty: "Intern",
      territorialVersion: 3,
    },
    coopSeats(2),
    "sites",
    "epoch",
  );
  for (const grid of world.grids) {
    const station = grid.facilities.find((f) => f.name === "Spittelau")!;
    expect(
      multiplayerTerritoryTile(grid, station.tileId)?.landmarkPlantName,
    ).toBe("Spittelau");
  }
});

it("keeps an existing project on a protected Paris tile until sale", () => {
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "Paris",
    location: getSimLocation("Paris")!,
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
  const tileId = regionalMapViews(game).find(
    (v) => v.tile.landmark === "protected",
  )!.tile.id;
  const previous = {
    ...game,
    facilities: game.facilities.map((f) => ({ ...f, tileId })),
  };
  const restored = parseSave(
    JSON.parse(JSON.stringify(serializeSave(previous))),
  )?.game;
  expect(restored?.facilities[0].tileId).toBe(tileId);
  expect(
    regionalMapViews(restored!).find((v) => v.tile.id === tileId)
      ?.operatingFacility?.id,
  ).toBe(game.facilities[0].id);
  const sold = reducer(restored!, sellFacility(game.facilities[0].id));
  expect(
    regionalMapViews(sold).find((v) => v.tile.id === tileId),
  ).toMatchObject({ reserved: true, buildSite: false });
});

it("retains a manually chosen oil plant alongside CopenHill", () => {
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "Copenhagen",
    location: getSimLocation("Copenhagen")!,
    startingFleetSource: "manual" as const,
    facilities: [{ name: "Oil", peakW: 20e6 }],
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
  expect(game.facilities.find((f) => f.fuel === "Oil")?.peakW).toBe(20e6);
  expect(game.facilities.find((f) => f.name === "CopenHill")?.peakW).toBe(55e6);
});

it("reserves Loon Lake for Echo Summit before the host draws from the same watershed", () => {
  const cities = [
    getSimLocation("Sacramento")!,
    getSimLocation("CAMountains")!,
  ];
  cities.forEach((city) => loadSimData(city));
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: cities[0].id,
    location: cities[0],
    facilities: [
      {
        name: "Hydro",
        fuel: "Hydro" as const,
        peakW: 70e6,
        hydroSiteId: "loon-lake-us",
      },
    ],
  };
  expect(forecastCoopYearOne(scenario, "Intern", 12345, cities)).toHaveLength(
    2,
  );
  const { grids } = createWorld(
    {
      scenarioId: scenario.id,
      customScenario: scenario,
      difficulty: "Intern",
      territorialVersion: REGIONAL_MULTIPLAYER_VERSION,
      regionalLocations: cities,
    },
    coopSeats(2),
    "watershed",
    "epoch",
  );
  expect(grids[0].facilities).toMatchObject([{ fuel: "Hydro", peakW: 70e6 }]);
  expect(grids[0].commissionedHydroSiteIds).not.toContain("loon-lake-us");
  expect(grids[1].commissionedHydroSiteIds).toContain("loon-lake-us");
});
