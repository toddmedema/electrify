import { change as changeSettings } from "../../reducers/Settings";
import * as React from "react";
import { Provider } from "react-redux";
import {
  render,
  act,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import GameNotification from "./GameNotification";
import { registerMultiplayerRuntime } from "../../multiplayer/Registry";
import { SWIPE_DISMISS_EXIT_MS } from "./SwipeDismiss";
import { store } from "../../Store";
import { createGame } from "../../testing/Simulator";
import { currentTick } from "../../helpers/GameSelectors";
import * as forecast from "../../engine/Forecast";
import { lowCashRateQuote } from "../../helpers/LowCashRate";
import { navigate } from "../../reducers/Card";
import { GameType } from "../../Types";
import { quit, resume, loaded, delta, setSpeed } from "../../reducers/Game";
import { multiplayerSnapshot } from "../../reducers/GameActions";
import {
  dialogClose,
  dialogOpen,
  selectBankruptcyNotice,
  snackbarDismiss,
  snackbarOpen,
} from "../../reducers/UI";
import { mapDispatchToProps } from "../CompositorContainer";
import LowCashWarning, { offerLowCashWarning } from "./LowCashWarning";
import PurchaseReviewDialog from "./PurchaseReviewDialog";

const notice = () => store.getState().ui.snackbar;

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

it("keeps the quoted percentage consistent with the rate applied", () => {
  store.dispatch(delta({ dollarsPerkWh: 0.04 }));
  const closingCash = jest
    .spyOn(forecast, "forecastMonthClosingCashAtCustomerRate")
    .mockImplementation((_, rate) => (rate >= 0.0449 ? 1 : -1));
  try {
    store.dispatch(offerLowCashWarning());
    const warning = notice();
    expect(warning.detail).toBe("New rate 4.49¢/kWh");
    expect(warning.actionLabel).toBe("Raise rates 12.25%");
    warning.action!({} as React.MouseEvent<HTMLElement>);
    expect(store.getState().game.dollarsPerkWh).toBe(0.0449);
  } finally {
    closingCash.mockRestore();
  }
});

it("pauses in the stack, quotes the exact rate, and restores the previous speed", () => {
  store.dispatch(offerLowCashWarning());
  const warning = notice();
  expect(store.getState().game.speed).toBe("PAUSED");
  expect(store.getState().ui.dialog.open).toBe(false);
  expect(warning.message).toBe("Bankruptcy imminent");
  expect(warning.actionPlacement).toBe("secondary");
  expect(warning.actionLabel).toMatch(/^Raise rates [\d.,]+%$/);
  expect(warning.timeout).toBeNull();
  const price = Number(warning.detail!.match(/New rate ([\d.]+)¢\/kWh/)![1]);
  store.dispatch(setSpeed("FAST"));
  expect(store.getState().game.speed).toBe("PAUSED");
  warning.action!({} as React.MouseEvent<HTMLElement>);
  expect(store.getState().game.dollarsPerkWh).toBeCloseTo(price / 100, 10);
  expect(store.getState().game.speed).toBe("NORMAL");
  expect(notice().open).toBe(false);
});

it("dismisses without changing rates or resuming and offers again next month", () => {
  store.dispatch(offerLowCashWarning());
  store.dispatch(snackbarDismiss(notice().id!));
  expect(store.getState().game.dollarsPerkWh).toBe(0.001);
  expect(store.getState().game.speed).toBe("PAUSED");
  store.dispatch(offerLowCashWarning());
  expect(notice().open).toBe(false);

  store.dispatch(setSpeed("FAST"));
  expect(store.getState().game.speed).toBe("FAST");
  store.dispatch(
    delta({ date: { ...store.getState().game.date, monthsElapsed: 1 } }),
  );
  store.dispatch(offerLowCashWarning());
  expect(notice().open).toBe(true);
  expect(store.getState().game.lowCashWarningMonth).toBe(1);
});

it("keeps the clock paused after dismissing a bankruptcy warning and leaving Build", () => {
  store.dispatch(navigate("BUILD_GENERATORS"));
  store.dispatch(setSpeed("FAST"));
  expect(store.getState().game.speed).toBe("FAST");
  store.dispatch(offerLowCashWarning());
  expect(notice().message).toBe("Bankruptcy imminent");

  const before = store.getState().game;
  mapDispatchToProps(store.dispatch).dismissSnackbar(notice().id);
  expect(notice().open).toBe(false);
  store.dispatch(navigate("FACILITIES"));
  const after = store.getState().game;
  expect(after.speed).toBe("PAUSED");
  expect(after.dollarsPerkWh).toBe(before.dollarsPerkWh);
  expect(currentTick(after)?.cash).toBe(currentTick(before)?.cash);
});

it.each(["front", "queued"])(
  "offers a fresh quote when a replacement checkpoint clears the unresolved %s warning",
  (placement) => {
    const game: GameType = {
      ...store.getState().game,
      multiplayer: { seat: "host" },
      speed: "PAUSED",
    };
    store.dispatch(multiplayerSnapshot(game, true));
    store.dispatch(offerLowCashWarning());
    const warning = selectBankruptcyNotice(store.getState().ui);
    expect(warning?.action).toBeDefined();
    if (placement === "queued") {
      store.dispatch(
        snackbarOpen({
          open: true,
          message: "Copied",
          overModal: true,
          timeout: 500,
        }),
      );
    }
    expect(notice().message).toBe(
      placement === "queued" ? "Copied" : "Bankruptcy imminent",
    );

    store.dispatch(multiplayerSnapshot({ ...game }));
    expect(selectBankruptcyNotice(store.getState().ui)?.id).toBe(warning?.id);
    store.dispatch(multiplayerSnapshot({ ...game }, true));
    expect(selectBankruptcyNotice(store.getState().ui)).toBeUndefined();
    store.dispatch(offerLowCashWarning());
    expect(notice().message).toBe("Bankruptcy imminent");
    expect(notice().id).not.toBe(warning?.id);
    expect(notice().action).toBeDefined();
    expect(notice().action).not.toBe(warning?.action);
  },
);

it("remembers a dismissed warning when a shared-game snapshot replaces local state", () => {
  const game: GameType = {
    ...store.getState().game,
    multiplayer: { seat: "host" },
    speed: "PAUSED",
  };
  store.dispatch(multiplayerSnapshot(game, true));
  store.dispatch(offerLowCashWarning());
  expect(notice().message).toBe("Bankruptcy imminent");
  const id = notice().id!;
  store.dispatch(multiplayerSnapshot({ ...game }));
  store.dispatch(offerLowCashWarning());
  expect(notice().id).toBe(id);
  store.dispatch(snackbarDismiss(notice().id!));
  store.dispatch(multiplayerSnapshot({ ...game }, true));
  expect(store.getState().game.lowCashWarningMonth).toBe(0);
  store.dispatch(offerLowCashWarning());
  expect(notice().open).toBe(false);
});

it("opens automatically once under StrictMode and retains an existing pause", async () => {
  store.dispatch(setSpeed("PAUSED"));
  render(
    <Provider store={store}>
      <React.StrictMode>
        <LowCashWarning />
      </React.StrictMode>
    </Provider>,
  );
  await waitFor(() => expect(notice().message).toBe("Bankruptcy imminent"));
  expect(store.getState().ui.snackbarQueue).toBeUndefined();
  act(() => notice().action!({} as React.MouseEvent<HTMLElement>));
  expect(notice().open).toBe(false);
  expect(store.getState().game.speed).toBe("PAUSED");
});

it("refreshes a stale quote and withdraws the notice after manual recovery", async () => {
  render(
    <Provider store={store}>
      <LowCashWarning />
    </Provider>,
  );
  await waitFor(() => expect(notice().open).toBe(true));
  const previous = notice();

  act(() => {
    store.dispatch(delta({ dollarsPerkWh: 0.002 }));
    previous.action!({} as React.MouseEvent<HTMLElement>);
  });
  expect(store.getState().game.dollarsPerkWh).toBe(0.002);
  expect(notice().actionLabel).not.toBe(previous.actionLabel);

  act(() => store.dispatch(delta({ dollarsPerkWh: 10 })));
  await waitFor(() => expect(notice().open).toBe(false));
  expect(store.getState().game.speed).toBe("PAUSED");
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
  expect(notice().message).toBe("Bankruptcy imminent");
  expect(notice().detail).toMatch(/New rate/);
});

it("explains the board cap instead of offering a price that cannot be applied", () => {
  const game = createGame({ scenarioId: 104, seed: 123 });
  currentTick(game)!.cash = -1e12;
  store.dispatch(resume(game));
  store.dispatch(loaded());
  store.dispatch(offerLowCashWarning());
  const warning = notice();
  expect(warning.detail).toContain("Even the maximum rate");
  expect(warning.action).toBeUndefined();
  expect(warning.actionLabel).toBeUndefined();
  expect(warning.message).toBe("Bankruptcy imminent");
});

it("keeps a solvent forecast quiet and still raises a same-month shortfall", () => {
  store.dispatch(delta({ dollarsPerkWh: 10 }));
  store.dispatch(offerLowCashWarning());
  const { snackbar, dialog } = store.getState().ui;
  expect(dialog.open).toBe(false);
  expect(snackbar.open).toBe(false);
  expect(store.getState().game.speed).toBe("NORMAL");
  expect(store.getState().game.lowCashWarningMonth).toBeUndefined();

  store.dispatch(delta({ dollarsPerkWh: 0.001 }));
  store.dispatch(offerLowCashWarning());
  expect(notice().message).toBe("Bankruptcy imminent");
  expect(store.getState().game.lowCashWarningMonth).toBe(0);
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
  await waitFor(() => expect(notice().message).toBe("Bankruptcy imminent"));
  const warning = notice();
  expect(store.getState().game.dollarsPerkWh).toBe(0.001);
  const displayedRate =
    Number(warning.detail!.match(/New rate ([\d.]+)¢\/kWh/)![1]) / 100;
  expect(displayedRate).toBeCloseTo(latestRate, 10);
  act(() => warning.action!({} as React.MouseEvent<HTMLElement>));
  expect(store.getState().game.dollarsPerkWh).toBe(latestRate);
  expect(store.getState().game.speed).toBe("PAUSED");
  expect(onPurchase).not.toHaveBeenCalled();
});

it("quotes a local major-unit price while accepting the original USD rate", () => {
  const game = createGame({ scenarioId: 100, seed: 123 });
  game.location = { ...game.location, country: "India" };
  start(game);
  store.dispatch(offerLowCashWarning());
  const warning = notice();
  const localRate = Number(
    warning.detail!.match(/New rate ₹([\d.,]+)\/kWh/)![1].replace(/,/g, ""),
  );
  expect(warning.detail).not.toContain("¢");
  warning.action!({} as React.MouseEvent<HTMLElement>);
  expect(localRate / 89.854).toBeCloseTo(
    store.getState().game.dollarsPerkWh,
    10,
  );
});

it("restores a rejected co-op swipe and preserves newer gestures and runs", async () => {
  const game = { ...store.getState().game, multiplayer: { seat: "host" } };
  store.dispatch(multiplayerSnapshot(game, true));
  store.dispatch(offerLowCashWarning());
  const dispatchers = mapDispatchToProps(store.dispatch);
  const card = () => (
    <GameNotification
      game
      snackbar={notice()}
      speedDisabled={false}
      {...dispatchers}
    />
  );
  const view = render(card());
  const pointer = (type: string, clientX: number) =>
    fireEvent(
      screen.getByRole("alert"),
      Object.assign(new Event(type, { bubbles: true }), {
        pointerId: 1,
        button: 0,
        clientX,
        clientY: 8,
      }),
    );
  const swipe = () => {
    pointer("pointerdown", 8);
    pointer("pointerup", 98);
    act(() => jest.advanceTimersByTime(SWIPE_DISMISS_EXIT_MS));
  };
  let reject!: () => void;
  const runtime = {
    command: jest.fn(),
    activity: jest.fn(),
    leave: jest.fn(),
    submit: jest.fn(
      () =>
        new Promise<void>((_, fail) => {
          reject = () => fail(new Error("Pause declined"));
        }),
    ),
  };
  try {
    registerMultiplayerRuntime(runtime);
    swipe();
    expect(runtime.submit).toHaveBeenLastCalledWith({
      kind: "speed",
      speed: "PAUSED",
    });
    await act(async () => reject());
    expect(screen.getByRole("alert")).toBeVisible();
    expect(selectBankruptcyNotice(store.getState().ui)?.open).toBe(true);
    registerMultiplayerRuntime(undefined);
    swipe();
    expect(screen.getByRole("alert")).toBeVisible();
    registerMultiplayerRuntime(runtime);
    swipe();
    pointer("pointerdown", 8);
    pointer("pointermove", 34);
    await act(async () => reject());
    expect(screen.getByRole("alert")).toHaveStyle({
      transform: "translateX(26px)",
    });
    pointer("pointercancel", 34);
    swipe();
    act(() => {
      store.dispatch(multiplayerSnapshot({ ...game }, true));
      store.dispatch(offerLowCashWarning());
    });
    view.rerender(card());
    pointer("pointerdown", 8);
    pointer("pointermove", 30);
    await act(async () => reject());
    expect(screen.getByRole("alert")).toHaveStyle({
      transform: "translateX(22px)",
    });
    pointer("pointercancel", 30);
    runtime.submit.mockResolvedValueOnce(undefined);
    await act(async () => {
      swipe();
    });
    expect(selectBankruptcyNotice(store.getState().ui)).toBeUndefined();
  } finally {
    registerMultiplayerRuntime(undefined);
  }
});

it("refreshes a paused quote after switching display currency", async () => {
  const game = createGame({ scenarioId: 100, seed: 123 });
  game.location = { ...game.location, country: "India" };
  start(game);
  render(
    <Provider store={store}>
      <LowCashWarning />
    </Provider>,
  );
  await waitFor(() => expect(notice().detail).toContain("₹"));
  const paused = store.getState().game;
  try {
    act(() => {
      store.dispatch(changeSettings({ displayCurrency: "system" }));
    });
    await waitFor(() => expect(notice().detail).toContain("¢/kWh"));
    expect(store.getState().game).toBe(paused);
  } finally {
    act(() => {
      store.dispatch(changeSettings({ displayCurrency: "scenario" }));
    });
  }
});
