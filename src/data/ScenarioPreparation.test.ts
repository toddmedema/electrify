import { SCENARIOS } from "./Scenarios";
import { CHERNOBYL_SCENARIO_ID } from "./ChernobylScenario";
import { ACROSS_THE_VALLEY_MARKET } from "./UtilityExpansion";
import { entitlementsAt, marketUtility } from "../helpers/UtilityMarket";
import type { UtilityId } from "../Types";
import { scenarioRules } from "../helpers/ScenarioRules";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../helpers/DateTime";

// Pin historical headline dates while checking the actual engine schedule, including seeded arcs.
const HEADLINERS: Record<
  number,
  {
    year: number;
    month: number;
    lastMonth?: number;
    phase?: string;
    entitlement?: { utilityId: UtilityId; id: string };
  }
> = {
  100: { year: 2020, month: 48, phase: "ratchet-onset" },
  101: { year: 2002, month: 84, phase: "procurement-step" },
  102: { year: 1980, month: 72, phase: "aging-derate" },
  103: { year: 2006, month: 48, phase: "regional-glut" },
  104: { year: 2000, month: 101, lastMonth: 106, phase: "landfall" },
  105: { year: 2004, month: 28, phase: "visitor-peak" },
  106: { year: 2020, month: 72 },
  107: { year: 2017, month: 49, phase: "uri" },
  108: { year: 2024, month: 29, phase: "heatwave-month-1" },
  110: { year: 2024, month: 30, lastMonth: 36, phase: "trip" },
  111: { year: 2024, month: 12, phase: "outage" },
  113: { year: 2018, month: 12, phase: "availability-step-1" },
  114: { year: 2014, month: 12, phase: "reservoir-step-1" },
  115: { year: 2021, month: 4, phase: "summer-peak-1" },
  116: {
    year: 2017,
    month: 0,
    entitlement: { utilityId: "valley-electric", id: "valley-nuclear" },
  },
};

test.each(
  SCENARIOS.filter(
    (scenario) =>
      !scenario.tutorialSteps && scenario.id !== CHERNOBYL_SCENARIO_ID,
  ),
)(
  "$name opens in January at least 36 months before its headline event",
  (scenario) => {
    const headline = HEADLINERS[scenario.id];
    expect(headline).toBeDefined();
    const date = getDateFromMinute(0, scenario.startingYear);
    expect(date.monthNumber).toBe(1);
    const leadMonths = [1, 2468, 9981].map((seed) => {
      if (headline.entitlement) {
        const { utilityId, id } = headline.entitlement;
        const source = marketUtility(
          scenario.utilityMarket,
          utilityId,
        )!.entitlements.find((item) => item.id === id)!;
        const year = source.reductionYear!;
        return (year - scenario.startingYear) * 12;
      }
      if (!headline.phase) {
        const load = scenario.loadAdditions![0];
        return (
          (load.startsYear - scenario.startingYear) * 12 +
          (load.startsMonth ?? 1) -
          1
        );
      }
      const rules = scenarioRules(scenario, { difficulty: "Manager", seed })!;
      const event = rules.events.find((item) => item.id === headline.phase)!;
      expect(event).toBeDefined();
      return event.startMonth;
    });
    for (const lead of leadMonths) {
      expect(lead).toBeGreaterThanOrEqual(36);
      expect(lead).toBeLessThan(scenario.durationMonths);
      const calendarMonth = scenario.startingYear * 12 + lead;
      expect(calendarMonth).toBeGreaterThanOrEqual(
        headline.year * 12 + headline.month,
      );
      expect(calendarMonth).toBeLessThanOrEqual(
        headline.year * 12 + (headline.lastMonth ?? headline.month),
      );
    }
  },
);

test("Chernobyl recovery opens in March 1986 one month before the disaster", () => {
  const scenario = SCENARIOS.find(({ id }) => id === CHERNOBYL_SCENARIO_ID)!;
  const openingMonth = (scenario.startingMonth ?? 1) - 1;
  expect(
    getDateFromMinute(openingMonth * MINUTES_PER_MONTH, scenario.startingYear),
  ).toMatchObject({ year: 1986, monthNumber: 3 });
  for (const seed of [1, 2468, 9981]) {
    const rules = scenarioRules(scenario, { difficulty: "Manager", seed })!;
    const disaster = rules.events.find(({ id }) => id === "disaster")!;
    expect(disaster.startMonth - openingMonth).toBe(1);
    expect(
      getDateFromMinute(
        disaster.startMonth * MINUTES_PER_MONTH,
        scenario.startingYear,
      ),
    ).toMatchObject({ year: 1986, monthNumber: 4 });
  }
});

test("Across the Valley's headline applies through the dated entitlement API", () => {
  const market = ACROSS_THE_VALLEY_MARKET;
  const source = marketUtility(market, "valley-electric")!.entitlements.find(
    ({ id }) => id === "valley-nuclear",
  )!;
  expect(source.reductionYear).toBe(2017);
  expect(
    entitlementsAt(market, "valley-electric", 2016).find(
      ({ id }) => id === source.id,
    )?.nominalW,
  ).toBe(source.nominalW);
  expect(
    entitlementsAt(market, "valley-electric", 2017).find(
      ({ id }) => id === source.id,
    )?.nominalW,
  ).toBe(source.reducedNominalW);
});
