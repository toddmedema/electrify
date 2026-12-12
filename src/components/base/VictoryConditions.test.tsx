import * as React from "react";
import { render, screen, within } from "@testing-library/react";
import VictoryConditions from "./VictoryConditions";
import { CUSTOM_SCENARIO_ID, SCENARIOS } from "../../data/Scenarios";
import { modScenario } from "../../mods/ModScenario";

it("separates requirements from points", () => {
  render(
    <VictoryConditions
      scenario={SCENARIOS.find((scenario) => scenario.id === 100)!}
      difficulty="Manager"
    />,
  );
  const requirements = screen.getByRole("region", { name: "Requirements" });
  const scoring = screen.getByRole("region", { name: "Scoring" });
  expect(within(requirements).getByText(/go bankrupt/i)).toBeInTheDocument();
  expect(within(requirements).queryByText(/Earn .*points/)).toBeNull();
  expect(within(scoring).getByText(/Service/)).toBeInTheDocument();
  expect(
    within(scoring).getByText(/Financial performance/),
  ).toBeInTheDocument();
  expect(within(scoring).getByText(/Environmental impact/)).toBeInTheDocument();
});

it("explains the funded wildfire benchmark before starting", () => {
  render(
    <VictoryConditions
      scenario={SCENARIOS.find(({ id }) => id === 111)!}
      difficulty="Employee"
    />,
  );
  expect(
    within(screen.getByRole("region", { name: "Scoring" })).getByText(
      /below the \$0\.05\/kWh target/,
    ),
  ).toBeInTheDocument();
});

it.each(["Public", "Investor"] as const)(
  "shows canonical required retention objectives for %s ownership",
  (ownership) => {
    render(
      <VictoryConditions
        scenario={{
          ...SCENARIOS.find((scenario) => scenario.id === 100)!,
          id: CUSTOM_SCENARIO_ID,
          ownership,
          durationMonths: 72,
          startingYear: 2020,
          minimumCustomerRetention: 0.9,
          startingCustomers: 16500,
        }}
        difficulty="Manager"
      />,
    );
    expect(
      screen.getByText(/Keep ≥90% of customer baseline/),
    ).toBeInTheDocument();
  },
);

it("labels optional goals and explains their actual units without making them a win gate", () => {
  const scenario = modScenario({
    schemaVersion: 1,
    gameApi: 1,
    id: "optional-goals",
    title: "Optional goals",
    creator: "Creator",
    version: "1",
    description: "Optional planning practice.",
    seed: 42,
    baseScenarioId: 999,
    officialArcs: [],
    scenario: { durationMonths: 6 },
    objectives: [
      {
        id: "bills",
        label: "Affordable practice",
        metric: "monthlyBilledRate",
        fromMonth: 1,
        throughMonth: 2,
        maxDollarsPerKWh: 0.123456789,
        required: false,
      },
    ],
  });
  render(<VictoryConditions scenario={scenario} difficulty="Manager" />);
  const optional = screen.getByRole("region", { name: "Optional goals" });
  expect(within(optional).getByText("Affordable practice")).toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: "Requirements" })).queryByText(
      "Affordable practice",
    ),
  ).toBeNull();
  expect(screen.getByText(/Bills ≤12.3¢\/kWh/)).toBeInTheDocument();
  expect(
    screen.getByText("Stretch goals; not required to win."),
  ).toBeInTheDocument();
});

it("keeps internal decision tracking out of player victory conditions", () => {
  render(
    <VictoryConditions
      scenario={SCENARIOS.find((scenario) => scenario.id === 100)!}
      difficulty="Manager"
    />,
  );
  expect(
    screen.queryByTestId("meaningful-decision-progress"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByTestId("meaningful-decision-history"),
  ).not.toBeInTheDocument();
  expect(screen.getByText(/Keep the power flowing/)).toHaveTextContent(
    "Keep the power flowing. Don't leave more than 3% of demand unserved in each of 3 consecutive months.",
  );
});

it("explains the CEO reliability limit", () => {
  render(
    <VictoryConditions
      scenario={SCENARIOS.find((scenario) => scenario.id === 100)!}
      difficulty="CEO"
    />,
  );
  expect(screen.getByText(/Keep the power flowing/)).toHaveTextContent(
    "Keep the power flowing. Don't leave more than 0.5% of demand unserved in each of 3 consecutive months.",
  );
});

it("explains recovery scoring without a reliability loss threshold", () => {
  render(
    <VictoryConditions
      scenario={{ ...SCENARIOS[0], reliabilityFailureDisabled: true }}
      difficulty="CEO"
    />,
  );
  expect(
    screen.getByText(/No minimum reliability requirement/),
  ).toHaveTextContent(
    "Blackouts reduce your score and drive customers away, but do not end the run.",
  );
  expect(screen.queryByText(/Keep the power flowing/)).not.toBeInTheDocument();
  expect(screen.getByText(/Stay solvent/)).toBeInTheDocument();
});
