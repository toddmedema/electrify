import { modScenario } from "../mods/ModScenario";
import { modPackage } from "../testing/ModFixtures";
import {
  LocationType,
  ScenarioFacilityType,
  ScenarioType,
  TickPresentFutureType,
} from "../Types";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { getSimLocation, loadSimData } from "../testing/SimData";
import { getScenarioLocation } from "./Locations";
import { getStartingCustomers } from "../data/LocationProfiles";
import { reliabilityThreshold } from "./ObjectiveRules";
import { regionalStartingFleet } from "./RegionalStartingFleet";
import { resolveStartingHydroSites } from "../data/HydroSites";
import {
  coopSeatScenario,
  forecastCoopYearOne,
  forecastCustomGameYearOne,
  firstYearRequirement,
  meetsFirstYearRequirement,
  summarizeYearOneOutlook,
} from "./CustomGameForecast";

function tick(demandW: number, supplyW: number): TickPresentFutureType {
  return { demandW, supplyW } as TickPresentFutureType;
}

describe("summarizeYearOneOutlook", () => {
  it("reports surplus annual generation with no shortfall", () => {
    expect(summarizeYearOneOutlook([tick(100, 300), tick(200, 600)])).toEqual({
      demandServed: 3,
      worstShortfallW: 0,
    });
  });

  it("combines annual coverage with the worst instantaneous deficit", () => {
    expect(
      summarizeYearOneOutlook([tick(100, 80), tick(200, 150), tick(100, 120)]),
    ).toEqual({ demandServed: 0.875, worstShortfallW: 50 });
  });

  it("keeps an instantaneous shortfall even with an annual surplus", () => {
    expect(summarizeYearOneOutlook([tick(100, 50), tick(100, 550)])).toEqual({
      demandServed: 3,
      worstShortfallW: 50,
    });
  });

  it("handles an empty forecast without inventing a shortfall", () => {
    expect(summarizeYearOneOutlook([])).toEqual({
      demandServed: 1,
      worstShortfallW: 0,
    });
  });

  it("treats sub-watt forecast noise as covered", () => {
    expect(summarizeYearOneOutlook([tick(100, 99.5)])).toEqual({
      demandServed: 0.995,
      worstShortfallW: 0,
    });
  });
});

describe("firstYearRequirement", () => {
  it("uses the difficulty's reliability bar, so a harder game demands a better first year", () => {
    for (const difficulty of [
      "Intern",
      "Employee",
      "Manager",
      "VP",
      "CEO",
    ] as const) {
      expect(firstYearRequirement(difficulty)).toBe(
        reliabilityThreshold(difficulty),
      );
    }
  });

  it("counts a forecast that meets the share, and no more than that", () => {
    const outlook = { demandServed: 0.96, worstShortfallW: 0 };
    expect(meetsFirstYearRequirement(outlook, "Employee")).toBe(true);
    expect(meetsFirstYearRequirement(outlook, "Manager")).toBe(false);
  });

  it("treats a forecast exactly at the bar as meeting it", () => {
    expect(
      meetsFirstYearRequirement(
        { demandServed: firstYearRequirement("CEO"), worstShortfallW: 0 },
        "CEO",
      ),
    ).toBe(true);
  });
});

