import { DIFFICULTY_IDS, LOCATIONS } from "../Constants";
import {
  EMPTY_HISTORY,
  getDateFromMinute,
  MINUTES_PER_MONTH,
} from "../helpers/DateTime";
import { StorySnapshotType } from "../Types";
import {
  combineStoryEffects,
  CARBON_FEE_BALANCE,
  END_OF_ERA_BALANCE,
  HEATWAVE_DROUGHT_BALANCE,
  HURRICANE_BALANCE,
  PARADISE_BALANCE,
  RENEWABLES_BALANCE,
  resolveStoryAtDate,
  upcomingStoryPhases,
  validateStoryDifficultyMonotonicity,
} from "./WorldEvents";
import { DifficultyType } from "../Types";
import { SCENARIO_PREPARATION_MONTHS } from "./ScenarioPreparation";
import { OFFICIAL_SCENARIO_RULES } from "./OfficialScenarioRules";
import { getScenario } from "./Scenarios";
import type { RuleEvent, ScenarioRuleDefinitions } from "./ScenarioRules";
import { compileScenarioRules, scenarioRules } from "../helpers/ScenarioRules";

const EMPTY_SNAPSHOT: StorySnapshotType = {
  deliveredWhByFuel12m: {},
  demandWh12m: 0,
  unservedWh12m: 0,
  netIncome12m: 0,
  peakDemandW12m: 0,
  firmPeakW: 0,
  storagePeakW: 0,
  storagePeakWh: 0,
  facilities: [],
};

const definition: ScenarioRuleDefinitions = {
  objectives: [],
  events: [
    { id: "warning", title: "Warning", message: "Warning", startMonth: 3 },
    {
      id: "onset",
      title: "Prices change",
      message: "Prices change.",
      startMonth: { from: 5, to: 9 },
      durationMonths: 3,
      preview: "Prices will change.",
      effects: {
        demandMultiplier: 1.1,
        fuelPriceMultipliers: { "Natural Gas": 0.75 },
        outputMultipliersBySelector: [
          {
            target: {
              selector: "seededOperatingCapacityShare",
              targetCapacityShare: 0.5,
            },
            outputMultiplier: 0.5,
          },
        ],
      },
    },
  ],
};
const compile = (seed = 12345, events = definition.events!) =>
  compileScenarioRules(
    { ...definition, events },
    {
      namespace: { kind: "official", scenarioId: 103, arcId: "test-arc" },
      difficulty: "Manager",
      seed,
      startingYear: 2006,
      durationMonths: 24,
      startingPeakW: 300,
      startingAssetIds: [],
    },
  );
const onsetMonth = (seed = 12345) =>
  compile(seed).events.find((event) => event.id === "onset")!.startMonth;
const scheduledMonth = (scenarioId: number, phaseId: string, seed = 12345) =>
  scenarioRules(getScenario(scenarioId), {
    difficulty: "Manager",
    seed,
  })!.events.find((event) => event.id === phaseId)!.startMonth -
  (SCENARIO_PREPARATION_MONTHS[scenarioId] ?? 0);
const fixtureContext = (month: number, rules = compile()) => ({
  ...context(month, 103, rules.seed),
  rules,
  snapshot: {
    ...EMPTY_SNAPSHOT,
    facilities: [
      {
        id: 1,
        name: "Coal",
        fuel: "Coal" as const,
        ageYears: 10,
        peakW: 100,
        operational: true,
      },
      {
        id: 2,
        name: "Gas",
        fuel: "Natural Gas" as const,
        ageYears: 10,
        peakW: 100,
        operational: true,
      },
      {
        id: 3,
        name: "Wind",
        fuel: "Wind" as const,
        ageYears: 10,
        peakW: 100,
        operational: true,
      },
    ],
  },
});

function context(month: number, scenarioId = 103, seed = 12345) {
  return {
    seed,
    scenarioId,
    difficulty: "Manager" as const,
    date: getDateFromMinute(
      (month + (SCENARIO_PREPARATION_MONTHS[scenarioId] || 0)) *
        MINUTES_PER_MONTH,
      2006,
    ),
    location: LOCATIONS.PIT,
    snapshot: EMPTY_SNAPSHOT,
  };
}

