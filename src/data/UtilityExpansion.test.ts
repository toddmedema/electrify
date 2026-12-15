import { winterizationPrice } from "../helpers/Winterization";
import fs from "fs";
import path from "path";
import {
  DAYS_PER_YEAR,
  GAME_TO_REAL_YEARS,
  TICK_MINUTES,
  LOCATIONS,
} from "../Constants";
import { areaBaselineDemand } from "../helpers/AreaDemand";
import { getDateFromMinute } from "../helpers/DateTime";
import { weatherLocationIds } from "../helpers/WeatherLocations";
import { loadSimData } from "../testing/SimData";
import { climateLoadArchetype, demandByTypeAt } from "./DemandProfiles";
import {
  adjacentMarketForCorridor,
  corridorsForLocation,
} from "./AdjacentMarkets";
import { getHydroAvailability, resolveStartingHydroSites } from "./HydroSites";
import { getViableLocationCount } from "./FacilitySites";
import { importEmissionsKgco2ePerMWh } from "./ImportEmissions";
import { getWeather, hasWeather } from "./Weather";
import { SCENARIOS } from "./Scenarios";
import {
  ACROSS_THE_VALLEY_MARKET,
  BURLINGTON,
  CHAMPLAIN_FACILITIES,
} from "./UtilityExpansion";
import { entitlementsAt, marketUtility } from "../helpers/UtilityMarket";
import type { UtilityId } from "../Types";

const utility = (id: UtilityId) => marketUtility(ACROSS_THE_VALLEY_MARKET, id)!;
const valleyCompetitor = (id: UtilityId) =>
  ACROSS_THE_VALLEY_MARKET.competitors.find((entry) => entry.id === id)!;
const GREEN_UPLANDS_CORRIDOR_ID = "vt-champlain-uplands";

/**
 * The 2005 targets each company's demand was fitted to, with the weather record sampled for
 * its own town. A game samples only Burlington; these keep the authored demand scales honest.
 */
const CALIBRATION = [
  {
    ...utility("champlain"),
    location: BURLINGTON,
    facilities: CHAMPLAIN_FACILITIES,
    annualEnergyMWh: 2000000,
    peakDemandW: 352e6,
  },
  {
    ...utility("valley-electric"),
    location: {
      ...BURLINGTON,
      id: "RutlandVT",
      name: "Rutland",
      lat: 43.6106,
      long: -72.9726,
    },
    facilities: valleyCompetitor("valley-electric").facilities,
    annualEnergyMWh: 2200000,
    peakDemandW: 406e6,
  },
  {
    ...utility("ridge-electric"),
    location: {
      ...BURLINGTON,
      id: "WhiteRiverJunctionVT",
      name: "White River Junction",
      lat: 43.6489,
      long: -72.3193,
    },
    facilities: valleyCompetitor("ridge-electric").facilities,
    annualEnergyMWh: 1000000,
    peakDemandW: 160e6,
  },
];

/** Fixed accounts and neutral prices: fit shape to peak/mean first, then annual energy. */
function calibratedYear(area: (typeof CALIBRATION)[number]) {
  loadSimData(area.location);
  const loads = Array.from(
    { length: (DAYS_PER_YEAR * 1440) / TICK_MINUTES },
    (_, index) => {
      const date = getDateFromMinute(index * TICK_MINUTES, 2005);
      const weather = getWeather(date, 12345, 0, area.location.id);
      const baseline = areaBaselineDemand(
        date,
        area.location,
        weather.TEMP_C,
        area.customers,
        area.demandScale,
        area.demandShapeExponent,
      ).baselineW;
      // Freeze structural growth while fitting the first-year seasonal/daily shape.
      return demandByTypeAt(
        baseline,
        { ...date, minute: 0 },
        2005,
        area.location,
        [],
        area.energyShares,
      );
    },
  );
  const totals = loads.map((load) =>
    Object.values(load).reduce((sum, value) => sum + value, 0),
  );
  return {
    annualEnergyMWh:
      (((totals.reduce((sum, value) => sum + value, 0) * TICK_MINUTES) / 60) *
        GAME_TO_REAL_YEARS) /
      1e6,
    peakDemandW: Math.max(...totals),
  };
}