describe("coopSeatScenario", () => {
  const sf = getScenarioLocation(DEFAULT_CUSTOM_SCENARIO)!;
  const sacramento = getSimLocation("Sacramento")!;

  it("returns the host's shared setup untouched", () => {
    const scenario = { ...DEFAULT_CUSTOM_SCENARIO };
    expect(coopSeatScenario(scenario, sf, 0, new Set(), 0)).toBe(scenario);
    // A seat whose city is the anchor also plays the shared setup itself.
    expect(coopSeatScenario(scenario, sf, 1, new Set(), 0)).toBe(scenario);
  });

  it("re-points a guest at its own city with the anchor's customers", () => {
    const scenario = { ...DEFAULT_CUSTOM_SCENARIO };
    const guest = coopSeatScenario(scenario, sacramento, 1, new Set(), 0);
    expect(guest.locationId).toBe(sacramento.id);
    expect(guest.location).toBe(sacramento);
    expect(guest.startingCustomers).toBe(1_000_000);
    expect(guest.startingInterties).toEqual([]);
    // A manual fleet is the host's own fleet, unchanged.
    expect(guest.facilities).toBe(scenario.facilities);
  });

  it("keeps a guest's demand at the anchor's scale when the setup names no customers", () => {
    const europe = {
      ...sf,
      id: "Berlin",
      name: "Berlin",
      region: "Europe",
    } as LocationType;
    const scenario = {
      ...DEFAULT_CUSTOM_SCENARIO,
      startingCustomers: undefined,
    };
    const guest = coopSeatScenario(scenario, europe, 1, new Set(), 0);
    // The anchor's region sets the scale; the guest's own region does not.
    expect(guest.startingCustomers).toBe(getStartingCustomers(sf));
    expect(guest.startingCustomers).not.toBe(getStartingCustomers(europe));
  });

  it("keeps a regional blend off a dam another seat already takes", () => {
    const anchor: ScenarioType = {
      ...DEFAULT_CUSTOM_SCENARIO,
      startingFleetSource: "regional",
      facilities: [
        { name: "Hydro", fuel: "Hydro", peakW: 350_000_000 },
      ] as ScenarioFacilityType[],
    };
    // Both cities' researched inventories list the same California dams.
    const claimed = new Set(
      resolveStartingHydroSites(sf, anchor.facilities).filter(
        (id): id is string => !!id,
      ),
    );
    expect(claimed).toEqual(new Set(["edward-c-hyatt-us"]));

    const capacityW = anchor.facilities.reduce(
      (total, plant) => total + (plant.peakW ?? 0),
      0,
    );
    const fresh = regionalStartingFleet(
      sacramento,
      anchor.startingYear,
      capacityW,
      "custom",
    );
    // Without the claim the guest would take a dam the host's seat already has.
    expect(
      fresh.some((plant) => plant.hydroSiteId === "edward-c-hyatt-us"),
    ).toBe(true);

    const guest = coopSeatScenario(anchor, sacramento, 1, claimed, capacityW);
    expect(guest.facilities.some((plant) => plant.fuel === "Hydro")).toBe(true);
    expect(
      guest.facilities.every(
        (plant) => plant.hydroSiteId !== "edward-c-hyatt-us",
      ),
    ).toBe(true);
  });
});

