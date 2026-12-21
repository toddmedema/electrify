import { selectProjection } from "../helpers/Projection";
import { TICKS_PER_MONTH } from "../Constants";
import { facilityExpansionQuote } from "../helpers/FacilityExpansion";
import { currentTick } from "../helpers/GameSelectors";
import { getTimeFromTimeline, MINUTES_PER_MONTH } from "../helpers/DateTime";
import { forecastMonthClosingTimelineAtCustomerRate } from "../engine/Forecast";
import {
  buildFacility,
  buildTransmissionLine,
  retrofitFacility,
  tickState,
} from "../reducers/Game";
import {
  DATA_CENTER_DECISION_KEY,
  DATA_CENTER_GRANT,
} from "../data/ScenarioChoices";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import {
  chooseScenarioResponse,
  expandFacility,
} from "../reducers/GameActions";
import { isStorage } from "../Types";
import {
  officialCommand,
  officialQuote,
} from "./OfficialScenarioExecutionFixtures";
import { createGame } from "./Simulator";

it("carries concurrent financed projects across a calendar boundary", () => {
  let game = createGame({ scenarioId: 100, seed: 61 });
  // Keep the independent projects affordable as offers reprice after each commitment.
  currentTick(game)!.cash = 1e10;
  for (let i = 0; i < TICKS_PER_MONTH - 2; i++) tickState(game);
  const coal = game.facilities.find((f) => f.fuel === "Coal")!;
  game = officialCommand(
    game,
    retrofitFacility({
      facilityId: coal.id,
      upgrade: "coalToGasPeaker",
      financed: true,
    }),
  );
  game = officialCommand(
    game,
    buildTransmissionLine({ corridorId: "california-north", financed: true }),
  );
  const facility = officialQuote(game, {
    name: "Battery",
    peakWh: 10e6,
    financed: true,
  });
  game = officialCommand(game, buildFacility({ facility, financed: true }));
  const read = () => {
    const battery = game.facilities.find(isStorage)!;
    const conversion = game.facilities.find((f) => f.id === coal.id)!;
    const line = game.transmission!.lines.find(
      (l) => l.corridorId === "california-north",
    )!;
    return {
      batteryDebt: battery.loanAmountLeft,
      batteryBuild: battery.yearsToBuildLeft,
      conversionDebt: conversion.repowerLoan!.loanAmountLeft,
      lineDebt: line.loanAmountLeft,
      lineBuild: line.yearsToBuildLeft,
    };
  };
  const opening = read();
  const projected = selectProjection(game, currentTick(game)!)
    .financeProjected[0];
  expect(read()).toEqual(opening);
  const advance = (previous: typeof opening, month: number) => {
    tickState(game);
    expect(game.monthlyHistory).toHaveLength(month);
    const next = read();
    for (const key of Object.keys(next) as (keyof typeof next)[]) {
      expect(next[key]).toBeGreaterThan(0);
      expect(next[key]).toBeLessThan(previous[key]);
    }
    return next;
  };
  const previous = advance(opening, 0);
  const priorInterest = currentTick(game)!.expensesInterest;
  const next = advance(previous, 1);
  // These projects began two intervals before close. Both interest charges
  // belong in the statement even though the intervals share a display frame.
  expect(priorInterest).toBeGreaterThan(0);
  expect(
    Math.abs(game.monthlyHistory[0].expensesInterest / priorInterest - 2),
  ).toBeLessThan(0.01);
  expect(projected.expensesInterest).toBeCloseTo(
    game.monthlyHistory[0].expensesInterest,
    2,
  );
  // The private closing replay that adds the last installment must not move the rest of the month.
  const closed = game.monthlyHistory[0];
  for (const key of ["revenue", "expensesOM", "expensesFuel"] as const)
    expect(projected[key]).toBeCloseTo(closed[key], 2);
  // Principal rises slightly as interest falls. A calendar change adds no payments.
  for (const key of ["batteryDebt", "conversionDebt", "lineDebt"] as const) {
    const ordinary = opening[key] - previous[key];
    const boundary = previous[key] - next[key];
    expect(Math.abs(boundary / ordinary - 1)).toBeLessThan(0.01);
  }
  advance(next, 1);
});

