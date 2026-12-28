import { visibleLandmarkCity } from "../data/LandmarkNames";
import { REGIONAL_MULTIPLAYER_VERSION } from "../data/MultiplayerRegions";
import {
  forecastCoopYearOne,
  forecastCustomGameYearOne,
} from "./CustomGameForecast";

import { multiplayerTerritoryTile } from "./MultiplayerTerritory";
import { getBuildFacilityQuote } from "../data/Facilities";
import {
  checkpointWorld,
  hydrateWorld,
  createWorld,
} from "../multiplayer/World";
import { coopSeats } from "../testing/MultiplayerFixtures";
import { newMatchSpec } from "../multiplayer/WorkerProtocol";

import { facilityIconSrc } from "./FacilityIcon";
import { facilityAgeYears } from "./Financials";
import { scoredMonthEnd } from "./MonthEndResult";
import { parseSave, serializeSave } from "../SaveGame";
import { DEFAULT_CUSTOM_SCENARIO, getScenario } from "../data/Scenarios";
import { createLiveGameReducer } from "../LiveGameReducer";
import { getStartingCustomers } from "../data/LocationProfiles";
import { createGame } from "../testing/Simulator";
import { getSimLocation, loadSimData, simCities } from "../testing/SimData";
import reducer, {
  buildFacility,
  initGame,
  sellFacility,
  start,
  togglePauseFacility,
} from "../reducers/Game";
import { regionalMapViews, regionalProjectSites } from "./RegionalMap";
import type { FrontierTerritoryId } from "../Types";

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
    // The documented calibration belongs to the inherited unit alone.
    const other = game.facilities.find(
      (f) => f.fuel === "Biomass" && f !== plant,
    )!;
    expect(plant).toMatchObject({ capacityFactor: 0.472, lifespanYears: 50 });
    expect(other.capacityFactor).not.toBe(0.472);
    expect(other.lifespanYears).not.toBe(50);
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

it("scores a McNeil-started Across the Valley run on the new board", () => {
  const scenario = getScenario(116)!;
  const fixture = createGame({ scenarioId: scenario.id, seed: 12345 });
  const live = createLiveGameReducer();
  const game = live(
    live(undefined, start(scenario.id)),
    initGame({
      facilities: scenario.facilities,
      cash: scenario.cash,
      customers:
        scenario.startingCustomers || getStartingCustomers(fixture.location),
      location: fixture.location,
      seed: 12345,
    }),
  );
  expect(game.facilities.find(({ name }) => name === "McNeil")).toMatchObject({
    fuel: "Biomass",
    peakW: 50e6,
  });
  const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(game))));
  expect(restored?.game).toBeDefined();
  expect(
    scoredMonthEnd(restored!.game, {
      outcome: "completed",
      atTerm: true,
      month: 240,
    }),
  ).toMatchObject({ scenarioId: 116, scoreVersion: 3, ranked: true });
});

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
  const parcel = regionalMapViews(game).find(
    (v) => v.tile.landmark === "plant",
  )!.tile;
  expect(parcel).toMatchObject({
    terrain: "lake",
    siteKind: "hydro",
    hydroSiteId: "loon-lake-us",
    damBankMask: expect.any(Number),
  });
  const sold = reducer(game, sellFacility(game.facilities[0].id));
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(sold))))?.game.facilities,
  ).toEqual([]);
  const quote = getBuildFacilityQuote(
    sold,
    { name: "Hydro", fuel: "Hydro", peakW: 10e6 },
    undefined,
    parcel.id,
  )!;
  const rebuilt = reducer(
    sold,
    buildFacility({ facility: quote, financed: false, tileId: parcel.id }),
  );
  const resumed = parseSave(
    JSON.parse(JSON.stringify(serializeSave(rebuilt))),
  )!.game;
  expect(resumed.facilities).toMatchObject([
    { tileId: parcel.id, hydroSiteId: "loon-lake-us", peakW: 10e6 },
  ]);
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