describe("Across the Valley catalog", () => {
  it.each(CALIBRATION)(
    "fits $name to its separately sampled 2005 weather",
    (area) => {
      const fitted = calibratedYear(area);
      expect(fitted.annualEnergyMWh).toBeGreaterThanOrEqual(
        area.annualEnergyMWh * 0.95,
      );
      expect(fitted.annualEnergyMWh).toBeLessThanOrEqual(
        area.annualEnergyMWh * 1.05,
      );
      expect(fitted.peakDemandW).toBeGreaterThanOrEqual(area.peakDemandW * 0.9);
      expect(fitted.peakDemandW).toBeLessThanOrEqual(area.peakDemandW * 1.1);
      expect(climateLoadArchetype(area.location)).toBe("fuel-heating");
      expect(area.addressablePool).toBe(area.customers * 2);
      expect(getViableLocationCount(area.location, "Pumped Hydro")).toBe(0);
      expect(
        getHydroAvailability(
          {
            location: area.location,
            scenarioId: 116,
            facilities: [],
            commissionedHydroSiteIds: [],
          },
          1e6,
        ).status,
      ).toBe("prohibited");
      expect(
        resolveStartingHydroSites(area.location, area.facilities).filter(
          Boolean,
        ),
      ).toHaveLength(area.id === "ridge-electric" ? 0 : 1);
    },
  );

  it("requires company weather only while retaining the separately sampled playable-city records", () => {
    loadSimData(BURLINGTON);
    expect(hasWeather(BURLINGTON)).toBe(true);
    expect(weatherLocationIds(BURLINGTON)).toEqual(["BurlingtonVT"]);
    const temperatures = CALIBRATION.map((area) => {
      loadSimData(area.location);
      return Array.from(
        { length: 12 },
        (_, month) =>
          getWeather(
            getDateFromMinute(month * 1440 + 720, 2005),
            12345,
            0,
            area.location.id,
          ).TEMP_C,
      );
    });
    expect(temperatures[0]).not.toEqual(temperatures[1]);
    expect(temperatures[1]).not.toEqual(temperatures[2]);
  });

  it("dates Valley's reduction without mutating or restarting its entitlement", () => {
    const original = utility("valley-electric").entitlements[0];
    expect(
      entitlementsAt(ACROSS_THE_VALLEY_MARKET, "valley-electric", 2016)[0]
        .nominalW,
    ).toBe(160e6);
    expect(
      entitlementsAt(ACROSS_THE_VALLEY_MARKET, "valley-electric", 2017)[0]
        .nominalW,
    ).toBe(80e6);
    expect(
      entitlementsAt(ACROSS_THE_VALLEY_MARKET, "valley-electric", 2024)[0]
        .nominalW,
    ).toBe(80e6);
    expect(original.nominalW).toBe(160e6);
    expect(
      entitlementsAt(ACROSS_THE_VALLEY_MARKET, "ridge-electric", 2017)[0]
        .nominalW,
    ).toBe(40e6);
    expect(entitlementsAt(ACROSS_THE_VALLEY_MARKET, "champlain", 2025)).toEqual(
      [],
    );
    expect(importEmissionsKgco2ePerMWh("vt-valley-pool", 2005)).toBe(417);
    expect(importEmissionsKgco2ePerMWh("vt-ridge-pool", 2010)).toBe(376);
    expect(importEmissionsKgco2ePerMWh("vt-valley-pool", 2024)).toBe(354);
  });

  it("uses utility-scale authored lines and fresh seeds without a reliability override", () => {
    const scenario = SCENARIOS.find(({ id }) => id === 116)!;
    expect(scenario.seed).toBeUndefined();
    expect(scenario).not.toHaveProperty("reliabilityObjective");
    expect(scenario.durationMonths).toBe(240);
    expect(scenario.ownership).toBe("Investor");
    const allCorridors = corridorsForLocation(BURLINGTON);
    expect(
      allCorridors
        .filter((corridor) => corridor.buildCost === 0)
        .map((corridor) => corridor.capacityW),
    ).toEqual([300e6, 350e6, 60e6]);
    const corridors = allCorridors.filter((corridor) => corridor.buildCost > 0);
    expect(corridors.map(({ id }) => id)).toEqual([
      ...ACROSS_THE_VALLEY_MARKET.competitors.flatMap(({ tieCorridorId }) =>
        tieCorridorId ? [tieCorridorId] : [],
      ),
      GREEN_UPLANDS_CORRIDOR_ID,
    ]);
    corridors.forEach((corridor) => {
      expect(corridor.capacityW).toBe(
        corridor.id === GREEN_UPLANDS_CORRIDOR_ID ? 120e6 : 100e6,
      );
      expect(corridor.routeType).toBe("NEW");
    });
    expect(adjacentMarketForCorridor(GREEN_UPLANDS_CORRIDOR_ID)).toMatchObject({
      basePricePerMWh: 0,
      availableSupplyW: 0,
      availableDemandW: 0,
    });
    const assets = [
      CHAMPLAIN_FACILITIES,
      ...ACROSS_THE_VALLEY_MARKET.competitors.map(
        ({ facilities }) => facilities,
      ),
    ].flatMap((facilities) => facilities.map(({ assetId }) => assetId));
    expect(new Set(assets).size).toBe(assets.length);
    expect(assets.every((id) => id?.startsWith("scenario-116-"))).toBe(true);
  });
});

