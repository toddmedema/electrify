import { modScenario } from "../../mods/ModScenario";
import { runMonths } from "../../testing/SimulationTestHelpers";
import {
  fireEvent,
  isInaccessible,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ObjectiveResult } from "../../data/ScenarioObjectives";
import { objectiveDefinition } from "../../helpers/ScenarioObjectives";
import * as ObjectiveRules from "../../helpers/ObjectiveRules";
import { getMissionStatus } from "../../helpers/MissionStatus";
import { createGame } from "../../testing/Simulator";
import { activeScenario } from "../../helpers/GameSelectors";
import { ScenarioDetailsContent } from "./ScenarioDetails";
import { RunDebrief } from "./RunResult";
import VictoryDialog from "./VictoryDialog";
import SavedResultDialog from "./SavedResultDialog";
import type { VictoryType } from "../../Types";
import { getScenario } from "../../data/Scenarios";
import { ACROSS_THE_VALLEY_MARKET } from "../../data/UtilityExpansion";
import { objectiveGoalText } from "../../helpers/ObjectivePresentation";

const bills: ObjectiveResult = {
  objective: {
    id: "bills",
    label: "Keep bills affordable",
    required: false,
    metric: "monthlyBilledRate",
    fromMonth: 0,
    throughMonth: 1,
    maxDollarsPerKWh: 0.1,
  },
  id: "bills",
  label: "Keep bills affordable",
  required: false,
  metric: "monthlyBilledRate",
  definition: objectiveDefinition("monthlyBilledRate"),
  status: "failed",
  observed: 0.10000000000001,
  target: 0.1,
  observedMonths: 1,
  requiredMonths: 2,
  reason: "A completed month's billed customer rate exceeded the ceiling.",
};

afterEach(() => jest.restoreAllMocks());

it("shows the owning verdict and Optional meaning in Mission Status without substituting current tariff data", () => {
  const game = createGame({ scenarioId: 103 });
  jest.spyOn(ObjectiveRules, "gameObjectiveResults").mockReturnValue([bills]);
  const mission = getMissionStatus(game);
  expect(mission.requirements.find((row) => row.id === "bills")).toMatchObject({
    status: "failed",
    required: false,
    reason: bills.reason,
  });
  expect(mission.prominent?.id).not.toBe("bills");
  render(
    <ScenarioDetailsContent game={game} scenario={activeScenario(game)!} />,
  );
  const rules = screen.getByRole("region", { name: "Goals" });
  expect(within(rules).getByText("Keep bills affordable")).toBeInTheDocument();
  expect(within(rules).getByText("Optional")).toBeInTheDocument();
  expect(rules).toHaveTextContent("Bills ≤10¢/kWh each month");
  expect(within(rules).queryByText(bills.definition)).not.toBeInTheDocument();
  expect(within(rules).queryByText(bills.reason!)).not.toBeInTheDocument();
  expect(rules).not.toHaveTextContent(/Highest|months completed|Recorded:/);
});

it("renders stored objective debrief facts and unavailability without re-evaluating the finished game", () => {
  const unavailable: ObjectiveResult = {
    ...bills,
    objective: { ...bills.objective, id: "unknown" },
    id: "unknown",
    label: bills.label,
    status: "unverifiable",
    observed: undefined,
    observedMonths: 0,
    reason: "Completed history is unavailable.",
  };
  render(
    <RunDebrief
      outcome="fired"
      debrief={{
        startingFleet: [],
        finalFleet: [],
        startingCash: 0,
        finalCash: 0,
        finalCustomers: 0,
        reliability: 1,
        unservedWh: 0,
        kgco2e: 0,
        highlights: [],
        objectiveResults: [bills, unavailable],
      }}
    />,
  );
  const region = screen.getByRole("region", { name: "Objective results" });
  expect(region).toHaveTextContent("Keep bills affordable · Optional · Failed");
  expect(region).toHaveTextContent(
    "Keep bills affordable · Optional · Unavailable",
  );
  expect(region).toHaveTextContent(
    "0/2 months completed · history incomplete, not verifiable",
  );
  expect(region).not.toHaveTextContent(bills.definition);
  expect(region).toHaveTextContent("Months 1–2");
  expect(region).toHaveTextContent("10¢/kWh (above goal)");
});

it("shows the deadline month for both checkpoint shapes without a scenario calendar", () => {
  const retention: ObjectiveResult = {
    objective: {
      id: "retention",
      label: "Retain customers",
      metric: "customerRetention",
      required: true,
      checkpoint: true,
      minRetainedShare: 0.9,
      deadlineMonth: 11,
    },
    id: "retention",
    label: "Retain customers",
    metric: "customerRetention",
    required: true,
    definition: objectiveDefinition("customerRetention"),
    status: "failed",
    observed: 0.8,
    target: 0.9,
    observedMonths: 1,
    requiredMonths: 1,
  };
  render(
    <RunDebrief
      outcome="fired"
      debrief={{
        startingFleet: [],
        finalFleet: [],
        startingCash: 0,
        finalCash: 0,
        finalCustomers: 0,
        reliability: 1,
        unservedWh: 0,
        kgco2e: 0,
        highlights: [],
        objectiveResults: [
          retention,
          { ...bills, objective: { ...bills.objective, checkpoint: true } },
        ],
      }}
    />,
  );
  const region = screen.getByRole("region", { name: "Objective results" });
  expect(region).toHaveTextContent("Retain 90% of customers by Month 12");
  expect(region).toHaveTextContent("Billed rate ≤10¢/kWh by Month 2");
});