describe("deterministic story schedules", () => {
  it("resolves fixed months relative to the scenario start", () => {
    const result = resolveStoryAtDate(fixtureContext(2));
    expect(result.occurrences.map((event) => event.key)).toEqual([
      "story:103:test-arc:warning",
    ]);
  });

  it("keeps seeded timing and target attributes stable for a seed", () => {
    const month = onsetMonth();
    const first = resolveStoryAtDate(fixtureContext(month));
    const second = resolveStoryAtDate(fixtureContext(month));
    expect(first).toEqual(second);
    expect(first.occurrences[0].attributes.selectedFacilityIds).toHaveLength(2);
    expect(month).toBeGreaterThanOrEqual(4);
    expect(month).toBeLessThanOrEqual(8);
  });

  it("varies a seeded schedule across a seed sample", () => {
    const months = new Set(
      Array.from({ length: 20 }, (_, seed) => onsetMonth(seed + 1)),
    );
    expect(months.size).toBeGreaterThan(1);
  });

  it("is independent of definition order", () => {
    const other: RuleEvent = {
      id: "unrelated",
      title: "Other",
      message: "Other",
      startMonth: { from: 2, to: 21 },
      preview: "Another change will arrive.",
    };
    const events = [...definition.events!, other];
    const month = onsetMonth();
    const expected = resolveStoryAtDate(
      fixtureContext(month, compile(12345, events)),
    );
    const reordered = resolveStoryAtDate(
      fixtureContext(month, compile(12345, [...events].reverse())),
    );
    expect(reordered).toEqual(expected);
  });

  it("scopes authored rules to their scenario and explicitly selected custom arcs", () => {
    expect(
      resolveStoryAtDate(context(48, 103)).effects.fuelPriceMultipliers,
    ).toEqual({ "Natural Gas": 0.75 });
    const otherScenario = resolveStoryAtDate(context(48, 100));
    expect(
      otherScenario.occurrences.some((event) =>
        event.key.startsWith("story:103:"),
      ),
    ).toBe(false);
    expect(otherScenario.effects.fuelPriceMultipliers).toBeUndefined();
    expect(resolveStoryAtDate(context(48, 999)).occurrences).toEqual([]);
  });

  it("returns the same scheduled effect throughout its forecast window", () => {
    const month = onsetMonth();
    expect(resolveStoryAtDate(fixtureContext(month)).effects).toEqual(
      resolveStoryAtDate(fixtureContext(month + 2)).effects,
    );
    expect(resolveStoryAtDate(fixtureContext(month + 3)).effects).toEqual({});
  });
});

describe("story effect composition", () => {
  it("multiplies multipliers, adds temperature offsets and preserves one override", () => {
    expect(
      combineStoryEffects([
        {
          effects: {
            demandMultiplier: 1.2,
            temperatureOffsetC: -4,
            fuelPriceMultipliers: { "Natural Gas": 0.75 },
            carbonFeePerKgCO2e: 0.1,
            operatingExpensePerMonth: 1000,
          },
        },
        {
          effects: {
            demandMultiplier: 1.1,
            temperatureOffsetC: 2,
            fuelPriceMultipliers: { "Natural Gas": 1.8 },
            carbonFeePerKgCO2e: 0.1,
            operatingExpensePerMonth: 2500,
          },
        },
      ]),
    ).toEqual({
      demandMultiplier: 1.32,
      temperatureOffsetC: -2,
      fuelPriceMultipliers: { "Natural Gas": 1.35 },
      carbonFeePerKgCO2e: 0.1,
      operatingExpensePerMonth: 3500,
    });
  });

  it("rejects overlapping carbon-fee overrides", () => {
    expect(() =>
      combineStoryEffects([
        { effects: { carbonFeePerKgCO2e: 0.08 } },
        { effects: { carbonFeePerKgCO2e: 0.1 } },
      ]),
    ).toThrow(/overlapping story carbon-fee/i);
  });

  it("preserves a complete hydro-inflow cutoff when effects are combined", () => {
    expect(
      combineStoryEffects([
        { effects: { hydroRunoffMultiplier: 0 } },
        { effects: { hydroRunoffMultiplier: 0.5 } },
      ]).hydroRunoffMultiplier,
    ).toBe(0);
  });
});

