import { configureStore, createAction } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createGame } from "../../testing/Simulator";
import { EMPTY_HISTORY } from "../../helpers/DateTime";
import uiReducer, {
  setPlanningComparison,
  advanceThroughMonth,
  completeMonthAdvance,
  setPlanningMonth,
} from "../../reducers/UI";
import cardReducer from "../../reducers/Card";
import PlanningOutcome from "./PlanningOutcome";

it("reports a healthy settled month separately from both purchase estimates and links to Events", () => {
  const game = createGame({ scenarioId: 100 });
  const close = createAction("test/settled");
  const store = configureStore({
    reducer: {
      card: cardReducer,
      ui: uiReducer,
      game: (state: typeof game = game, action: { type: string }) =>
        close.match(action)
          ? {
              ...state,
              speed: "PAUSED" as const,
              date: { ...state.date, monthsElapsed: 1 },
              monthlyHistory: [
                {
                  ...EMPTY_HISTORY,
                  month: 1,
                  year: 2020,
                  cash: 3e6,
                  demandWh: 1200,
                  supplyWh: 1200,
                  minimumSupplyMarginW: 12e6,
                },
              ],
            }
          : state,
    },
  });
  store.dispatch(setPlanningMonth(0));
  store.dispatch(
    setPlanningComparison({
      month: 0,
      financed: true,
      commissionedMinute: 0,
      baseline: { minimumMarginW: -10e6, unservedWh: 100, closingCash: 5e6 },
      proposed: { minimumMarginW: 9e6, unservedWh: 0, closingCash: 4e6 },
    }),
  );
  render(
    <Provider store={store}>
      <PlanningOutcome month={0} busy={false} />
    </Provider>,
  );
  expect(screen.queryByRole("button", { name: /Results/ })).toBeNull();
  act(() => {
    store.dispatch(advanceThroughMonth(0));
    store.dispatch(completeMonthAdvance(0));
    store.dispatch(close());
  });
  expect(
    screen.getByRole("dialog", { name: "Jan 2020 results" }),
  ).toBeVisible();
  expect(screen.getByText("You met all demand.")).toBeVisible();
  expect(
    screen.getByRole("row", { name: /Without project/ }),
  ).toHaveTextContent("$5M");
  expect(screen.getByRole("row", { name: /With project/ })).toHaveTextContent(
    "$4M",
  );
  expect(screen.getByRole("row", { name: /Actual/ })).toHaveTextContent("$3M");
  fireEvent.click(screen.getByRole("button", { name: "Events" }));
  expect(store.getState().card.name).toBe("EVENTS");
});