it("shows a past Valley acquisition goal as a heading and one result line", () => {
  const objective = ACROSS_THE_VALLEY_MARKET.objectives![0];
  render(
    <RunDebrief
      outcome="fired"
      scenarioId={116}
      debrief={{
        startingFleet: [],
        finalFleet: [],
        startingCash: 0,
        finalCash: 0,
        finalCustomers: 0,
        reliability: 1,
        unservedWh: 0,
        kgco2e: 0,
        highlights: [],
        objectiveResults: [
          {
            objective,
            id: objective.id,
            label: objective.label,
            metric: objective.metric,
            required: true,
            definition: objectiveDefinition(objective.metric, objective),
            status: "inProgress",
            observed: 2,
            target: 3,
            observedMonths: 0,
            requiredMonths: 1,
          },
        ],
      }}
    />,
  );
  const rows = within(
    screen.getByRole("region", { name: "Objective results" }),
  ).getAllByRole("paragraph");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent(
    "Acquire 3 utilities · Required · Not reached",
  );
  expect(rows[1]).toHaveTextContent("2 of 3 acquired · Dec 2014 deadline");
});

it("dates a built-in scenario's objectives and doesn't repeat the ending already stated", () => {
  const scenario = getScenario(100)!;
  render(
    <RunDebrief
      outcome="fired"
      scenarioId={100}
      leadMessage={`You were fired. ${bills.reason}`}
      debrief={{
        startingFleet: [],
        finalFleet: [],
        startingCash: 0,
        finalCash: 0,
        finalCustomers: 0,
        reliability: 1,
        unservedWh: 0,
        kgco2e: 0,
        highlights: [],
        objectiveResults: [bills],
      }}
    />,
  );
  const region = screen.getByRole("region", { name: "Objective results" });
  expect(region).toHaveTextContent(
    objectiveGoalText(
      bills.objective,
      scenario.startingYear,
      scenario.durationMonths,
      (scenario.startingMonth ?? 1) - 1,
    ),
  );
  expect(region).not.toHaveTextContent(/Months? \d/);
  expect(region).not.toHaveTextContent(bills.reason!);
});

it("keeps each objective's reason when several objectives share the debrief", () => {
  const other: ObjectiveResult = {
    ...bills,
    id: "other",
    label: "Limit bills",
  };
  render(
    <RunDebrief
      outcome="fired"
      leadMessage={`You were fired. ${bills.reason}`}
      debrief={{
        startingFleet: [],
        finalFleet: [],
        startingCash: 0,
        finalCash: 0,
        finalCustomers: 0,
        reliability: 1,
        unservedWh: 0,
        kgco2e: 0,
        highlights: [],
        objectiveResults: [bills, other],
      }}
    />,
  );
  const region = screen.getByRole("region", { name: "Objective results" });
  expect(
    within(region).getAllByText(bills.reason!, { exact: false }),
  ).toHaveLength(2);
});

for (const view of ["live", "saved"] as const) {
  it.each(["completed", "fired", "bankrupt"] as const)(
    `${view} results show objectives only when the mission failed (%s)`,
    (outcome) => {
      const result: VictoryType & { outcome: typeof outcome } = {
        scenarioId: 100,
        scenarioName: "Carbon Fee",
        difficulty: "CEO",
        score: 812,
        breakdown: { supply: 812 },
        ranked: false,
        outcome,
        debrief: {
          startingFleet: [],
          finalFleet: [],
          startingCash: 0,
          finalCash: 0,
          finalCustomers: 0,
          reliability: 1,
          unservedWh: 0,
          kgco2e: 0,
          highlights: [],
          objectiveResults: [bills],
        },
      };
      render(
        view === "saved" ? (
          <SavedResultDialog result={result} onClose={() => undefined} />
        ) : (
          <VictoryDialog
            victory={result}
            loggedIn={false}
            onClose={() => undefined}
            onQuit={() => undefined}
            onRetry={() => undefined}
            onShared={() => undefined}
          />
        ),
      );
      expect(
        screen.getByRole("region", { name: "Mission results" }),
      ).toBeVisible();
      expect(
        screen.queryAllByRole("region", { name: "Objective results" }),
      ).toHaveLength(outcome === "completed" ? 0 : 1);
    },
  );
}

