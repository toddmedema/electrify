import { Profiler } from "react";
import { act, render, screen } from "@testing-library/react";
import { configureStore, createAction } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { createGame } from "../../testing/Simulator";
import { TICK_MINUTES } from "../../Constants";
import { getDateFromMinute } from "../../helpers/DateTime";
import GameCard from "./GameCard";
import ScenarioChoiceDialog from "./ScenarioChoiceDialog";

it("keeps the frame and closed decision dialog idle until readiness changes", () => {
  const game = createGame({ scenarioId: 103, seed: 7 });
  game.inGame = true;
  const advance = createAction("advance");
  const leave = createAction("leave");
  const store = configureStore({
    reducer: {
      game: (state = game, action) => {
        if (advance.match(action))
          return {
            ...state,
            date: getDateFromMinute(
              state.date.minute + TICK_MINUTES,
              state.startingYear,
            ),
          };
        return leave.match(action) ? { ...state, inGame: false } : state;
      },
    },
  });
  const commits = jest.fn();
  render(
    <Provider store={store}>
      <Profiler id="frame" onRender={commits}>
        <GameCard>
          <span>Grid</span>
        </GameCard>
        <ScenarioChoiceDialog />
      </Profiler>
    </Provider>,
  );
  expect(screen.getByText("Grid")).toBeVisible();
  commits.mockClear();
  act(() => {
    store.dispatch(advance());
  });
  expect(commits).not.toHaveBeenCalled();
  act(() => {
    store.dispatch(leave());
  });
  expect(screen.queryByText("Grid")).toBeNull();
});
