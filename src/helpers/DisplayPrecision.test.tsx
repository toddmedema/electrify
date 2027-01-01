import {
  formatCount,
  formatNumber,
  formatWatts,
  formatForecastNumber,
  formatForecastMoney,
  formatForecastWatts,
  formatForecastWattHours,
  formatForecastPercent,
  formatPercent,
  formatRateCompact,
  formatMoneyConcise,
  formatMoneyStable,
} from "./Format";
import {
  formatScore,
  formatPeakReading,
  formatWattsOfPeak,
  formatWattHoursOfPeak,
  formatSummaryRate,
  formatSummaryRetailRate,
  formatSummaryPercent,
  formatRankedScore,
} from "./SummaryFormat";
import { formatLargeMassValue } from "./Units";
import { objectiveValueText } from "./ObjectivePresentation";
import type { CompiledRuleObjective } from "../data/ScenarioRules";

it("keeps three digits for precision-sensitive labels and two for summaries", () => {
  expect(formatCount(561952)).toBe("562k");
  expect(formatScore(561952)).toBe("560k");
  expect(formatNumber(561952, { maximumSignificantDigits: 12 })).toBe("562k");
  expect(formatWatts(1521, 6)).toBe("1.52kW");
  expect(formatMoneyConcise(561952)).toBe("$562k");
  expect(formatLargeMassValue(561952000, "metric")).toBe("560k");
  expect(formatLargeMassValue(561952000 * 0.90718474, "imperial")).toBe("560k");
});

it.each([1, -1])(
  "caps estimated amounts at two digits with sign %s",
  (sign) => {
    const prefix = sign < 0 ? "-" : "";
    expect(formatForecastNumber(sign * 561952)).toBe(`${prefix}560k`);
    expect(formatForecastWatts(sign * 562.1e6)).toBe(`${prefix}560MW`);
    expect(formatForecastWattHours(sign * 562.1e6)).toBe(`${prefix}560MWh`);
    expect(formatForecastMoney(sign * 561952)).toBe(`${prefix}$560k`);
    expect(formatForecastPercent(sign * 0.5621)).toBe(`${prefix}56%`);
  },
);

it("keeps small estimates, unit boundaries and missing estimates readable", () => {
  expect(formatForecastNumber(0.00561952)).toBe("0.0056");
  expect(formatForecastNumber(999500)).toBe("1M");
  expect(formatForecastMoney(999500)).toBe("$990k");
  expect(formatForecastMoney(Infinity)).toBe("—");
  expect(formatForecastWatts(-0)).toBe("0W");
});

it("qualifies a rounded forecast that would otherwise look like it met its goal", () => {
  const goal: CompiledRuleObjective = {
    id: "customers",
    label: "Keep customers",
    metric: "customerCount",
    deadlineMonth: 11,
    minCustomers: 100000,
    required: true,
  };
  expect(objectiveValueText(goal, 99951, 100000, 2)).toBe(
    "100k customers (below goal)",
  );
  expect(objectiveValueText(goal, 100049, 100000, 2)).toBe(
    "100k customers (above goal)",
  );
});

it("recalculates stable currency decimals when rounding crosses ten or a hundred", () => {
  expect(formatMoneyStable(9.999)).toBe("$10.0");
  expect(formatMoneyStable(99.999)).toBe("$100");
  expect(formatMoneyStable(9999)).toBe("$10.0k");
  expect(formatMoneyStable(999.999)).toBe("$999");
  expect(formatForecastMoney(999)).toBe("$990");
});

it("retains decimal tie rounding while limiting significant digits", () => {
  expect(formatMoneyConcise(2.675)).toBe("$2.68");
  expect(formatMoneyStable(9.995)).toBe("$10.0");
  expect(formatWatts(-562.5e6)).toBe("-562MW");
});

it("rounds once when the existing display precision is coarser than the significant-digit cap", () => {
  expect(formatMoneyConcise(0.0149999)).toBe("$0.01");
  expect(formatWatts(9.849999e6)).toBe("9.8MW");
  expect(formatPercent(0.999499, 2)).toBe("99.9%");
  expect(formatForecastPercent(0.99499)).toBe("99%");
  expect(formatRateCompact(1.0049999)).toBe("100¢");
  expect(formatForecastMoney(0.0523)).toBe("$0.05");
});

