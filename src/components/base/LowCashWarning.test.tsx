import * as React from "react";
import { Provider } from "react-redux";
import { render, act, screen, waitFor } from "@testing-library/react";
import { store } from "../../Store";
import { createGame } from "../../testing/Simulator";
import { currentTick } from "../../helpers/GameSelectors";
import { lowCashRateQuote } from "../../helpers/LowCashRate";
import { navigate } from "../../reducers/Card";
import { GameType } from "../../Types";
import { quit, resume, loaded, delta, setSpeed } from "../../reducers/Game";
import { dialogClose, dialogOpen, snackbarClose } from "../../reducers/UI";
import LowCashWarning, { offerLowCashWarning } from "./LowCashWarning";
import PurchaseReviewDialog from "./PurchaseReviewDialog";

function start(game?: GameType) {
  const candidate = game ?? createGame({ scenarioId: 100, seed: 123 });
  currentTick(candidate)!.cash = 90_000;
  candidate.dollarsPerkWh = 0.001;
  store.dispatch(resume(candidate));
  store.dispatch(loaded());
  store.dispatch(setSpeed("NORMAL"));
}

beforeEach(() => {
  jest.useFakeTimers();
  store.dispatch(quit());
  start();
});
afterEach(() => {
  store.dispatch(dialogClose());
  store.dispatch(quit());
  jest.useRealTimers();
});

it("pauses, quotes the exact accepted rate, and resumes", () => {
  store.dispatch(offerLowCashWarning());
  const { dialog } = store.getState().ui;
  expect(store.getState().game.speed).toBe("PAUSED");
  expect(dialog.title).toBe("Low on cash. Raise rates?");
  expect(dialog.secondaryLabel).toBe("Go bankrupt");
  expect(dialog.actionLabel).toBe("Raise rates");
  expect(dialog.notCancellable).toBe(true);
  const price = Number(String(dialog.message).match(/to ([\d.]+)¢\/kWh/)![1]);
  expect(dialog.message).toContain("to avoid bankruptcy this month.");
  store.dispatch(setSpeed("FAST"));
  expect(store.getState().game.speed).toBe("PAUSED");
  dialog.action!({} as React.MouseEvent<HTMLElement>);
  expect(store.getState().game.dollarsPerkWh).toBeCloseTo(price / 100, 10);
  expect(store.getState().game.speed).toBe("NORMAL");
});

it("declines without changing rates, offers only once per month, and resets on the next month", () => {
  store.dispatch(offerLowCashWarning());
  store.getState().ui.dialog.secondaryAction!(
    {} as React.MouseEvent<HTMLElement>,
  );
  expect(store.getState().game.dollarsPerkWh).toBe(0.001);
  expect(store.getState().game.speed).toBe("NORMAL");
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.dialog.open).toBe(false);
  store.dispatch(
    delta({ date: { ...store.getState().game.date, monthsElapsed: 1 } }),
  );
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.dialog.open).toBe(true);
  expect(store.getState().game.lowCashWarningMonth).toBe(1);
});

it("opens automatically exactly once under StrictMode and stays paused if play was paused", async () => {
  store.dispatch(setSpeed("PAUSED"));
  const spy = jest.spyOn(store, "dispatch");
  render(
    <Provider store={store}>
      <React.StrictMode>
        <LowCashWarning />
      </React.StrictMode>
    </Provider>,
  );
  await waitFor(() => expect(store.getState().ui.dialog.open).toBe(true));
  act(() => {
    store.getState().ui.dialog.secondaryAction!(
      {} as React.MouseEvent<HTMLElement>,
    );
  });
  expect(store.getState().ui.dialog.open).toBe(false);
  expect(store.getState().game.speed).toBe("PAUSED");
  spy.mockRestore();
});

it("waits behind another prompt and never offers above the threshold", () => {
  store.dispatch(
    dialogOpen({ title: "Another prompt", message: "", open: true }),
  );
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.dialog.title).toBe("Another prompt");
  store.dispatch(dialogClose());
  const game = createGame({ scenarioId: 100, seed: 123 });
  currentTick(game)!.cash = 100_000;
  store.dispatch(resume(game));
  store.dispatch(loaded());
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.dialog.open).toBe(false);
});

it("lets a small campaign utility operate until its actual forecast needs a rate increase", () => {
  const game = createGame({ scenarioId: 117, seed: 123 });
  expect(currentTick(game)!.cash).toBeLessThan(100_000);
  store.dispatch(resume(game));
  store.dispatch(loaded());
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.dialog.open).toBe(false);
  expect(store.getState().game.lowCashWarningMonth).toBeUndefined();
  expect(store.getState().ui.snackbar.open).toBe(false);

  store.dispatch(delta({ dollarsPerkWh: 0 }));
  const cashStarved = { ...store.getState().game };
  cashStarved.date = { ...cashStarved.date, monthsElapsed: 1 };
  cashStarved.timeline = cashStarved.timeline.map((tick) => ({
    ...tick,
    cash: 1,
  }));
  store.dispatch(resume(cashStarved));
  store.dispatch(loaded());
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.dialog.title).toBe("Low on cash. Raise rates?");
  expect(store.getState().ui.dialog.message).toContain(
    "to avoid bankruptcy this month.",
  );
});