describe("forecastCoopYearOne", () => {
  const sf = getScenarioLocation(DEFAULT_CUSTOM_SCENARIO)!;
  const sacramento = getSimLocation("Sacramento")!;

  it("uses inherited Hydro sites for a shared mod forecast", () => {
    const location = getSimLocation("Lusaka")!;
    loadSimData(location);
    const scenario = modScenario(
      modPackage({
        baseScenarioId: 114,
        scenario: {
          startingFleet: [
            { name: "Hydro", peakMW: 100, hydroSiteId: "victoria-falls-zmb" },
          ],
        },
      }),
      undefined,
      "Employee",
      500e6,
    );
    const expected = forecastCustomGameYearOne(scenario, "Employee", 42);
    expect(forecastCoopYearOne(scenario, "Employee", 42, [location])).toEqual([
      expected,
    ]);
  });

  it("sizes guest blends with the host battery's discharge power", () => {
    loadSimData(sf);
    loadSimData(sacramento);
    const scenario: ScenarioType = {
      ...DEFAULT_CUSTOM_SCENARIO,
      startingYear: 2030,
      startingFleetSource: "regional",
      facilities: [
        { name: "Hydro", peakW: 350e6 },
        { name: "Battery", peakWh: 1e9 },
      ],
    };
    const guest = {
      ...scenario,
      locationId: sacramento.id,
      location: sacramento,
      startingInterties: [],
      facilities: regionalStartingFleet(
        sacramento,
        2030,
        600e6,
        "custom",
        new Set(["edward-c-hyatt-us"]),
      ),
    };
    expect(
      forecastCoopYearOne(scenario, "Intern", 1234, [sf, sacramento])[1],
    ).toEqual(forecastCustomGameYearOne(guest, "Intern", 1234));
  });

  it("forecasts each seat for the game it will play, the host playing the shared setup", () => {
    loadSimData(sf);
    loadSimData(sacramento);
    const scenario = {
      ...DEFAULT_CUSTOM_SCENARIO,
      facilities: [
        { name: "Natural Gas Peaker", peakW: 500_000_000 },
      ] as ScenarioFacilityType[],
    };
    const [host, guest] = forecastCoopYearOne(scenario, "Intern", 1234, [
      sf,
      sacramento,
    ]);

    // The host's seat is the shared setup itself.
    expect(host).toEqual(forecastCustomGameYearOne(scenario, "Intern", 1234));

    // The guest plays the same setup in its own city, with the anchor's customers and
    // no interties a fresh regional grid cannot have.
    const guestScenario = {
      ...scenario,
      locationId: sacramento.id,
      location: sacramento,
      startingCustomers: scenario.startingCustomers,
      startingInterties: [],
    };
    expect(guest).toEqual(
      forecastCustomGameYearOne(guestScenario, "Intern", 1234),
    );
    // A single 500 MW peaker cannot hold a million customers through Sacramento's summer.
    expect(guest.worstShortfallW).toBeGreaterThan(0);
  });

  it("builds a regional blend from each guest's own grid", () => {
    loadSimData(sf);
    loadSimData(sacramento);
    const scenario: ScenarioType = {
      ...DEFAULT_CUSTOM_SCENARIO,
      startingFleetSource: "regional",
      facilities: [
        { name: "Natural Gas Peaker", peakW: 500_000_000 },
      ] as ScenarioFacilityType[],
    };
    const [host, guest] = forecastCoopYearOne(scenario, "Intern", 1234, [
      sf,
      sacramento,
    ]);
    expect(host).toEqual(forecastCustomGameYearOne(scenario, "Intern", 1234));

    const guestScenario = {
      ...scenario,
      locationId: sacramento.id,
      location: sacramento,
      startingCustomers: scenario.startingCustomers,
      startingInterties: [],
    };
    const capacityW = scenario.facilities.reduce(
      (total: number, plant: ScenarioFacilityType) =>
        total + (plant.peakW ?? 0),
      0,
    );
    const expected: ScenarioFacilityType[] = regionalStartingFleet(
      sacramento,
      scenario.startingYear,
      capacityW,
      "custom",
    );
    expect(guest).toEqual(
      forecastCustomGameYearOne(
        { ...guestScenario, facilities: expected },
        "Intern",
        1234,
      ),
    );
    expect(guest.demandServed).toBeGreaterThan(0);
  });
});

describe("forecastCustomGameYearOne", () => {
  it("uses the production forecast so dependable generation improves an empty fleet", () => {
    loadSimData(getScenarioLocation(DEFAULT_CUSTOM_SCENARIO)!);
    const empty = forecastCustomGameYearOne(
      { ...DEFAULT_CUSTOM_SCENARIO, facilities: [] },
      "Intern",
      1234,
    );
    const supplied = forecastCustomGameYearOne(
      {
        ...DEFAULT_CUSTOM_SCENARIO,
        facilities: [{ name: "Natural Gas Peaker", peakW: 2_000_000_000 }],
      },
      "Intern",
      1234,
    );

    expect(empty.demandServed).toBe(0);
    expect(empty.worstShortfallW).toBeGreaterThan(0);
    expect(supplied.demandServed).toBeGreaterThan(3);
    expect(supplied.worstShortfallW).toBeLessThan(empty.worstShortfallW);
  });
});