it("keeps summary units, tiny rates and close comparisons readable", () => {
  expect(formatWattsOfPeak(994e6, 995e6)).toBe("990MW/1GW");
  expect(formatWattHoursOfPeak(995e6, 1234e6)).toBe("1/1.2GWh");
  expect(formatSummaryRate(-0.001234)).toBe("-$0.0012");
  expect(formatSummaryRate(-0)).toBe("$0");
  expect(formatSummaryRetailRate(0.0001234)).toBe("0.012¢");
  expect(formatSummaryPercent(0.996)).toBe("<100%");
  expect(formatSummaryPercent(1)).toBe("100%");
  expect(formatScore(1198)).toBe("1.2k");
  expect(formatRankedScore(1198)).toBe("1,198");
  expect(formatRankedScore(1199)).toBe("1,199");
});

it.each([
  [172e6, 173e6, "172/173MW"],
  [-148e6, 152e6, "148/152MW"],
  [197e6, 200e6, "197/200MW"],
  [173e6, 173e6, "170/170MW"],
  [42e6, 173e6, "42/170MW"],
  [199.9e6, 200e6, "<100% of 200MW"],
  [200.1e6, 200e6, ">100% of 200MW"],
  [999e6, 1e9, "999MW/1GW"],
  [1.23e9, 1.24e9, "1.23/1.24GW"],
  [0, 173e6, "0/170MW"],
] as const)(
  "distinguishes rounded power and energy comparisons (%s of %s)",
  (value, peak, text) => {
    expect(formatWattsOfPeak(value, peak)).toBe(text);
    expect(formatWattHoursOfPeak(value, peak)).toBe(text.replace(/W/g, "Wh"));
  },
);

it.each([
  [999.9e6, 1e9, "<100% of 1GW", "less than 100% of 1GW", true],
  [-999.9e3, 1e6, "<100% of 1MW", "less than 100% of 1MW", true],
  [1e9, 999.9e6, "1GW/999.9MW", "1GW of 999.9MW", true],
  [194.852e6, 194.862e6, "194.852/194.862MW", "194.852MW of 194.862MW", true],
  [194.872e6, 194.862e6, "194.872/194.862MW", "194.872MW of 194.862MW", true],
  [194.862e6, 194.862e6, "190/190MW", "190MW of 190MW", false],
  [1.23e9, 1.24e9, "1.23/1.24GW", "1.23GW of 1.24GW", false],
  [
    1.24001e9,
    1.24002e9,
    "≈1.24GW (below capacity)",
    "about 1.24GW, below capacity",
    true,
  ],
  [
    -1.24003e9,
    1.24002e9,
    "≈1.24GW (above capacity)",
    "about 1.24GW, above capacity",
    true,
  ],
  [999.9e9, 1e12, "<100% of 1TW", "less than 100% of 1TW", true],
  [999.9, 1000, "<100% of 1kW", "less than 100% of 1kW", true],
  [999e6, 1e9, "999MW/1GW", "999MW of 1GW", false],
  [-1e9, 1e9, "1/1GW", "1GW of 1GW", false],
  [199.9e6, 200e6, "<100% of 200MW", "less than 100% of 200MW", true],
  [200.1e6, 200e6, ">100% of 200MW", "more than 100% of 200MW", true],
  [199e6, 200e6, "199/200MW", "199MW of 200MW", false],
  [0, 0, "0/0W", "0W of 0W", false],
  [0.000012345, 1, "0.0000123/1W", "0.0000123W of 1W", false],
  [
    0.000012345,
    0.000012345,
    "0.0000123/0.0000123W",
    "0.0000123W of 0.0000123W",
    false,
  ],
  [0.000012345, 0, "0.0000123/0W", "0.0000123W of 0W", true],
] as const)(
  "keeps displayed comparisons meaningful across unit boundaries (%s of %s)",
  (current, peak, reading, spoken, qualified) => {
    expect(formatPeakReading(current, peak)).toEqual({
      reading,
      spoken,
      qualified,
    });
    expect(formatWattHoursOfPeak(current, peak)).toBe(
      reading.replace(/W/g, "Wh"),
    );
  },
);