it("draws a check only when a visible goal completes within the same run", () => {
  const game = createGame({ scenarioId: 117, seed: 611 });
  const [goal] = ObjectiveRules.gameObjectiveResults(game);
  const verdict = jest.spyOn(ObjectiveRules, "gameObjectiveResults");
  const panel = (run = game) => (
    <ScenarioDetailsContent game={run} scenario={activeScenario(run)!} />
  );
  // The check svg is aria-hidden, so the test reads its path directly.
  const marked = (term: HTMLElement) => {
    // eslint-disable-next-line testing-library/no-node-access
    return term.querySelector("svg path") !== null;
  };
  verdict.mockReturnValue([{ ...goal, status: "inProgress" }]);
  const view = render(panel());
  const goals = () => within(screen.getByRole("region", { name: "Goals" }));
  const heading = goals().getAllByRole("term")[0];
  expect(marked(heading)).toBe(false);
  expect(within(heading).queryByText("Completed")).toBeNull();
  expect(heading).toHaveAttribute("aria-live", "polite");
  expect(heading).toHaveAttribute("aria-atomic", "true");
  verdict.mockReturnValue([{ ...goal, status: "completed" }]);
  view.rerender(panel());
  const revenue = () => goals().getAllByRole("term")[0];
  expect(revenue()).toHaveTextContent("Cover operating costs");
  expect(revenue()).toBe(heading);
  const completion = within(heading).getByText("Completed");
  expect(isInaccessible(completion)).toBe(false);
  expect(completion).toHaveClass("srOnly");
  expect(marked(revenue())).toBe(true);
  expect(within(revenue()).queryByRole("img")).toBeNull();
  expect(revenue()).toHaveClass("goalJustMet");
  expect(goals().getByText(/1885/)).toBeVisible();
  fireEvent.animationEnd(revenue());
  view.rerender(panel());
  expect(marked(revenue())).toBe(true);
  expect(revenue()).not.toHaveClass("goalJustMet");
  view.unmount();
  const { rerender } = render(panel());
  expect(marked(revenue())).toBe(true);
  expect(revenue()).not.toHaveClass("goalJustMet");
  for (const status of ["failed", "unverifiable", "pending"] as const) {
    verdict.mockReturnValue([{ ...goal, status }]);
    rerender(panel());
    expect(marked(revenue())).toBe(false);
    expect(within(revenue()).queryByText("Completed")).toBeNull();
  }
  verdict.mockReturnValue([{ ...goal, status: "completed" }]);
  rerender(panel(createGame({ scenarioId: 117, seed: 611 })));
  expect(marked(revenue())).toBe(true);
  expect(revenue()).not.toHaveClass("goalJustMet");
});

it("settles the check if reduced motion interrupts the animation", () => {
  const media = Object.assign(new EventTarget(), { matches: false });
  jest.spyOn(window, "matchMedia").mockReturnValue(media as MediaQueryList);
  const game = createGame({ scenarioId: 117, seed: 611 });
  const [goal] = ObjectiveRules.gameObjectiveResults(game);
  const verdict = jest.spyOn(ObjectiveRules, "gameObjectiveResults");
  const panel = () => (
    <ScenarioDetailsContent game={game} scenario={activeScenario(game)!} />
  );
  verdict.mockReturnValue([{ ...goal, status: "pending" }]);
  const view = render(panel());
  const heading = within(
    screen.getByRole("region", { name: "Goals" }),
  ).getAllByRole("term")[0];
  verdict.mockReturnValue([{ ...goal, status: "completed" }]);
  view.rerender(panel());
  expect(heading).toHaveClass("goalJustMet");
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  expect(heading).not.toHaveClass("goalJustMet");
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  expect(heading).not.toHaveClass("goalJustMet");
  // The check svg is aria-hidden, so the test reads its path directly.
  // eslint-disable-next-line testing-library/no-node-access
  expect(heading.querySelector("svg path")).not.toBeNull();
});

it("keeps a mod checkpoint verdict separate from the built-in cash requirement", () => {
  const scenario = modScenario({
    schemaVersion: 1,
    gameApi: 1,
    id: "cash-checkpoint",
    title: "Cash checkpoint",
    creator: "Creator",
    version: "1",
    description: "Keep bills affordable.",
    seed: 42,
    baseScenarioId: 999,
    officialArcs: [],
    scenario: { durationMonths: 6, cash: 1e9 },
    objectives: [
      {
        id: "cash",
        label: "Affordable bills",
        metric: "monthlyBilledRate",
        fromMonth: 1,
        throughMonth: 1,
        maxDollarsPerKWh: 1,
        required: false,
      },
    ],
  });
  const game = createGame({ scenarioId: 999, scenario, seed: 42 });
  runMonths(game, 1);
  expect(ObjectiveRules.gameObjectiveResults(game)[0].status).toBe("completed");
  render(<ScenarioDetailsContent game={game} scenario={scenario} />);
  const goals = within(screen.getByRole("region", { name: "Goals" }));
  const term = (label: string) => {
    const row = goals
      .getAllByRole("term")
      .find((row) => within(row).queryByText(label));
    if (!row) throw new Error(`No goal heading for ${label}`);
    return row;
  };
  // The check svg is aria-hidden, so the test reads its path directly.
  const marked = (row: HTMLElement) => {
    // eslint-disable-next-line testing-library/no-node-access
    return row.querySelector("svg path") !== null;
  };
  expect(marked(term("Affordable bills"))).toBe(true);
  expect(marked(term("Stay solvent"))).toBe(false);
});