describe("The Shale Boom pilot arc", () => {
  const shaleContext = (
    month: number,
    difficulty: DifficultyType = "Manager",
  ) => ({
    ...context(month),
    difficulty,
  });

  it("uses the authored fixed schedule and stacks the freeze price once", () => {
    expect(
      resolveStoryAtDate(shaleContext(12)).occurrences.map(
        (event) => event.key,
      ),
    ).toEqual(["story:103:shale-boom:regional-glut-warning"]);
    expect(resolveStoryAtDate(shaleContext(48)).effects).toMatchObject({
      fuelPriceMultipliers: { "Natural Gas": 0.75 },
    });

    const freeze = resolveStoryAtDate(shaleContext(96));
    expect(freeze.occurrences[0]).toMatchObject({
      key: "story:103:shale-boom:freeze",
      importance: "CRITICAL",
      attributes: {
        effectiveGasPriceMultiplier: 1.35,
        freezeGasOutput: 0.7,
      },
    });
    expect(freeze.effects).toMatchObject({
      fuelPriceMultipliers: { "Natural Gas": 1.35 },
      facilityOutputMultipliersByFuel: { "Natural Gas": 0.7 },
    });
    expect(resolveStoryAtDate(shaleContext(99)).effects).toEqual({
      demandMultiplier: 1,
      temperatureOffsetC: 0,
      fuelPriceMultipliers: { "Natural Gas": 0.75 },
    });
    expect(resolveStoryAtDate(shaleContext(122)).effects).toEqual({});
  });

  it("shows future phases without treating upcoming rows as active effects", () => {
    const upcoming = upcomingStoryPhases(shaleContext(47));
    expect(upcoming.map((phase) => phase.key)).toEqual([
      "story:103:shale-boom:regional-glut",
      "story:103:shale-boom:freeze",
      "story:103:shale-boom:freeze-recovery",
      "story:103:shale-boom:normalization",
    ]);
    expect(upcoming.map(({ title, message }) => ({ title, message }))).toEqual([
      {
        title: "Gas prices falling",
        message: "A regional shale glut will lower local gas prices.",
      },
      {
        title: "Winter freeze approaching",
        message: "Gas costs will spike and gas plants will produce less.",
      },
      {
        title: "Gas output recovering",
        message:
          "Plant limits will lift and lower boom-era prices will return.",
      },
      {
        title: "Gas boom ending",
        message: "Natural gas prices will return to normal.",
      },
    ]);
    expect(resolveStoryAtDate(shaleContext(47)).effects).toEqual({});
  });

  it("omits warning-only phases from upcoming events in every scenario", () => {
    const warningIds = new Set([
      "published-ratchet",
      "manufacturing-warning",
      "clean-tech-load-warning",
      "aging-warning",
      "compliance-warning",
      "regional-glut-warning",
      "freeze-warning",
      "outlook",
      "visitor-warning",
      "cargo-warning",
      "seasonal-warning",
      "advance-warning",
      "contingency-review",
      "readiness",
      "restored",
      "maintenance-backlog",
      "poor-rains-forecast",
      "summer-outlook",
    ]);

    OFFICIAL_SCENARIO_RULES.forEach((arc) => {
      const upcomingIds = upcomingStoryPhases(context(0, arc.scenarioId)).map(
        (phase) => phase.key.split(":").at(-1),
      );
      expect(upcomingIds.filter((id) => id && warningIds.has(id))).toEqual([]);
    });
  });
});

