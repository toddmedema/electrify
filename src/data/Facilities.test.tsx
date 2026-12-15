import { getHydroAvailability } from "./HydroSites";
import {
  airborneWindCostPerW,
  airborneWindMaxPeakW,
  GENERATORS,
  STORAGE,
} from "./Facilities";
import { LOCATIONS } from "../Constants";
import { getCostTableDeflator } from "./Economy";
import { getDateFromMinute } from "../helpers/DateTime";
import { FacilityOperatingType, GameType, LocationType } from "../Types";

function stateAt(
  location: LocationType,
  year = 2020,
  facilities: FacilityOperatingType[] = [],
): GameType {
  return {
    date: getDateFromMinute(0, year),
    startingYear: year,
    difficulty: "CEO",
    feePerKgCO2e: 0,
    seed: 1,
    facilities,
    commissionedHydroSiteIds: [],
    location,
  } as unknown as GameType;
}

function geothermalFacility(name: string): FacilityOperatingType {
  return { name, fuel: "Geothermal" } as FacilityOperatingType;
}

const iceland: LocationType = {
  id: "Reykjavik",
  name: "Reykjavik, Iceland",
  lat: 64.1466,
  long: -21.9426,
  region: "Europe",
  country: "Iceland",
};

const france: LocationType = {
  id: "Paris",
  name: "Paris, France",
  lat: 48.8566,
  long: 2.3522,
  region: "Europe",
  country: "France",
};

const newYork: LocationType = {
  id: "NewYork",
  name: "New York, NY",
  lat: 40.7128,
  long: -74.006,
  region: "North America",
  country: "United States",
  offshore: true,
};

function generatorAt(
  year: number,
  name: string,
  peakW: number,
  location: LocationType = france,
) {
  return GENERATORS(stateAt(location, year), peakW, [], []).find(
    (generator) => generator.name === name,
  );
}

