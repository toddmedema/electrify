import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import uiReducer, { setPlanningMonth } from "../../reducers/UI";
import { createGame } from "../../testing/Simulator";
import { GameDate } from "./GameCalendar";
import AdvanceDialog from "./AdvanceDialog";
import PlanningBar from "./PlanningBar";

function setup() {
  const game = {
    ...createGame({ scenarioId: 108, seed: 263 }),
    inGame: true,
    speed: "PAUSED" as const,
  };
  const store = configureStore({
    reducer: { game: () => game, ui: uiReducer },
  });
  store.dispatch(setPlanningMonth(43));
  return store;
}
it.each(["analog", "digital"] as const)(
  "opens the date picker from the %s clock only when enabled",
  (clockType) => {
    const game = setup().getState().game;
    const onAdvance = jest.fn();
    const view = render(
      <GameDate
        clockType={clockType}
        date={game.date}
        location={game.location}
      />,
    );
    expect(screen.queryByRole("button", { name: "Advance time" })).toBeNull();
    view.rerender(
      <GameDate
        clockType={clockType}
        date={game.date}
        location={game.location}
        onAdvance={onAdvance}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Advance time" }));
    expect(onAdvance).toHaveBeenCalled();
  },
);
it("accepts pinned, next and chosen months while rejecting invalid years", () => {
  const store = setup();
  const onClose = jest.fn();
  render(
    <Provider store={store}>
      <AdvanceDialog onClose={onClose} />
    </Provider>,
  );
  expect(
    screen.getByRole("button", { name: "Run through Aug 2026" }),
  ).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: /Next month/ }));
  expect(
    screen.getByRole("button", { name: "Run through Feb 2023" }),
  ).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Year"), {
    target: { value: "2020" },
  });
  expect(
    screen.getByRole("button", { name: "Run through month" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Year"), {
    target: { value: "2024" },
  });
  fireEvent.change(screen.getByLabelText("Month"), { target: { value: "6" } });
  fireEvent.click(screen.getByRole("button", { name: "Run through Jul 2024" }));
  expect(store.getState().ui.advanceMonth).toBe(18);
  expect(store.getState().ui.planningMonth).toBe(18);
  expect(onClose).toHaveBeenCalled();
});
it("keeps a paused advance cancellable without losing its pin", () => {
  const store = setup();
  render(
    <Provider store={store}>
      <PlanningBar
        busy={false}
        viewing={false}
        onInspect={jest.fn()}
        onReturn={jest.fn()}
      />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Advance" }));
  fireEvent.click(screen.getByRole("button", { name: "Run through Aug 2026" }));
  expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(store.getState().ui.advanceMonth).toBeUndefined();
  expect(store.getState().ui.planningMonth).toBe(43);
});