describe("authored upcoming-event previews", () => {
  it.each(
    OFFICIAL_SCENARIO_RULES.filter((arc) => arc.scenarioId !== 111).map(
      (arc) => [arc.arcId, arc] as const,
    ),
  )("%s hides exact outcomes in native forecasts", (_id, arc) => {
    const difficulties: DifficultyType[] = [
      "Intern",
      "Employee",
      "Manager",
      "VP",
      "CEO",
    ];
    for (const difficulty of difficulties) {
      const start = {
        ...context(0, arc.scenarioId),
        difficulty,
      };
      const events = upcomingStoryPhases(start);
      for (const event of events) {
        expect(`${event.title} ${event.message}`).not.toMatch(/[\d%$]/);
        expect(event.startsMinute).toBeGreaterThan(start.date.minute);
      }
      // Current results and plant names cannot stand in for a future event's outcome.
      const withResults = upcomingStoryPhases({
        ...start,
        snapshot: {
          ...EMPTY_SNAPSHOT,
          deliveredWhByFuel12m: { Coal: 80, "Natural Gas": 10 },
          demandWh12m: 100,
          unservedWh12m: 30,
          netIncome12m: -100,
          facilities: [
            {
              id: 1,
              name: "Current coal plant",
              fuel: "Coal",
              ageYears: 40,
              peakW: 100,
              operational: true,
            },
          ],
        },
      });
      expect(
        withResults.map(({ key, title, message }) => ({
          key,
          title,
          message,
        })),
      ).toEqual(
        events.map(({ key, title, message }) => ({ key, title, message })),
      );
      const hiddenIds = (arc.definitions.events ?? [])
        .filter(
          (event) =>
            event.visibility === "surprise" ||
            arc.presentation[event.id]?.hidePreview ||
            !event.preview,
        )
        .map((event) => event.id);
      expect(
        events.filter((event) =>
          hiddenIds.some((id) => event.key.endsWith(`:${id}`)),
        ),
      ).toEqual([]);
      const previews = (arc.definitions.events ?? []).flatMap((event) =>
        event.preview
          ? [
              {
                title: arc.presentation[event.id]?.previewTitle ?? event.title,
                message: event.preview,
              },
            ]
          : [],
      );
      for (const preview of previews) {
        // Also review the opening phase, which may already be active at month zero.
        expect(`${preview.title} ${preview.message}`).not.toMatch(/[\d%$]/);
      }
    }
  });

  it("keeps load-shedding forecasts vague and exact reductions in live history", () => {
    const start = { ...context(0, 113), difficulty: "Employee" as const };
    const forecasts = upcomingStoryPhases(start);
    expect(forecasts.map((event) => event.message)).toEqual([
      "Coal output will decrease.",
      ...Array(3).fill("Coal output will decrease further."),
    ]);
    const live = resolveStoryAtDate({
      ...start,
      date: context(12, 113).date,
    }).occurrences[0];
    expect(live.title).toBe("Breakdowns outpace repairs");
    expect(live.message).toBe("Coal output is down to 67%.");
    expect(live.effects).toMatchObject({
      facilityOutputMultipliersByFuel: { Coal: 0.67 },
      operatingCostMultipliersByFuel: { Coal: 1.08 },
      fuelPriceMultipliers: { Oil: 1.1 },
    });
    expect(
      upcomingStoryPhases({ ...start, date: context(12, 113).date }),
    ).toHaveLength(3);
  });

  it("previews the single major wildfire transmission restriction", () => {
    const upcoming = upcomingStoryPhases(context(0, 111));
    expect(upcoming).toHaveLength(1);
    expect(upcoming[0].key).toBe("story:111:wildfire-intertie:outage");
    expect(upcoming[0].message).toBe(
      "The northern intertie will be limited to 4 MW through February.",
    );
  });
});

describe("Texas Deep Freeze", () => {
  it("retains cold losses after recording onset and resolving the same month again", () => {
    const initial = resolveStoryAtDate(context(49, 107));
    const repeated = resolveStoryAtDate({
      ...context(49, 107),
      occurrences: initial.occurrences,
    });
    expect(repeated.effects).toEqual(initial.effects);
    expect(
      repeated.effects.winterizationOutputMultipliersByFuel?.["Natural Gas"],
    ).toBe(0.62);
  });

  it("starts only in February 2021 and expires completely in March", () => {
    const january = resolveStoryAtDate(context(48, 107));
    const february = resolveStoryAtDate(context(49, 107));
    const march = resolveStoryAtDate(context(50, 107));

    expect(january.effects).toEqual({});
    expect(february.occurrences[0]).toMatchObject({
      key: "story:107:texas-deep-freeze:uri",
      importance: "CRITICAL",
    });
    expect(february.effects).toEqual({
      temperatureOffsetC: -20,
      demandMultiplier: 1.27,
      fuelPriceMultipliers: { "Natural Gas": 2.8 },
      winterizationOutputMultipliersByFuel: {
        "Natural Gas": 0.62,
        Coal: 0.73,
        Uranium: 0.77,
        Wind: 0.44,
      },
    });
    expect(march.effects).toEqual({});
    expect(march.occurrences[0]).toMatchObject({
      key: "story:107:texas-deep-freeze:thaw",
    });
    expect(resolveStoryAtDate(context(49, 0)).effects).toEqual({});
    expect(resolveStoryAtDate(context(49, 999)).effects).toEqual({});
  });

  it("keeps the future thaw neutral, then reports the recorded outcome", () => {
    const thawUpcoming = upcomingStoryPhases(context(0, 107)).find((phase) =>
      phase.key.endsWith(":thaw"),
    )!;
    expect(thawUpcoming.message).toMatch(/normal plant output/i);
    expect(thawUpcoming.message).not.toMatch(/supplied|recovery|blackout/i);

    const period = {
      deliveredWhByFuel: {},
      demandWh: 1,
      netIncome: 0,
      peakDemandW: 1,
    };
    const success = resolveStoryAtDate({
      ...context(50, 107),
      periodSnapshots: { 1: { ...period, unservedWh: 0 } },
    }).occurrences[0];
    const deficit = resolveStoryAtDate({
      ...context(50, 107),
      periodSnapshots: { 1: { ...period, unservedWh: 1 } },
    }).occurrences[0];
    expect(success.message).toMatch(/every customer supplied/i);
    expect(deficit.message).toMatch(/recovery/i);
  });

  it("does not claim local load shed before the simulation records a deficit", () => {
    const uri = resolveStoryAtDate(context(49, 107)).occurrences[0];
    expect(uri.message).toMatch(/power supplies across Texas/i);
    expect(uri.message).not.toMatch(/load shed|ERCOT/i);
  });
});