describe("current facility economics", () => {
  it("prices reference plants at their published benchmarks", () => {
    // IRENA's 2024-dollar observations are carried in the tables' 2023 dollars
    const in2023Dollars = 304.702 / 313.689;
    const benchmarks: Array<[string, number, number, number]> = [
      ["Coal", 2023, 650000000, 4.103],
      ["Nuclear", 2023, 2156000000, 7.861],
      ["Natural Gas Peaker", 2023, 419000000, 0.836],
      ["Natural Gas CC", 2023, 1227000000, 0.868],
      ["Oil", 2023, 3000000, 1.248],
      ["Wind", 2024, 200000000, 1.041 * in2023Dollars],
      ["Solar", 2024, 150000000, 0.691 * in2023Dollars],
      ["Hydro", 2024, 100000000, 2.267 * in2023Dollars],
      ["Geothermal", 2024, 50000000, 4.015 * in2023Dollars],
      ["Biomass", 2023, 50000000, (4843 * (304.702 / 321.943)) / 1000],
    ];
    benchmarks.forEach(([name, year, peakW, dollarsPerW]) => {
      const location =
        name === "Hydro" || name === "Geothermal" ? iceland : france;
      const quote = generatorAt(year, name, peakW, location)!;
      expect(quote.landCost).toBeGreaterThan(0);
      expect(quote.buildCost - quote.landCost!).toBeCloseTo(
        peakW * dollarsPerW,
        -2,
      );
    });
  });

  it("prices the 403-acre reference coal site at the Paris open-land rate", () => {
    expect(generatorAt(2023, "Coal", 650000000)?.landCost).toBe(3_224_000);
  });

  it("unlocks 100-hour iron-air storage only from the 2030 commercial rollout", () => {
    const find = (year: number) =>
      STORAGE(stateAt(france, year), 1000000000).find(
        (facility) => facility.name === "Iron-Air Battery",
      );
    expect(find(2026)).toBeUndefined();
    expect(find(2029)).toBeUndefined();
    const ironAir = find(2030)!;
    expect(ironAir).toMatchObject({
      peakW: 10000000,
      peakWh: 1000000000,
      maxPeakWh: 10000000000,
      roundTripEfficiency: 0.425,
      lifespanYears: 20,
      spinMinutes: 10,
      yearsToBuild: 2,
      hourlyLoss: 0.0001,
      constructionKgco2ePerWh: 0.08,
    });
    // A 10 MW reference system, using the supplier's projected costs in game dollars.
    expect(ironAir.landCost).toBe(32_000);
    expect(ironAir.buildCost - ironAir.landCost!).toBeCloseTo(
      2150 * 10000 * (304.702 / 292.655),
      2,
    );
    expect(ironAir.annualOperatingCost).toBeCloseTo(
      17.5 * 10000 * (304.702 / 292.655),
      2,
    );
    expect(find(2040)?.peakW).toBe(ironAir.peakW);
  });

  describe("the two gas plants", () => {
    const peaker = (year = 2023, peakW = 419000000) =>
      generatorAt(year, "Natural Gas Peaker", peakW)!;
    const cc = (year = 2023, peakW = 1227000000) =>
      generatorAt(year, "Natural Gas CC", peakW)!;

    it("trade the peaker's quick start for the combined cycle's fuel economy", () => {
      // EIA AEO2025 Cases 4 and 5
      expect(peaker().btuPerWh).toBe(9.142);
      expect(cc().btuPerWh).toBe(6.266);
      expect(peaker().spinMinutes).toBeLessThan(cc().spinMinutes);
      expect(cc().minimumStableOutput).toBe(0.45);
      expect(peaker().minimumStableOutput).toBe(0.5);
      expect(cc().variableOperatingCostPerMWh).toBe(3.41);
      expect(cc().annualOperatingCost).toBeCloseTo(12.12 * 1227000, 0);
      // U.S. fleet averages, EIA Electric Power Monthly Table 6.07.A
      expect(peaker().capacityFactor).toBe(0.12);
      expect(cc().capacityFactor).toBe(0.57);
      expect(cc().lifespanYears).toBe(40);
      // Case 5's 42-month lead time at its reference size
      expect(cc().yearsToBuild * 12).toBeCloseTo(42, 0);
      expect(peaker(2023, 300000000).yearsToBuild).toBeLessThan(
        cc(2023, 300000000).yearsToBuild,
      );
    });

    it("keep the peaker cheap when small and cap it below the combined cycle", () => {
      // 12% of each reference project is fixed, and the combined cycle's is three times larger
      expect(peaker(2023, 100000000).buildCost).toBeLessThan(
        cc(2023, 100000000).buildCost * 0.6,
      );
      expect(peaker().maxPeakW).toBe(2000000000);
      expect(cc().maxPeakW).toBe(6000000000);
    });

    it("arrives in 1990 while peakers were always available", () => {
      expect(cc(1989)).toBeUndefined();
      expect(cc(1990)).toBeDefined();
      expect(peaker(1980)).toBeDefined();
    });
  });

  it("offers gas steam only during its historical construction window", () => {
    const steam = (year: number) =>
      generatorAt(year, "Natural Gas Steam", 100e6);
    expect(steam(1924)).toBeUndefined();
    expect(steam(1925)).toBeDefined();
    expect(steam(1980)).toMatchObject({
      fuel: "Natural Gas",
      gasCycle: "steam",
      spinMinutes: 240,
      btuPerWh: 10.5,
    });
    expect(steam(1990)).toBeDefined();
    expect(steam(1991)).toBeUndefined();
    expect(steam(1954)!.btuPerWh).toBeGreaterThan(steam(1980)!.btuPerWh);
    const peaker = generatorAt(1980, "Natural Gas Peaker", 100e6)!;
    expect(peaker.btuPerWh).toBe(13.3);
    expect(peaker.spinMinutes).toBeLessThan(steam(1980)!.spinMinutes);
  });
});

