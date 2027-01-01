import userEvent from "@testing-library/user-event";
import { render, screen, within } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { acquisitionQuote } from "../../helpers/Expansion";
import { currentTick } from "../../helpers/GameSelectors";
import {
  formatMoneyConcise,
  formatPurchasePrice,
  formatForecastWatts,
} from "../../helpers/Format";
import { formatSummaryNumber } from "../../helpers/SummaryFormat";
import { copyOfficialGame } from "../../testing/OfficialScenarioExecutionFixtures";
import { borderingGame } from "../../testing/AcquisitionFixtures";
import {
  generateForecastTimeline,
  previewUtilityAcquisition,
} from "../../reducers/Game";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import uiReducer from "../../reducers/UI";
import { UtilityTargetId } from "../../Types";
import AcquisitionReviewDialog from "./AcquisitionReviewDialog";

function review(targetId: UtilityTargetId, year = 2005, customers = 90000) {
  // Purchases need the company's land to border the target.
  const initial = borderingGame([targetId], { cash: 2e9 });
  currentTick(initial)!.customers = customers;
  const game = copyOfficialGame(initial);
  if (year !== 2005) {
    game.date = getDateFromMinute(
      (year - game.startingYear) * 12 * MINUTES_PER_MONTH,
      game.startingYear,
    );
    // The jump skips the months the wiring spent, so settle agreements afresh from here.
    if (game.transmission) game.transmission.agreementAccounts = [];
    game.timeline = generateForecastTimeline(game, 2e9, 90000, 2);
  }
  const quote = acquisitionQuote(game, targetId)!;
  const store = configureStore({
    reducer: { game: () => game, ui: uiReducer },
  });
  render(
    <Provider store={store}>
      <AcquisitionReviewDialog
        game={game}
        targetId={targetId}
        onClose={jest.fn()}
        onAcquire={jest.fn()}
      />
    </Provider>,
  );
  return { quote, preview: previewUtilityAcquisition(game, targetId, true)! };
}

function disclosure(label: string) {
  return screen.getByText(label, { selector: "summary" }).closest("details")!;
}

function expectedMargin(
  preview: NonNullable<ReturnType<typeof previewUtilityAcquisition>>,
) {
  return `${formatForecastWatts(preview.beforeMarginW)} → ${formatForecastWatts(Math.abs(preview.afterMarginW))} ${preview.afterMarginW < 0 ? "shortfall" : "spare"}`;
}

const pricingTargets = ["valley-electric", "ridge-electric"] as const;
for (const targetId of pricingTargets) {
  // Wiring advances the real clock by two months. Cache each route before
  // the async disclosure tests so a late click cannot reach the next dialog.
  beforeAll(() => {
    borderingGame([targetId], { cash: 2e9 });
  });
}

it.each(pricingTargets)(
  "shows %s pricing first in the shared purchase table and keeps full terms discoverable",
  async (targetId) => {
    const user = userEvent.setup();
    const { quote, preview } = review(targetId);
    expect(
      screen.getByText(
        targetId === "valley-electric"
          ? "90k → 250k (+180%)"
          : "90k → 140k (+56%)",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(/Retire the acquired oil/),
    ).not.toBeInTheDocument();
    const payments = screen.getByRole("region", { name: "Expected impact" });
    expect(within(payments).getByText(expectedMargin(preview))).toBeVisible();
    expect(screen.queryByText("Sites transferred")).not.toBeInTheDocument();
    expect(payments).toHaveTextContent(
      `${formatPurchasePrice(quote.cashDue)} now + ${formatMoneyConcise(quote.cashMonthlyDebtService + quote.networkOMPerMonth)}/mo`,
    );
    expect(payments).toHaveTextContent(
      `${formatPurchasePrice(quote.financedCashDue)} now + ${formatMoneyConcise(quote.monthlyDebtService + quote.networkOMPerMonth)}/mo`,
    );
    expect(
      within(payments)
        .getAllByText(/^(Cash option|Loan option|Customers|Supply margin)$/)
        .map((node) => node.textContent),
    ).toEqual(["Cash option", "Loan option", "Customers", "Supply margin"]);
    expect(
      screen.getAllByRole("button", { name: /Pay cash|Take loan/ }),
    ).toHaveLength(2);
    expect(screen.queryByText(/Plant operating costs/)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/cash-only transaction fee/),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay cash" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Take loan" })).toBeEnabled();

    const assets = disclosure("Plants & agreements");
    expect(within(assets).getByText("Operating plants")).toBeVisible();
    expect(
      within(assets)
        .getAllByText(/years old/)
        .map((node) => node.textContent),
    ).toEqual(
      [...quote.facilities]
        .sort((a, b) => b.peakW - a.peakW)
        .map((plant) => `${formatSummaryNumber(plant.ageYears)} years old`),
    );
    const plants = within(
      within(assets).getByRole("region", { name: "Operating plants" }),
    );
    for (const plant of quote.facilities) {
      expect(plants.getByText(plant.name)).toBeVisible();
      expect(plants.getByText(formatForecastWatts(plant.peakW))).toBeVisible();
    }
    for (const contract of quote.contracts)
      expect(within(assets).getByText(contract.name)).toBeVisible();

    await user.click(within(assets).getByText("Plants & agreements"));
    expect(within(assets).getByText("Operating plants")).not.toBeVisible();

    const financing = disclosure("Financing breakdown");
    expect(within(financing).getByText("Inherited debt")).not.toBeVisible();
    await user.click(within(financing).getByText("Financing breakdown"));
    expect(financing).toHaveTextContent(formatMoneyConcise(quote.assumedDebt));
    expect(financing).toHaveTextContent(formatPurchasePrice(quote.equityPrice));
    expect(financing).toHaveTextContent(formatPurchasePrice(quote.fee));
    expect(within(financing).getByText(/5% over 20 years/)).toBeVisible();
    expect(within(financing).getByText(/over 30 years/)).toBeVisible();

    const schedule = disclosure("Supply & operating changes");
    expect(
      within(schedule).getByText(/routine maintenance and renewal/),
    ).not.toBeVisible();
    await user.click(within(schedule).getByText("Supply & operating changes"));
    expect(
      within(schedule).getByText(/routine maintenance and renewal/),
    ).toBeVisible();
    expect(schedule).toHaveTextContent("Jan 2020");
  },
);