it("charges just one expansion installment on the month boundary", () => {
  let game = createGame({ scenarioId: 104, seed: 818 });
  for (let i = 0; i < TICKS_PER_MONTH - 2; i++) tickState(game);
  const plant = game.facilities[0];
  const targetSize = plant.peakW * 1.2;
  const quote = facilityExpansionQuote(game, plant.id, targetSize, true);
  if (quote.status !== "ready" || !quote.loan)
    throw new Error("Expected financed expansion quote");
  game = officialCommand(
    game,
    expandFacility({
      facilityId: plant.id,
      targetSize,
      quoteKey: quote.quoteKey,
      financed: true,
    }),
  );
  const balance = () =>
    game.facilities[0].expansionInProgress!.loan!.loanAmountLeft;
  expect(balance()).toBe(quote.loan.loanAmountLeft);
  tickState(game);
  const beforeClose = balance();
  const installment = quote.loan.loanAmountLeft - beforeClose;
  expect(installment).toBeGreaterThan(0);
  tickState(game);
  expect(game.monthlyHistory).toHaveLength(1);
  // Principal can grow slightly with amortization. Neither a skipped payment nor
  // a second settlement during the opening forecast is valid.
  expect(Math.abs((beforeClose - balance()) / installment - 1)).toBeLessThan(
    0.01,
  );
  tickState(game);
  expect(currentTick(game)!.expensesExpansionInterest).toBeGreaterThan(0);
});

it("keeps both expansion interest charges on the closing frame's sub-ledger", () => {
  let game = createGame({ scenarioId: 104, seed: 818 });
  for (let i = 0; i < TICKS_PER_MONTH - 2; i++) tickState(game);
  const plant = game.facilities[0];
  const targetSize = plant.peakW * 1.2;
  const quote = facilityExpansionQuote(game, plant.id, targetSize, true);
  if (quote.status !== "ready" || !quote.loan)
    throw new Error("Expected financed expansion quote");
  game = officialCommand(
    game,
    expandFacility({
      facilityId: plant.id,
      targetSize,
      quoteKey: quote.quoteKey,
      financed: true,
    }),
  );
  tickState(game);
  const closing = getTimeFromTimeline(
    (game.date.monthsElapsed + 1) * MINUTES_PER_MONTH,
    forecastMonthClosingTimelineAtCustomerRate(game, game.dollarsPerkWh)!,
  )!;
  // The expansion is this game's only loan, so its sub-ledger is the whole
  // interest charge, which already holds both elapsed intervals.
  expect(closing.expensesInterest).toBeGreaterThan(0);
  expect(closing.expensesExpansionInterest).toBeCloseTo(
    closing.expensesInterest,
    2,
  );
});

it("books the data center decision grant once in the month of acceptance", () => {
  let game = createGame({ scenarioId: 106, difficulty: "Intern", seed: 2468 });
  for (let i = 0; i < 48 * TICKS_PER_MONTH; i++) tickState(game);
  expect(pendingScenarioChoice(game)?.id).toBe(DATA_CENTER_DECISION_KEY);
  game = officialCommand(
    game,
    chooseScenarioResponse({
      decisionId: DATA_CENTER_DECISION_KEY,
      optionId: "fast-track",
    }),
  );
  expect(currentTick(game)!.revenueGrants).toBe(DATA_CENTER_GRANT.Intern);
  for (let i = 0; i < TICKS_PER_MONTH; i++) tickState(game);
  expect(game.monthlyHistory[0].revenueGrants).toBe(DATA_CENTER_GRANT.Intern);
  expect(currentTick(game)!.revenueGrants).toBe(0);
});