it("assigns the landmark to its named co-op plot even when another plant comes first", () => {
  loadSimData("CAMountains");
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "CAMountains",
    location: getSimLocation("CAMountains")!,
    startingYear: 2020,
  };
  const spec = newMatchSpec(
    {
      scenarioId: scenario.id,
      customScenario: scenario,
      difficulty: "Intern",
      territorialVersion: REGIONAL_MULTIPLAYER_VERSION,
    },
    2,
    simCities(),
  );
  const { grids } = createWorld(spec, coopSeats(2), "sites", "epoch");
  const [first, named] = grids[0].facilities;
  expect(first.name).toBe("Natural Gas Peaker");
  expect(named.name).toBe("Loon Lake");
  expect(multiplayerTerritoryTile(grids[0], named.tileId)).toMatchObject({
    landmark: "plant",
    landmarkPlantName: "Loon Lake",
    siteKind: "hydro",
    hydroSiteId: "loon-lake-us",
  });
  expect(multiplayerTerritoryTile(grids[0], first.tileId)?.landmark).toBe(
    undefined,
  );
});

it("keeps a namesake Solar plant off the co-op dam parcel", () => {
  loadSimData("CAMountains");
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "CAMountains",
    location: getSimLocation("CAMountains")!,
    startingYear: 2020,
    startingFleetSource: "manual" as const,
    facilities: [{ name: "Solar", label: "Loon Lake", peakW: 20e6 }],
  };
  const spec = newMatchSpec(
    {
      scenarioId: scenario.id,
      customScenario: scenario,
      difficulty: "Intern",
      territorialVersion: REGIONAL_MULTIPLAYER_VERSION,
    },
    2,
    simCities(),
  );
  const world = createWorld(spec, coopSeats(2), "sites", "epoch");
  const { grids } = world;
  const [first, named] = grids[0].facilities;
  expect(first.name).toBe("Loon Lake");
  expect(first.tileId).not.toBe(named.tileId);
  expect(hydrateWorld(checkpointWorld(world)).grids[0].facilities).toEqual(
    grids[0].facilities,
  );
  expect(named.name).toBe("Loon Lake");
  expect(multiplayerTerritoryTile(grids[0], named.tileId)).toMatchObject({
    landmark: "plant",
    landmarkPlantName: "Loon Lake",
    siteKind: "hydro",
    hydroSiteId: "loon-lake-us",
  });
  expect(multiplayerTerritoryTile(grids[0], first.tileId)?.landmark).toBe(
    undefined,
  );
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

it("leaves land an older save already bought buildable beside protected scenery", () => {
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    locationId: "Paris",
    location: getSimLocation("Paris")!,
  };
  const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
  const tileId = regionalMapViews(game).find(
    (v) => v.tile.landmark === "protected",
  )!.tile.id;
  expect(
    regionalMapViews(game).find((v) => v.tile.id === tileId),
  ).toMatchObject({ reserved: true, buildSite: false });
  const bought = {
    ...game,
    regionalConnections: [
      {
        tileId: tileId as FrontierTerritoryId,
        minute: 0,
        price: 1e6,
        connectionDistance: 1,
        connectionMinute: 0,
      },
    ],
  };
  const view = regionalMapViews(bought).find((v) => v.tile.id === tileId)!;
  expect(view.tile.landmark).toBeUndefined();
  expect(view).toMatchObject({ reserved: false, buildSite: true });
});