it("browser and worker initialization await the single company weather record", async () => {
  let weather!: typeof import("./Weather");
  jest.isolateModules(() => {
    weather = require("./Weather");
  });
  const { initWeather, hasWeather } = weather;
  const originalFetch = global.fetch;
  const fetchWeather = jest.fn((input: RequestInfo | URL) => {
    const id = String(input).split("/").at(-1)!;
    const bytes = fs.readFileSync(
      path.join(process.cwd(), "public/data/weather", id),
    );
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return Promise.resolve({
      ok: true,
      arrayBuffer: () => Promise.resolve(buffer),
    } as Response);
  });
  global.fetch = fetchWeather;
  try {
    await new Promise<void>((resolve, reject) =>
      initWeather(BURLINGTON, (failure) =>
        failure ? reject(new Error(failure)) : resolve(),
      ),
    );
    expect(fetchWeather.mock.calls.map(([url]) => url)).toEqual([
      "/data/weather/BurlingtonVT.bin",
    ]);
    expect(hasWeather(BURLINGTON)).toBe(true);
    global.fetch = jest.fn(() =>
      Promise.resolve({ ok: false, status: 404 } as Response),
    );
    const withBasin = {
      ...BURLINGTON,
      watershedId: "MissingBasin",
    };
    const failure = await new Promise<string | undefined>((resolve) =>
      initWeather(withBasin, resolve),
    );
    expect(failure).toMatch(/Could not load the weather/);
    expect(hasWeather(withBasin)).toBe(false);
    expect(hasWeather(BURLINGTON)).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  } finally {
    global.fetch = originalFetch;
  }
});

it("inherited fictional hydro claims cannot become greenfield sites in custom games", () => {
  for (const id of ["champlain", "valley-electric"] as const) {
    const definition = CALIBRATION.find((area) => area.id === id)!;
    const downloadedLocation = { ...definition.location, resources: undefined };
    expect(
      getHydroAvailability(
        {
          location: downloadedLocation,
          scenarioId: 999,
          facilities: [],
          commissionedHydroSiteIds: [],
        },
        10e6,
      ).status,
    ).toBe("prohibited");
    expect(
      resolveStartingHydroSites(
        downloadedLocation,
        definition.facilities,
      ).filter(Boolean),
    ).toHaveLength(1);
  }
  expect(
    getHydroAvailability(
      {
        location: LOCATIONS.PIT,
        scenarioId: 999,
        facilities: [],
        commissionedHydroSiteIds: [],
      },
      10e6,
    ).status,
  ).toBe("available");
});

it("pins inherited Ridge cold protection to its owning January 2005 winterization quote", () => {
  loadSimData(BURLINGTON);
  expect(
    ACROSS_THE_VALLEY_MARKET.coldPackageCosts!["scenario-116-ridge-gas-cc"],
  ).toBe(
    winterizationPrice(
      { fuel: "Natural Gas", peakW: 100e6 },
      { date: getDateFromMinute(0, 2005), startingYear: 2005, seed: 12345 },
      true,
    ),
  );
});