describe("generation and storage reliability scenarios", () => {
  it("progressively reduces hydro and nuclear output through the heatwave", () => {
    const june = resolveStoryAtDate(context(29, 108));
    const july = resolveStoryAtDate(context(30, 108));
    const august = resolveStoryAtDate(context(31, 108));

    expect(june.effects).toMatchObject({
      demandMultiplier: 1.08,
      hydroRunoffMultiplier: 0.6,
      facilityOutputMultipliersByFuel: { Hydro: 0.8, Uranium: 0.9 },
    });
    expect(july.effects.hydroRunoffMultiplier).toBe(0.4);
    expect(august.effects).toMatchObject({
      demandMultiplier: 1.16,
      hydroRunoffMultiplier: 0.22,
      facilityOutputMultipliersByFuel: { Hydro: 0.5, Uranium: 0.62 },
    });
    expect(resolveStoryAtDate(context(32, 108)).effects).toEqual({});
    expect(HEATWAVE_DROUGHT_BALANCE.Intern.demandMultipliers[2]).toBeLessThan(
      HEATWAVE_DROUGHT_BALANCE.CEO.demandMultipliers[2],
    );
  });

  it("shows both preparation events from day one without forecasting the shutdown", () => {
    const opening = {
      ...context(0, 110, 77),
      date: getDateFromMinute(0, getScenario(110).startingYear),
    };
    const events = upcomingStoryPhases(opening);
    expect(events.map(({ title }) => title)).toEqual([
      "Backup-power review",
      "Reliability warning",
    ]);
    expect(events[0].message).toMatch(/peak demand/i);
    expect(events[1].message).toMatch(/reactor/i);
    for (const event of events) {
      const date = getDateFromMinute(
        event.startsMinute,
        getScenario(110).startingYear,
      );
      expect(date.monthsElapsed).toBeLessThan(
        SCENARIO_PREPARATION_MONTHS[110] + 30,
      );
      expect(
        resolveStoryAtDate({ ...opening, date }).occurrences,
      ).toMatchObject([{ key: event.key }]);
    }
    expect(upcomingStoryPhases(context(29, 110, 77))).toEqual([]);
  });

  it("keeps the seeded nuclear trip hidden and targets a paused unit at onset", () => {
    const snapshot: StorySnapshotType = {
      ...EMPTY_SNAPSHOT,
      facilities: [
        {
          id: 7,
          name: "Grand Nuclear Unit",
          startingAssetId: "scenario-110-grand-nuclear-unit",
          fuel: "Uranium",
          ageYears: 22,
          peakW: 500_000_000,
          // Pausing the reactor must not let it escape a mechanical shutdown and resume later.
          operational: false,
        },
      ],
    };
    const before = { ...context(0, 110, 77), snapshot };
    expect(
      upcomingStoryPhases(before).some((phase) => phase.key.endsWith(":trip")),
    ).toBe(false);
    const month = scheduledMonth(110, "trip", 77);
    expect(month).toBeGreaterThanOrEqual(30);
    expect(month).toBeLessThanOrEqual(36);
    const trip = resolveStoryAtDate({
      ...context(month, 110, 77),
      snapshot,
    }).occurrences[0];
    expect(trip.forecastable).toBe(false);
    expect(trip.effects.facilityOutputMultipliersById).toEqual({ "7": 0 });
    expect(trip.attributes.selectedFacilityNames).toEqual([
      "Grand Nuclear Unit",
    ]);
  });
});