describe("real technology cost trends", () => {
  it("models the observed 2020-2024 wind and solar decline", () => {
    ["Wind", "Solar"].forEach((name) => {
      const peakW = name === "Wind" ? 200000000 : 150000000;
      expect(generatorAt(2024, name, peakW)?.buildCost).toBeLessThan(
        generatorAt(2020, name, peakW)?.buildCost as number,
      );
    });
  });

  it("models falling battery costs and rising nuclear costs", () => {
    const battery2020 = STORAGE(stateAt(france, 2020), 600000000).find(
      (facility) => facility.name === "Battery",
    );
    const battery2024 = STORAGE(stateAt(france, 2024), 600000000).find(
      (facility) => facility.name === "Battery",
    );

    expect(battery2024?.buildCost).toBeLessThan(
      battery2020?.buildCost as number,
    );
    expect(generatorAt(2023, "Nuclear", 2156000000)?.buildCost).toBeGreaterThan(
      generatorAt(2019, "Nuclear", 2156000000)?.buildCost as number,
    );
  });

  it("floors wind and solar at the end of the published 2029 outlook", () => {
    for (const [name, peakW] of [
      ["Wind", 200000000],
      ["Solar", 150000000],
    ] as const) {
      expect(generatorAt(2050, name, peakW)?.buildCost).toBe(
        generatorAt(2029, name, peakW)?.buildCost,
      );
    }
  });
});

describe("location-aware facilities", () => {
  it("does not offer site-dependent technologies without the resource", () => {
    const state = stateAt(france);
    const fuels = GENERATORS(state, 100000000, [], [])
      .filter((g) => g.available)
      .map((g) => g.fuel);
    const storage = STORAGE(state, 500000000).map((s) => s.name);
    expect(fuels).not.toContain("Geothermal");
    expect(fuels).not.toContain("Hydro");
    expect(storage).not.toContain("Pumped Hydro");
  });

  it.each([
    france,
    LOCATIONS.PIT,
    { ...LOCATIONS.SF, resources: { geothermal: false } },
    {
      id: "CustomNoHeat",
      name: "Custom location",
      lat: 40,
      long: -3,
      region: "Europe",
    },
  ])("retains unavailable geothermal at $name", (location) => {
    const geothermal = GENERATORS(
      stateAt(location, 2005),
      100000000,
      [],
      [],
    ).find((generator) => generator.name === "Geothermal");
    expect(geothermal).toMatchObject({
      available: false,
      viableLocationsRemaining: 0,
    });
  });

  it("uses an explicit conventional hydro site limit without changing its benchmark cost", () => {
    const baseline = GENERATORS(
      stateAt(LOCATIONS.PIT, 2024),
      100000000,
      [],
      [],
    ).find((generator) => generator.name === "Hydro");
    const withExisting = GENERATORS(
      stateAt(LOCATIONS.PIT, 2024, [
        {
          name: "Hydro",
          fuel: "Hydro",
          hydroSiteId: getHydroAvailability(stateAt(LOCATIONS.PIT), 1000000)
            .remaining[0].id,
        } as FacilityOperatingType,
      ]),
      100000000,
      [],
      [],
    ).find((generator) => generator.name === "Hydro");

    expect(baseline?.viableLocationsRemaining).toBeGreaterThan(0);
    expect(withExisting?.viableLocationsRemaining).toBe(
      baseline!.viableLocationsRemaining! - 1,
    );
    expect(withExisting?.buildCost).toBeCloseTo(
      baseline?.buildCost as number,
      -2,
    );
  });
});