it("explains the board cap instead of offering a price that cannot be applied", () => {
  const game = createGame({ scenarioId: 104, seed: 123 });
  currentTick(game)!.cash = -1e12;
  store.dispatch(resume(game));
  store.dispatch(loaded());
  store.dispatch(offerLowCashWarning());
  const dialog = store.getState().ui.dialog;
  expect(dialog.message).toContain(
    "Rates can't prevent bankruptcy this month.",
  );
  expect(dialog.message).toContain("Even the maximum rate");
  expect(dialog.action).toBeUndefined();
  expect(dialog.title).toBe("Low on cash");
  expect(dialog.secondaryLabel).toBe("Go bankrupt");
});

it("offers one solvent cash-buffer notice without suppressing a same-month blocker", () => {
  store.dispatch(delta({ dollarsPerkWh: 10 }));
  store.dispatch(offerLowCashWarning());
  const { snackbar, dialog } = store.getState().ui;
  expect(dialog.open).toBe(false);
  expect(snackbar.message).toMatch(/forecast covers costs/i);
  expect(store.getState().game.speed).toBe("NORMAL");
  expect(store.getState().game.lowCashWarningMonth).toBeUndefined();
  snackbar.action!({} as React.MouseEvent<HTMLElement>);
  expect(store.getState().card.name).toBe("INSIGHTS");
  expect(store.getState().ui.evidenceRequest?.target).toBe("finances");

  store.dispatch(snackbarClose());
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.snackbar.open).toBe(false);

  store.dispatch(delta({ dollarsPerkWh: 0.001 }));
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.dialog.secondaryLabel).toBe("Go bankrupt");
  expect(store.getState().game.lowCashWarningMonth).toBe(0);
});

it("withdraws solvent advice when the required warning takes over", () => {
  store.dispatch(delta({ dollarsPerkWh: 10 }));
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.snackbar.open).toBe(true);

  store.dispatch(delta({ dollarsPerkWh: 0.001 }));
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.dialog.notCancellable).toBe(true);
  expect(store.getState().ui.snackbar.open).toBe(false);
});

it("withdraws queued advice when the rate changes while another decision is open", () => {
  store.dispatch(delta({ dollarsPerkWh: 10 }));
  store.dispatch(offerLowCashWarning());
  expect(store.getState().ui.snackbar.open).toBe(true);
  store.dispatch(
    dialogOpen({ title: "Another decision", message: "", open: true }),
  );

  render(
    <Provider store={store}>
      <LowCashWarning />
    </Provider>,
  );
  act(() => store.dispatch(delta({ dollarsPerkWh: 0.001 })));
  expect(store.getState().ui.dialog.title).toBe("Another decision");
  expect(store.getState().ui.snackbar.open).toBe(false);
});

it("waits for purchase review to close on a paused clock and quotes the latest game", async () => {
  store.dispatch(setSpeed("PAUSED"));
  store.dispatch(navigate({ name: "BUILD_GENERATORS", dontRemember: true }));
  const originalRate = lowCashRateQuote(store.getState().game).dollarsPerkWh;
  const onPurchase = jest.fn();
  const review = (open: boolean) => (
    <Provider store={store}>
      <PurchaseReviewDialog
        open={open}
        title="Build it?"
        cash={90_000}
        buildCost={60_000}
        interestRate={0.05}
        upkeepPerMonth={1000}
        onClose={() => undefined}
        onPurchase={onPurchase}
      />
      <LowCashWarning />
    </Provider>
  );
  const { rerender } = render(review(true));
  expect(screen.getByRole("dialog", { name: "Build it?" })).toBeVisible();
  expect(store.getState().ui.dialog.open).toBe(false);
  expect(store.getState().game.lowCashWarningMonth).toBeUndefined();
  act(() => {
    store.dispatch(
      delta({
        timeline: store
          .getState()
          .game.timeline.map((tick, index) =>
            index === 0 ? { ...tick, cash: -700_000 } : tick,
          ),
      }),
    );
  });
  const latestRate = lowCashRateQuote(store.getState().game).dollarsPerkWh!;
  expect(latestRate).toBeGreaterThan(originalRate!);
  expect(store.getState().ui.dialog.open).toBe(false);

  rerender(review(false));
  await waitFor(() => expect(store.getState().ui.dialog.open).toBe(true));
  const { dialog } = store.getState().ui;
  expect(store.getState().game.dollarsPerkWh).toBe(0.001);
  const displayedRate =
    Number(String(dialog.message).match(/to ([\d.]+)¢\/kWh/)![1]) / 100;
  expect(displayedRate).toBeCloseTo(latestRate, 10);
  act(() => dialog.action!({} as React.MouseEvent<HTMLElement>));
  expect(store.getState().game.dollarsPerkWh).toBe(latestRate);
  expect(store.getState().game.speed).toBe("PAUSED");
  expect(onPurchase).not.toHaveBeenCalled();
});

it("quotes a local major-unit price while accepting the original USD rate", () => {
  const game = createGame({ scenarioId: 100, seed: 123 });
  game.location = { ...game.location, country: "India" };
  start(game);
  store.dispatch(offerLowCashWarning());
  const { dialog } = store.getState().ui;
  const localRate = Number(
    String(dialog.message)
      .match(/to ₹([\d.,]+)\/kWh/)![1]
      .replace(/,/g, ""),
  );
  expect(dialog.message).not.toContain("¢");
  dialog.action!({} as React.MouseEvent<HTMLElement>);
  expect(localRate / 89.854).toBeCloseTo(
    store.getState().game.dollarsPerkWh,
    10,
  );
});