describe("wildfire intertie emergency", () => {
  it("limits only the northern route for exactly the two emergency months", () => {
    const start = resolveStoryAtDate(context(12, 111));
    expect(start.occurrences[0]).toMatchObject({
      key: "story:111:wildfire-intertie:outage",
      importance: "CRITICAL",
      effects: {
        transmissionCapacityLimitsWByCorridor: { "california-north": 4e6 },
      },
    });
    expect(start.effects.demandMultiplier ?? 1).toBe(1);
    expect(start.effects.facilityOutputMultipliersById).toBeUndefined();
    expect(start.effects.operatingExpensePerMonth).toBeUndefined();
    expect(resolveStoryAtDate(context(13, 111)).effects).toEqual(start.effects);
    expect(resolveStoryAtDate(context(14, 111)).effects).toEqual({});
    expect(resolveStoryAtDate(context(12, 999)).active).toEqual([]);
    expect(resolveStoryAtDate(context(12, 0)).active).toEqual([]);
  });
  it("announces restoration exactly once at the end of the outage", () => {
    expect(resolveStoryAtDate(context(14, 111)).occurrences[0]).toMatchObject({
      key: "story:111:wildfire-intertie:restored",
      message: "The northern intertie is back at full capacity.",
    });
    expect(resolveStoryAtDate(context(15, 111)).occurrences).toEqual([]);
  });
});