describe("enhanced geothermal", () => {
  const generatorAt = (
    location: LocationType,
    year: number,
    name: string,
    facilities: FacilityOperatingType[] = [],
  ) =>
    GENERATORS(stateAt(location, year, facilities), 100000000, [], []).find(
      (generator) => generator.name === name,
    );

  it("unlocks in 2030 in locations without conventional geothermal", () => {
    expect(generatorAt(france, 2029, "Enhanced Geothermal")).toBeUndefined();
    expect(generatorAt(france, 2030, "Geothermal")?.available).toBe(false);
    expect(generatorAt(france, 2030, "Enhanced Geothermal")).toBeDefined();
  });

  it("does not make enhanced geothermal more expensive as its fleet grows", () => {
    const baseline = generatorAt(france, 2030, "Enhanced Geothermal");
    const withExistingEnhanced = generatorAt(
      france,
      2030,
      "Enhanced Geothermal",
      [
        geothermalFacility("Enhanced Geothermal"),
        geothermalFacility("Enhanced Geothermal"),
      ],
    );

    expect(withExistingEnhanced?.buildCost).toBe(baseline?.buildCost);
  });

  it("never undercuts conventional hydrothermal geothermal", () => {
    for (const year of [2030, 2040, 2080]) {
      expect(
        generatorAt(iceland, year, "Enhanced Geothermal")!.buildCost,
      ).toBeGreaterThan(generatorAt(iceland, year, "Geothermal")!.buildCost);
    }
  });

  it("only counts conventional plants against conventional geothermal sites", () => {
    const baseline = generatorAt(iceland, 2030, "Geothermal");
    const withEnhanced = generatorAt(iceland, 2030, "Geothermal", [
      geothermalFacility("Enhanced Geothermal"),
    ]);
    const withConventional = generatorAt(iceland, 2030, "Geothermal", [
      geothermalFacility("Geothermal"),
    ]);

    expect(withEnhanced?.buildCost).toBe(baseline?.buildCost);
    expect(withConventional?.buildCost).toBe(baseline?.buildCost);
    expect(baseline?.viableLocationsRemaining).toBe(4);
    expect(withEnhanced?.viableLocationsRemaining).toBe(4);
    expect(withConventional?.viableLocationsRemaining).toBe(3);
  });
});

describe("offshore wind", () => {
  const generatorAt = (
    location: LocationType,
    year: number,
    peakW = 900000000,
  ) =>
    GENERATORS(stateAt(location, year), peakW, [], [], [27]).find(
      (generator) => generator.name === "Offshore Wind",
    );

  it("unlocks after Vindeby only where offshore weather exists", () => {
    expect(generatorAt(newYork, 1991)).toBeUndefined();
    expect(generatorAt(newYork, 2000)).toBeDefined();
    expect(generatorAt(france, 2023)).toBeUndefined();
  });

  it("peaks in cost around 2010 instead of rising monotonically backwards", () => {
    const cost2000 = generatorAt(newYork, 2000)?.buildCost as number;
    const cost2010 = generatorAt(newYork, 2010)?.buildCost as number;
    const cost2023 = generatorAt(newYork, 2023)?.buildCost as number;
    expect(cost2010).toBeGreaterThan(cost2000);
    expect(cost2010).toBeGreaterThan(cost2023);
  });

  it("stops learning at the 2030 outlook instead of undercutting onshore wind", () => {
    expect(generatorAt(newYork, 2100)?.buildCost).toBe(
      generatorAt(newYork, 2030)?.buildCost,
    );
    const offshore = generatorAt(newYork, 2100, 1500000000)?.buildCost;
    const onshore = GENERATORS(stateAt(newYork, 2100), 1500000000, [], []).find(
      (generator) => generator.name === "Wind",
    )?.buildCost;
    expect(offshore).toBeGreaterThan(2 * (onshore as number));
  });
});

