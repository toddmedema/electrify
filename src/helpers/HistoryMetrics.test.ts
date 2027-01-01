import {
  formatCustomerChange,
  HISTORY_METRIC_KEYS,
  historyMetrics,
} from "./HistoryMetrics";

describe("history metrics", () => {
  it("describes every listed metric, in both unit systems", () => {
    for (const units of ["metric", "imperial"] as const) {
      const metrics = historyMetrics(units);
      expect(Object.keys(metrics)).toEqual([...HISTORY_METRIC_KEYS]);
      for (const key of HISTORY_METRIC_KEYS) {
        expect(metrics[key].label).not.toEqual("");
        expect(typeof metrics[key].format(1234)).toEqual("string");
      }
    }
  });

  it("reads emissions in the chosen unit system", () => {
    expect(historyMetrics("metric").kgco2ePerMWh.suffix).not.toEqual(
      historyMetrics("imperial").kgco2ePerMWh.suffix,
    );
  });
});

describe("the customer forecast", () => {
  it("shows customer growth as a delta and percent when compact totals would look equal", () => {
    expect(formatCustomerChange(9900, 1000000)).toEqual("+9.9k (+1%)");
  });

  it("formats losses and omits an undefined percent with no existing customers", () => {
    expect(formatCustomerChange(-9900, 1000000)).toEqual("-9.9k (-1%)");
    expect(formatCustomerChange(9900, 0)).toEqual("+9.9k");
  });

  it.each<[number, string]>([
    [-14600, "-15k (-1.5%)"],
    [146000, "+150k (+15%)"],
    [1460000, "+1.5M (+150%)"],
    [144.6, "+140 (+0%)"],
    [-144.6, "-140 (0%)"],
    [-0.49, "0 (0%)"],
    [0.6, "+1 (+0%)"],
    [549, "+550 (+0.1%)"],
    [999, "+1k (+0.1%)"],
    [999500, "+1M (+100%)"],
    [0, "+0 (+0%)"],
  ])("rounds %s customers to two significant digits", (change, expected) => {
    expect(formatCustomerChange(change, 1000000)).toBe(expected);
  });
});

it("does not display negative zero in customer changes or inflation", () => {
  expect(formatCustomerChange(-0.001, 1000000)).toBe("0 (0%)");
  expect(formatCustomerChange(-1, 1000000)).toBe("-1 (0%)");
  expect(historyMetrics("metric").inflationRate.format(-0.00001)).toBe("0.0%");
});

it("uses the same two digits for measured chart and table values", () => {
  const metrics = historyMetrics("metric");
  expect(metrics.profit.format(-123456)).toBe("-$120k");
  expect(metrics.profit.formatTable?.(-123456)).toBe("-$120k");
  expect(metrics.supplyWh.format(995e6)).toBe("1GWh");
  expect(metrics.customers.format(123456)).toBe("120k");
  expect(metrics.interestRate.format(0.0547)).toBe("5.5%");
  expect(metrics.kgco2e.format(12345678)).toBe("12k");
});
