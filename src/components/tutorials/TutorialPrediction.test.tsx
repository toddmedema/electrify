import { fireEvent, render, screen } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { createGame } from "../../testing/Simulator";
import { currentTick } from "../../helpers/GameSelectors";
import { isStorage, type TutorialStepId } from "../../Types";
import { formatWattHours } from "../../helpers/Format";
import TutorialPrediction from "./TutorialPrediction";

it.each([true, false])(
  "reports actual supply after a prediction, shortfall=%s",
  (short) => {
    const game = createGame({ scenarioId: 0, seed: 249001 });
    const tick = currentTick(game)!;
    tick.supplyW = tick.demandW - (short ? 1e6 : 0);
    const store = configureStore({ reducer: { game: () => game } });
    const show = (step: TutorialStepId, reviewing = false) => (
      <Provider store={store}>
        <TutorialPrediction step={step} reviewing={reviewing} />
      </Provider>
    );
    const view = render(show("electricity.pauseSolar"));
    expect(
      screen.getByRole("group", { name: /Will Coal cover demand alone/ }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(screen.getByRole("button", { name: "Yes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(store.getState().game).toBe(game);
    view.rerender(show("electricity.resumeSolar", true));
    expect(screen.queryByText(/You predicted/)).toBeNull();
    view.rerender(show("electricity.resumeSolar"));
    expect(
      screen.getByText("You predicted Coal would cover demand."),
    ).toBeVisible();
    expect(
      screen.getByText(
        short
          ? "Forecast: Coal alone would fall short."
          : "Forecast: Coal would cover demand.",
      ),
    ).toBeVisible();
  },
);
it("lets players skip forecasting and change a choice without changing dispatch", () => {
  const game = createGame({ scenarioId: 2, seed: 249003 });
  const store = configureStore({ reducer: { game: () => game } });
  const show = (step: TutorialStepId) => (
    <Provider store={store}>
      <TutorialPrediction step={step} reviewing={false} />
    </Provider>
  );
  const view = render(show("generators.openBuild"));
  view.rerender(show("generators.watchConstruction"));
  expect(screen.queryByText(/You predicted/)).toBeNull();
  view.rerender(show("storage.inspectCharge"));
  fireEvent.click(screen.getByRole("button", { name: "No" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes" }));
  expect(screen.getByRole("button", { name: "No" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});
it("compares the stored energy after the dispatch experiment", () => {
  const game = createGame({ scenarioId: 2, seed: 249003 });
  const hydro = game.facilities.find(isStorage)!;
  hydro.currentWh = 70e6;
  const store = configureStore({ reducer: { game: () => game } });
  const show = (step: TutorialStepId) => (
    <Provider store={store}>
      <TutorialPrediction step={step} reviewing={false} />
    </Provider>
  );
  const view = render(show("storage.inspectCharge"));
  fireEvent.click(screen.getByRole("button", { name: "No" }));
  view.rerender(show("storage.watchCharge"));
  view.rerender(show("storage.prepareChallenge"));
  expect(
    screen.getByText(/You predicted Pumped Hydro wouldn’t charge/),
  ).toBeVisible();
  expect(screen.getByText(/Charge stayed at/)).toHaveTextContent(
    formatWattHours(hydro.currentWh),
  );
});