it.each([112, 116])(
  "still accepts the retired gas starting asset ID in scenario %i",
  (scenarioId) => {
    const game = createGame({ scenarioId, seed: 12345 });
    const unit = game.facilities.find((f) => f.name === "McNeil")!;
    const load = (assetId: string, scoreVersionAtStart?: number) => {
      const older = {
        ...game,
        scoreVersionAtStart,
        facilities: game.facilities.map((f) =>
          f === unit ? { ...f, startingAssetId: assetId } : f,
        ),
      };
      return parseSave(JSON.parse(JSON.stringify(serializeSave(older))));
    };
    const legacyGasId = "scenario-116-champlain-gas-cc";
    const unstamped = load(legacyGasId);
    expect(unstamped?.game.facilities).toHaveLength(game.facilities.length);
    // Neither an unstamped save nor an explicit v2 start can become a v3 result.
    const expected =
      scenarioId === 116
        ? expect.objectContaining({ scenarioId: 116, scoreVersion: 2 })
        : undefined; // Tutorial completion has no ranked result.
    for (const restored of [unstamped, load(legacyGasId, 2)]) {
      expect(restored?.game).toBeDefined();
      expect(
        scoredMonthEnd(restored!.game, {
          outcome: "completed",
          atTerm: true,
          month: 240,
        }),
      ).toEqual(expected);
    }
    // Only the retired predecessor is accepted; any other stranger is still rejected.
    expect(load("scenario-116-champlain-unknown")).toBeNull();
  },
);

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