describe("pre-2020 batteries", () => {
  it("costs about $2/Wh in 2010 rather than the 2020 price", () => {
    const perWh = (year: number) => {
      const battery = STORAGE(stateAt(france, year), 600000000).find(
        (facility) => facility.name === "Battery",
      )!;
      // Undo the starting-year deflator so years compare in the table's 2023 dollars
      expect(battery.landCost).toBeGreaterThan(0);
      return (
        (battery.buildCost - battery.landCost!) /
        600000000 /
        getCostTableDeflator(year)
      );
    };
    expect(perWh(2010) / perWh(2020)).toBeCloseTo(
      Math.exp((10 / 4.5) * Math.LN2),
      3,
    );
    expect(perWh(2010)).toBeGreaterThan(1.8);
  });
});

describe("airborne wind", () => {
  const generatorAt = (year: number, peakW = 1200000) =>
    GENERATORS(stateAt(france, year), peakW, [], [], [], [11 * 3.6]).find(
      (generator) => generator.name === "Airborne Wind",
    );

  it("stays locked through 2029 and unlocks in 2030", () => {
    expect(generatorAt(2029)).toBeUndefined();
    expect(generatorAt(2030)).toBeDefined();
  });

  it("anchors source-sized construction cost in 2028 and 2035", () => {
    expect(airborneWindCostPerW(2028) * 1200000).toBeCloseTo(8400000, -2);
    const quote = generatorAt(2035)!;
    expect(quote.landCost).toBe(1_056);
    expect(quote.buildCost - quote.landCost!).toBeCloseTo(4920000, -2);
    expect(airborneWindCostPerW(2050)).toBe(airborneWindCostPerW(2035));
  });

  it("grows modular arrays from the 1.2MW anchor to a 500MW cap", () => {
    expect(airborneWindMaxPeakW(2028)).toBe(1200000);
    expect(airborneWindMaxPeakW(2030)).toBe(2400000);
    expect(airborneWindMaxPeakW(2032)).toBe(4800000);
    expect(airborneWindMaxPeakW(2050)).toBe(500000000);
  });
});

describe("biomass", () => {
  it("is available in every location", () => {
    [iceland, france].forEach((location) => {
      expect(
        GENERATORS(stateAt(location, 1980), 10000000, [], []).some(
          (generator) => generator.name === "Biomass",
        ),
      ).toBe(true);
    });
  });
});

describe("weather resilience defaults", () => {
  const dallas: LocationType = {
    id: "Dallas",
    name: "Dallas, TX",
    lat: 32.7767,
    long: -96.797,
    region: "North America",
    country: "United States",
  };
  const quotes = (location: LocationType) =>
    GENERATORS(stateAt(location, 2024), 100000000, [], []);

  it("winterizes gas by default in cold climates only", () => {
    const icelandGas = quotes(iceland).filter((g) => g.fuel === "Natural Gas");
    const texasGas = quotes(dallas).filter((g) => g.fuel === "Natural Gas");
    expect(icelandGas.length).toBeGreaterThan(0);
    icelandGas.forEach((g) => {
      expect(g.resilience).toEqual({
        coldWeatherPackage: true,
        designMinTempC: -30,
      });
      expect(g.resilienceExtraBuildCost).toBeGreaterThan(0);
    });
    texasGas.forEach((g) => {
      expect(g.resilience).toEqual({
        coldWeatherPackage: false,
        designMinTempC: -8,
      });
      expect(g.resilienceExtraBuildCost).toBeUndefined();
    });
    // Both gas cycles have the same capacity-based targeted protection price.
    const [iceGas] = icelandGas;
    const extra = iceGas.resilienceExtraBuildCost as number;
    expect(extra).toBe(icelandGas[1].resilienceExtraBuildCost);
    expect(extra).toBeGreaterThan(0);
  });

  it("offers solar trackers unselected by default", () => {
    const solar = quotes(dallas).filter((g) => g.fuel === "Sun");
    expect(solar.length).toBeGreaterThan(0);
    solar.forEach((g) => {
      expect(g.resilience).toEqual({
        solarTrackers: false,
      });
      expect(g.resilienceExtraBuildCost).toBeUndefined();
    });
  });
});