it("keeps fractional plant age after wiring to Valley takes two months", () => {
  review("valley-electric");
  expect(
    within(disclosure("Plants & agreements")).getByText("15.2 years old"),
  ).toBeInTheDocument();
});

it("keeps Valley’s inherited supply and future reduction discoverable", async () => {
  review("valley-electric");
  const assets = disclosure("Plants & agreements");
  const schedule = disclosure("Supply & operating changes");
  await userEvent.click(
    within(schedule).getByText("Supply & operating changes"),
  );
  expect(schedule).toHaveTextContent("Jan 2017");
  expect(schedule).toHaveTextContent("76MW deliverable");
  expect(within(assets).getByText(/January 2017/)).toHaveTextContent(
    "Valley Electric’s regional nuclear purchase falls from 152 to 76 MW",
  );
  expect(assets).toHaveTextContent("Regional nuclear");
  expect(assets).toHaveTextContent("Québec hydro");
  expect(assets).not.toHaveTextContent("New England balancing");
  expect(screen.queryByText(/Plan replacement supply/)).not.toBeInTheDocument();
});

it("leaves out the agreements and network review a town utility doesn't have", () => {
  const { quote } = review("vergennes-electric");
  expect(quote.contracts).toEqual([]);
  const assets = disclosure("Plants & agreements");
  expect(within(assets).getByText("Operating plants")).toBeVisible();
  expect(assets).not.toHaveTextContent("Supply agreements");
  expect(assets).not.toHaveTextContent("No supply agreements transfer.");
  expect(screen.queryByText("Supply & operating changes")).toBeNull();
});

it.each([2017, 2024])(
  "keeps the current Valley supply and its reduction date discoverable in %i",
  (year) => {
    review("valley-electric", year);
    const assets = disclosure("Plants & agreements");
    expect(
      within(assets).getByText(/nuclear purchase is now/),
    ).toHaveTextContent("76MW");
    expect(assets).toHaveTextContent("January 2017");
  },
);

it("explains expired power rights from a 2025 purchase", () => {
  const { quote, preview } = review("valley-electric", 2025);
  expect(quote.contracts).toEqual([]);
  expect(screen.getByText(expectedMargin(preview))).toBeVisible();
  const assets = disclosure("Plants & agreements");
  expect(
    within(assets).getByText(/nuclear purchase has expired/),
  ).toBeVisible();
  expect(
    within(assets).getByText("No supply agreements transfer."),
  ).toBeVisible();
  expect(screen.queryByText(/Retire the acquired oil/)).not.toBeInTheDocument();
});

it.each([
  [50000, "50k → 210k (+320%)"],
  [0, "0 → 160k"],
] as const)(
  "shows customer impact from an existing base of %i",
  (customers, value) => {
    review("valley-electric", 2005, customers);
    expect(screen.getByText(value)).toBeVisible();
  },
);
