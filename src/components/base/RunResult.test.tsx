import { fireEvent, render, screen } from "@testing-library/react";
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

it("uses recorded capacity, dated events and energy shortfall for the replay comparison", () => {
  render(
    <RunDebrief
      outcome="fired"
      debrief={{
        startingFleet: [{ fuel: "Coal", watts: 1e6 }],
        finalFleet: [{ fuel: "Wind", watts: 2e6 }],
        startingCash: 10000,
        finalCash: 500,
        finalCustomers: 100,
        reliability: 0.95,
        unservedWh: 3e6,
        kgco2e: 0,
        highlights: [
          {
            kind: "BLACKOUT",
            label: "Mar 2025",
            message: "Demand exceeded supply.",
          },
        ],
      }}
    />,
  );
  const button = screen.getByRole("button", { name: "Review this run" });
  fireEvent.click(button);
  const review = screen.getByRole("region", { name: "Review this run" });
  expect(review).toHaveTextContent("Mar 2025 · Demand exceeded supply.");
  expect(review).toHaveTextContent("3MWh of demand went unmet.");
  expect(review).toHaveTextContent("pin a shortage month");
  expect(screen.getByRole("row", { name: /Coal/ })).toHaveTextContent(
    "Coal1MW0W",
  );
  expect(screen.getByRole("row", { name: /Wind/ })).toHaveTextContent(
    "Wind0W2MW",
  );
  fireEvent.click(button);
  expect(screen.queryByRole("region", { name: "Review this run" })).toBeNull();
});