describe("remaining scored story arcs", () => {
  it("keeps the carbon-fee increase as the only timeline event", () => {
    const start = context(0, 100);
    const upcoming = upcomingStoryPhases(start);
    expect(upcoming.map((phase) => phase.key)).toEqual([
      "story:100:carbon-fee-ratchet:ratchet-onset",
    ]);
    expect(resolveStoryAtDate(context(47, 100)).effects).toEqual({});
    expect(resolveStoryAtDate(context(48, 100)).effects).toMatchObject({
      carbonFeePerKgCO2e: CARBON_FEE_BALANCE.Manager / 1000,
    });
    expect(resolveStoryAtDate(context(84, 100)).occurrences).toEqual([]);
    expect(resolveStoryAtDate(context(143, 100)).effects).toMatchObject({
      carbonFeePerKgCO2e: CARBON_FEE_BALANCE.Manager / 1000,
    });
  });

  it("checks in exact Manager reference values and monotonic scaling", () => {
    expect(CARBON_FEE_BALANCE.Manager).toBe(100);
    expect(PARADISE_BALANCE.Manager).toEqual({
      visitorDemand: 1.06,
      oilShock: 1.45,
    });
    expect(RENEWABLES_BALANCE.Manager).toEqual({
      bridgeGasBuildCost: 1,
      solarBuildCost: 0.75,
      windBuildCost: 0.9,
      demandLoad: 1.08,
    });
    expect(HURRICANE_BALANCE.Manager).toEqual({
      severity: "Major",
      targetCapacityShare: 0.3,
      outputMultiplier: 0.6,
      durationMonths: 4,
      oilMultiplier: 1.4,
    });
    expect(END_OF_ERA_BALANCE.Manager).toEqual({
      oldCoalOutput: 0.85,
      coalOM: 1.2,
      complianceCoalOutput: 0.75,
    });
    expect(validateStoryDifficultyMonotonicity()).toEqual([]);
  });

  it("applies each fixed Manager effect at its exact boundary", () => {
    expect(resolveStoryAtDate(context(48, 100)).effects).toMatchObject({
      carbonFeePerKgCO2e: 0.1,
    });
    expect(resolveStoryAtDate(context(28, 105)).effects).toMatchObject({
      demandMultiplier: 1.06,
    });
    expect(resolveStoryAtDate(context(84, 101)).effects).toMatchObject({
      buildCostMultipliersByFuel: { Sun: 0.75, Wind: 0.9 },
    });
    expect(resolveStoryAtDate(context(180, 102)).effects).toMatchObject({
      operatingCostMultipliersByFuel: { Coal: 1.2 },
      facilityOutputMultipliersByFuel: { Coal: 0.75 },
    });
  });

  it("selects hurricane capacity stably rather than depending on fleet order", () => {
    const snapshot: StorySnapshotType = {
      ...EMPTY_SNAPSHOT,
      facilities: [
        {
          id: 10,
          name: "Oil A",
          fuel: "Oil",
          ageYears: 10,
          peakW: 100,
          operational: true,
        },
        {
          id: 11,
          name: "Gas B",
          fuel: "Natural Gas",
          ageYears: 10,
          peakW: 300,
          operational: true,
        },
        {
          id: 12,
          name: "Storage",
          ageYears: 1,
          peakW: 1000,
          operational: true,
        },
      ],
    };
    const landfallMonth = scheduledMonth(104, "landfall", 77);
    const resolve = (facilities: StorySnapshotType["facilities"]) =>
      resolveStoryAtDate({
        ...context(landfallMonth, 104, 77),
        snapshot: { ...snapshot, facilities },
      }).occurrences.find((event) => event.definitionId.endsWith("landfall"));
    const first = resolve(snapshot.facilities)!;
    const reordered = resolve([...snapshot.facilities].reverse())!;
    expect(first.attributes.selectedFacilityIds).toEqual(
      reordered.attributes.selectedFacilityIds,
    );
    expect(first.attributes.selectedCapacityShare).toBeGreaterThanOrEqual(0.3);
    expect(first.effects.facilityOutputMultipliersById).toBeDefined();
    expect(first.effects.facilityOutputMultipliersById?.["12"]).toBeUndefined();
  });

  it.each(DIFFICULTY_IDS)(
    "hits harder in the last quarter and finishes repairs before the term ends on %s",
    (difficulty) => {
      const rules = scenarioRules(getScenario(104), { difficulty, seed: 77 })!;
      const phase = (id: string) =>
        rules.events.find((event) => event.id === id)!;
      const first = phase("landfall");
      const second = phase("landfall-2018");
      expect(second).toBeDefined();
      expect(phase("outlook-2018").startMonth).toBe(180);
      expect(second.possibleStartMonths).toEqual({ from: 221, to: 226 });
      const affectedShare = (event: typeof first) => {
        const target = event.targets[0].target;
        if (target.selector !== "seededOperatingCapacityShare")
          throw new Error("Expected a seeded storm");
        return target.targetCapacityShare;
      };
      expect(affectedShare(second)).toBeGreaterThan(affectedShare(first));
      expect(second.durationMonths).toBeGreaterThan(first.durationMonths);
      expect(second.targets[0].outputMultiplier).toBeLessThan(
        first.targets[0].outputMultiplier,
      );
      expect(second.effects.fuelPriceMultipliers!.Oil!).toBeGreaterThan(
        first.effects.fuelPriceMultipliers!.Oil!,
      );
      const recovery = phase("restoration-2018");
      expect(recovery.startMonth).toBe(
        second.startMonth + second.durationMonths,
      );
      expect(226 + second.durationMonths).toBeLessThan(rules.durationMonths);
    },
  );

  it("keeps 2018 storm damage on a paused generator after restart", () => {
    const month = scheduledMonth(104, "landfall-2018", 77);
    const unit = {
      id: 21,
      name: "Gas",
      fuel: "Natural Gas" as const,
      ageYears: 2,
      peakW: 100,
      operational: false,
    };
    const snapshot = (paused: boolean) => ({
      ...EMPTY_SNAPSHOT,
      facilities: [
        { ...unit, operational: !paused, paused },
        { ...unit, id: 22, name: "Under construction" },
        {
          ...unit,
          id: 23,
          name: "Storage",
          fuel: undefined,
          operational: true,
        },
      ],
    });
    const hit = (paused: boolean) =>
      resolveStoryAtDate({
        ...context(month, 104, 77),
        snapshot: snapshot(paused),
      });
    const storm = hit(true);
    expect(storm.effects.facilityOutputMultipliersById).toEqual({ "21": 0.45 });
    expect(storm.effects).toEqual(hit(false).effects);
    expect(
      resolveStoryAtDate({
        ...context(month + 1, 104, 77),
        snapshot: snapshot(false),
        occurrences: storm.occurrences,
      }).effects.facilityOutputMultipliersById,
    ).toEqual({ "21": 0.45 });
  });

  it("reports only the second storm's plants and reliability, including zero outages", () => {
    const month = scheduledMonth(104, "landfall-2018", 77);
    const snapshot = {
      ...EMPTY_SNAPSHOT,
      demandWh12m: 1000,
      unservedWh12m: 100,
      facilities: [
        {
          id: 21,
          name: "New gas",
          fuel: "Natural Gas" as const,
          ageYears: 2,
          peakW: 100,
          operational: true,
        },
      ],
    };
    const storm = resolveStoryAtDate({
      ...context(month, 104, 77),
      snapshot,
    }).occurrences.find((event) =>
      event.definitionId.endsWith("landfall-2018"),
    )!;
    expect(storm.effects.facilityOutputMultipliersById).toEqual({ "21": 0.45 });
    const result = resolveStoryAtDate({
      ...context(month + 6, 104, 77),
      snapshot,
      occurrences: [storm],
      periodSnapshots: {
        6: {
          deliveredWhByFuel: {},
          demandWh: 500,
          unservedWh: 0,
          netIncome: 0,
          peakDemandW: 10,
        },
      },
    });
    expect(result.effects.fuelPriceMultipliers?.Oil).toBeUndefined();
    const repairs = result.occurrences.find((event) =>
      event.definitionId.endsWith("restoration-2018"),
    )!;
    expect(repairs.attributes).toMatchObject({
      demandWh: 500,
      unservedWh: 0,
      reliability: 1,
    });
    expect(repairs.message).toContain("New gas");

    const fromHistory = resolveStoryAtDate({
      ...context(month + 6, 104, 77),
      snapshot,
      occurrences: [storm],
      // Newest first. The outage in month seven predates the storm.
      monthlyHistory: [
        ...[90, 90, 90, 90, 90, 50].map((demandWh) => ({
          ...EMPTY_HISTORY,
          demandWh,
          supplyWh: demandWh,
        })),
        { ...EMPTY_HISTORY, demandWh: 100, supplyWh: 0 },
      ],
    }).occurrences.find((event) =>
      event.definitionId.endsWith("restoration-2018"),
    );
    expect(fromHistory?.attributes).toMatchObject({
      demandWh: 500,
      unservedWh: 0,
      reliability: 1,
    });
  });

  it("reports exact hurricane restoration-window totals", () => {
    const landfallMonth = scheduledMonth(104, "landfall", 77);
    const restoration = resolveStoryAtDate({
      ...context(landfallMonth + 4, 104, 77),
      periodSnapshots: {
        4: {
          deliveredWhByFuel: { Oil: 50 },
          demandWh: 100,
          unservedWh: 2,
          netIncome: -1,
          peakDemandW: 10,
        },
      },
      occurrences: [
        {
          key: "story:104:hurricane-2008:landfall",
          definitionId: "hurricane-2008:landfall",
          startsMinute: landfallMonth * MINUTES_PER_MONTH,
          endsMinute: (landfallMonth + 4) * MINUTES_PER_MONTH,
          attributes: { selectedFacilityNames: ["Oil A"] },
          effects: {},
        },
      ],
    }).occurrences.find((event) => event.definitionId.endsWith("restoration"))!;
    expect(restoration.attributes).toMatchObject({
      demandWh: 100,
      unservedWh: 2,
      reliability: 0.98,
    });
    expect(restoration.message).toMatch(/met 98% of demand/);
  });

  it("branches checkpoints from persisted simulation facts", () => {
    const strongSnapshot: StorySnapshotType = {
      ...EMPTY_SNAPSHOT,
      deliveredWhByFuel12m: { "Natural Gas": 30 },
      demandWh12m: 100,
      unservedWh12m: 0,
      netIncome12m: 1,
      peakDemandW12m: 100,
      firmPeakW: 80,
      storagePeakW: 20,
    };
    const normalization = resolveStoryAtDate({
      ...context(122, 103),
      snapshot: strongSnapshot,
    }).occurrences[0];
    expect(normalization.message).toMatch(/reliable/i);
    expect(normalization.attributes).toMatchObject({
      gasShare: 0.3,
      reliability: 1,
    });
  });
});