it("budgets a generated guest dam independently of the manual host", () => {
  const cities = [
    getSimLocation("Sacramento")!,
    getSimLocation("CAMountains")!,
  ];
  cities.forEach((city) => loadSimData(city));
  const scenario = {
    ...DEFAULT_CUSTOM_SCENARIO,
    seed: 12345,
    startingYear: 2020,
    startingFleetSource: "manual" as const,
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
  const world = createWorld(
    {
      scenarioId: scenario.id,
      customScenario: scenario,
      difficulty: "Intern",
      territorialVersion: REGIONAL_MULTIPLAYER_VERSION,
      regionalLocations: cities,
    },
    coopSeats(2),
    "manual",
    "epoch",
  );
  for (const [host, guest] of [
    world.grids,
    hydrateWorld(checkpointWorld(world)).grids,
  ]) {
    expect(host.facilities).toMatchObject([{ fuel: "Hydro", peakW: 70e6 }]);
    expect(host.commissionedHydroSiteIds).not.toContain("loon-lake-us");
    expect(guest.facilities.reduce((w, f) => w + f.peakW, 0)).toBe(70e6);
    expect(guest.facilities).toMatchObject([
      { name: "Loon Lake", peakW: 70e6, hydroSiteId: "loon-lake-us" },
    ]);
    const tileId = guest.facilities[0].tileId;
    expect(guest.multiplayer?.territorial?.startingTileIds).toContain(tileId);
    expect(multiplayerTerritoryTile(guest, tileId)).toMatchObject({
      landmark: "plant",
      hydroSiteId: "loon-lake-us",
    });
  }
  const [host, guest] = forecastCoopYearOne(scenario, "Intern", 12345, cities);
  expect(host.worstShortfallW).toBeGreaterThan(0);
  expect(guest).toEqual(
    forecastCustomGameYearOne(
      {
        ...scenario,
        // Compare against the same 1971 Loon Lake vintage as the generated guest.
        facilities: [{ ...scenario.facilities[0], initialAgeYears: 49 }],
        locationId: cities[1].id,
        location: cities[1],
        startingCustomers:
          scenario.startingCustomers ?? getStartingCustomers(cities[0]),
        startingInterties: [],
      },
      "Intern",
      12345,
    ),
  );
});

it.each([false, true])(
  "round trips a manually sized Loon Lake dam (restricted %s)",
  (restricted) => {
    const scenario = {
      ...DEFAULT_CUSTOM_SCENARIO,
      locationId: "CAMountains",
      location: getSimLocation("CAMountains")!,
      startingYear: 2020,
      startingFleetSource: "manual" as const,
      facilities: [
        {
          name: "Hydro",
          peakW: 20e6,
          hydroSiteId: "loon-lake-us",
          initialAgeYears: 6,
          cashBackMultiplier: 0.5,
          initialReservoirFraction: 0.3,
          ...(restricted
            ? { assetId: "selected-dam", saleRestricted: true }
            : {}),
        },
      ],
    };
    const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
    expect(game.facilities).toMatchObject([
      {
        name: "Loon Lake",
        peakW: 20e6,
        startingAssetId: "landmark-camountains",
        cashBackMultiplier: 0.5,
      },
    ]);
    expect(facilityAgeYears(game.facilities[0], game.date.minute)).toBe(6);

    const load = (facilities = game.facilities) =>
      parseSave(
        JSON.parse(JSON.stringify(serializeSave({ ...game, facilities }))),
      );
    const saved = load();
    expect(saved).not.toBeNull();
    expect(game.facilities[0].reservoirWh).toBeGreaterThan(0);
    expect(saved!.game.facilities).toMatchObject([
      {
        startingAssetId: "landmark-camountains",
        hydroSiteId: "loon-lake-us",
        peakW: 20e6,
        cashBackMultiplier: 0.5,
        reservoirWh: game.facilities[0].reservoirWh,
      },
    ]);
    expect(
      facilityAgeYears(saved!.game.facilities[0], saved!.game.date.minute),
    ).toBe(6);
    for (const edit of [
      { cashBackMultiplier: 0.75 },
      { startingAssetId: "selected-dam" },
      { saleRestricted: !restricted },
    ]) {
      expect(load([{ ...game.facilities[0], ...edit }])).toBeNull();
    }
    expect(load([]) === null).toBe(restricted);

    const malformed = JSON.parse(JSON.stringify(serializeSave(game)));
    delete malformed.game.customScenario.location;
    malformed.game.customScenario.locationId = { toString: null };
    expect(parseSave(malformed)).toBeNull();
  },
);

describe("manual opening location validation", () => {
  function damSave() {
    const scenario = {
      ...DEFAULT_CUSTOM_SCENARIO,
      locationId: "CAMountains",
      location: getSimLocation("CAMountains")!,
      startingYear: 2020,
      startingFleetSource: "manual" as const,
      facilities: [{ name: "Hydro", peakW: 20e6, hydroSiteId: "loon-lake-us" }],
    };
    const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
    const save = JSON.parse(JSON.stringify(serializeSave(game)));
    delete save.game.customScenario.location;
    return save;
  }

  it("restores a known fallback and rejects unresolved location keys", () => {
    const save = damSave();
    expect(parseSave(save)).not.toBeNull();
    for (const id of ["unknown-city", "__proto__", "constructor", "toString"]) {
      save.game.customScenario.locationId = id;
      expect(parseSave(save) === null).toBe(true);
    }
  });

  it("rejects a forged Coal plant claiming the dam at an unresolved location", () => {
    const save = damSave();
    const scenario = save.game.customScenario;
    scenario.locationId = "unknown-city";
    scenario.facilities[0] = {
      name: "Coal",
      fuel: "Coal",
      peakW: 20e6,
      assetId: "landmark-camountains",
    };
    const plant = save.game.facilities[0];
    plant.name = plant.fuel = "Coal";
    delete plant.hydroSiteId;
    expect(plant.startingAssetId).toBe("landmark-camountains");
    expect(parseSave(save) === null).toBe(true);
  });

  it("rejects incomplete or mismatched explicit manual locations on solo import", () => {
    const save = damSave();
    for (const location of [
      { id: "CAMountains" },
      getSimLocation("Sacramento")!,
    ]) {
      save.game.customScenario.location = location;
      expect(parseSave(save) === null).toBe(true);
    }
  });
});

it("leaves undated scenery and unlisted cities visible", () => {
  expect(visibleLandmarkCity("Hobart", 1882)).toBe("Hobart");
  expect(visibleLandmarkCity("Unlisted", 1882)).toBe("Unlisted");
});
