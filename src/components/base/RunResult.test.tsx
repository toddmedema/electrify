import { currencyByCode } from "../../helpers/Currency";
import { SystemCurrencyContext } from "./CurrencyContext";
import { parseSavedRunResult } from "../../SaveModel";
import { fakeSavedResult } from "../../testing/SaveTestHelpers";
import { render, screen } from "@testing-library/react";
import { RunDebrief } from "./RunResult";

it.each([
  [0.99999, 1, "<100%"],
  [1, 0, "100%"],
  [0.998, 200, "99.8%"],
])(
  "qualifies rounded imperfect reliability %s",
  (reliability, unservedWh, label) => {
    render(
      <RunDebrief
        outcome="completed"
        debrief={{
          startingFleet: [],
          finalFleet: [],
          startingCash: 0,
          finalCash: 0,
          finalCustomers: 0,
          reliability,
          unservedWh,
          kgco2e: 0,
          highlights: [],
        }}
      />,
    );
    expect(
      screen.getByRole("region", { name: "Mission results" }),
    ).toHaveTextContent(`${label}served`);
    expect(screen.getByText(label, { exact: true })).toBeInTheDocument();
  },
);

it("reformats saved financial metrics from raw dollars without parsing rounded strings", () => {
  const debrief = {
    startingFleet: [],
    finalFleet: [],
    startingCash: 0,
    finalCash: 100,
    finalCustomers: 0,
    reliability: 1,
    unservedWh: 0,
    kgco2e: 0,
    highlights: [],
    currencyCode: "INR",
    scenarioMetrics: [
      {
        concept: "money" as const,
        label: "final net worth",
        value: "₹8.99k",
        dollars: 100,
      },
      {
        concept: "money" as const,
        label: "lifetime rate · 2019 INR",
        value: "₹8.99/kWh",
        dollars: 0.1,
        rateYear: 2019,
      },
    ],
  };
  const result = fakeSavedResult({ debrief });
  const saved = parseSavedRunResult(JSON.parse(JSON.stringify(result)))!;
  render(
    <SystemCurrencyContext.Provider value={currencyByCode("EUR")}>
      <RunDebrief compact outcome="completed" debrief={saved.debrief!} />
    </SystemCurrencyContext.Provider>,
  );
  expect(screen.getByText("€85.1")).toBeVisible();
  expect(screen.getByText("€0.0851/kWh")).toBeVisible();
  expect(screen.getByText("lifetime rate · 2019 EUR")).toBeVisible();
  for (const invalid of [
    { dollars: "100" },
    { rateYear: 2019 },
    { dollars: 1, rateYear: 1.5 },
  ]) {
    expect(
      parseSavedRunResult({
        ...result,
        debrief: {
          ...debrief,
          scenarioMetrics: [
            { label: "metric", value: "₹1", concept: "money", ...invalid },
          ],
        },
      }),
    ).toBeNull();
  }
});
