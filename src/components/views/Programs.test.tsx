import * as React from "react";
import { configureStore } from "@reduxjs/toolkit";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { createLiveGameReducer } from "../../LiveGameReducer";
import uiReducer from "../../reducers/UI";
import { createGame } from "../../testing/Simulator";
import Programs from "./Programs";
import { manualHelpOpen } from "../../reducers/UI";
import { emptyPolicies } from "../../helpers/Policies";
import {
  GameToolMemoryContext,
  useToolFocusMemory,
} from "../base/GameToolMemory";
import cardReducer, { initialCard } from "../../reducers/Card";
import { GameAppBar } from "../base/GameAppBar";

afterEach(() => {
  delete document.documentElement.dataset.controllerInput;
  jest.clearAllTimers();
  jest.useRealTimers();
});

function showPrograms(scenarioId: number, withAppBar = false) {
  jest.useFakeTimers();
  const game = {
    ...createGame({ scenarioId }),
    inGame: true,
    speed: "FAST" as const,
  };
  const store = configureStore({
    reducer: {
      game: createLiveGameReducer(),
      ui: uiReducer,
      card: cardReducer,
    },
    preloadedState: {
      game,
      card: {
        ...initialCard,
        name: withAppBar ? ("PROGRAMS" as const) : ("FACILITIES" as const),
      },
    },
  });
  const onClose = jest.fn();
  const view = render(
    <Provider store={store}>
      {withAppBar && (
        <GameAppBar
          game={game}
          onManual={jest.fn()}
          onNextTutorial={jest.fn()}
          onQuit={jest.fn()}
          onSettings={jest.fn()}
          onSpeedChange={jest.fn()}
        />
      )}
      <Programs onClose={onClose} />
    </Provider>,
  );
  return { store, onClose, ...view };
}

test("the embedded overview offers pricing without policies or a modal focus trap", () => {
  const { store } = showPrograms(3);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Electricity pricing" }),
  ).toBeVisible();
  expect(screen.getByRole("slider")).toBeEnabled();
  expect(store.getState().game.speed).toBe("FAST");
});

test("Escape dismisses the app menu before leaving an unsaved program decision", () => {
  const { store } = showPrograms(106, true);
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · Off" }),
  );
  fireEvent.change(screen.getByLabelText("Daily window"), {
    target: { value: "22" },
  });
  fireEvent.click(screen.getByRole("button", { name: "menu" }));
  const gameMenu = { name: "Game menu", exact: true };
  fireEvent.keyDown(screen.getByRole("dialog", gameMenu), { key: "Escape" });
  act(() => jest.advanceTimersByTime(300));
  expect(screen.queryByRole("dialog", gameMenu)).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Program details" })).toBeVisible();
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Daily window")).toHaveValue("22");
  expect(store.getState().game.speed).toBe("PAUSED");
  fireEvent.keyDown(
    screen.getByRole("heading", { name: "Time-of-use tariff" }),
    { key: "Escape" },
  );
  expect(
    screen.getByRole("region", { name: "Electricity pricing" }),
  ).toBeVisible();
  expect(store.getState().game.speed).toBe("FAST");
});

test("an embedded program decision pauses time and Escape returns to its overview", () => {
  const { store, onClose } = showPrograms(106);
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · Off" }),
  );
  expect(screen.getByRole("region", { name: "Program details" })).toBeVisible();
  expect(store.getState().game.speed).toBe("PAUSED");
  // A separate rail keeps ownership of its own Escape; only this decision's controls go Back.
  const outside = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(outside);
  expect(outside.defaultPrevented).toBe(false);
  expect(screen.getByRole("region", { name: "Program details" })).toBeVisible();
  fireEvent.keyDown(
    screen.getByRole("heading", { name: "Time-of-use tariff" }),
    { key: "Escape" },
  );
  expect(
    screen.getByRole("region", { name: "Electricity pricing" }),
  ).toBeVisible();
  expect(store.getState().game.speed).toBe("FAST");
  expect(onClose).not.toHaveBeenCalled();
});

test("manual help keeps ownership of Escape while a program decision is open", () => {
  const { store, onClose } = showPrograms(106);
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · Off" }),
  );
  act(() => store.dispatch(manualHelpOpen("Interties")));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("region", { name: "Program details" })).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
});

test("remembers a hidden program's draft and scroll while releasing its clock pause", () => {
  jest.useFakeTimers();
  const game = { ...createGame({ scenarioId: 106 }), speed: "FAST" as const };
  const store = configureStore({
    reducer: { game: createLiveGameReducer(), ui: uiReducer },
    preloadedState: { game },
  });
  const memory = new Map<string, unknown>();
  const onClose = jest.fn();
  const content = (shown: boolean, cache = memory) => (
    <Provider store={store}>
      <GameToolMemoryContext.Provider value={cache}>
        {shown && <Programs onClose={onClose} />}
      </GameToolMemoryContext.Provider>
    </Provider>
  );
  const view = render(content(true));
  const overview = screen.getByRole("region", { name: "Customer programs" });
  fireEvent.scroll(overview, { target: { scrollTop: 180 } });
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · Off" }),
  );
  fireEvent.change(screen.getByLabelText("Daily window"), {
    target: { value: "22" },
  });
  fireEvent.scroll(screen.getByRole("region", { name: "Program details" }), {
    target: { scrollTop: 95 },
  });
  expect(store.getState().game.speed).toBe("PAUSED");
  view.rerender(content(false));
  expect(store.getState().game.speed).toBe("FAST");
  view.rerender(content(true));
  expect(store.getState().game.speed).toBe("PAUSED");
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Daily window")).toHaveValue("22");
  expect(
    screen.getByRole("region", { name: "Program details" }).scrollTop,
  ).toBe(95);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(
    screen.getByRole("region", { name: "Customer programs" }).scrollTop,
  ).toBe(180);
  view.rerender(content(false));
  view.rerender(content(true, new Map()));
  expect(screen.queryByRole("region", { name: "Program details" })).toBeNull();
  expect(
    screen.getByRole("region", { name: "Customer programs" }).scrollTop,
  ).toBe(0);
});

test("restores the program decision Back button after Settings", async () => {
  jest.useFakeTimers();
  document.documentElement.dataset.controllerInput = "true";
  const game = createGame({ scenarioId: 106 });
  game.policies = emptyPolicies();
  Object.assign(game.policies.programs.timeOfUse, {
    tier: "On",
    startHour: 17,
  });
  const store = configureStore({
    reducer: { game: createLiveGameReducer(), ui: uiReducer },
    preloadedState: { game },
  });
  const memory = new Map<string, unknown>();
  function Workspace() {
    const ref = React.useRef<HTMLDivElement>(null);
    useToolFocusMemory(ref, memory, "Programs");
    return (
      <div ref={ref}>
        <button>Menu</button>
        <section data-game-tool="Programs">
          <Programs onClose={jest.fn()} />
        </section>
      </div>
    );
  }
  const content = (
    <Provider store={store}>
      <GameToolMemoryContext.Provider value={memory}>
        <Workspace />
      </GameToolMemoryContext.Provider>
    </Provider>
  );
  const view = render(content);
  fireEvent.click(
    screen.getByRole("button", { name: "Time-of-use tariff · On" }),
  );
  const action = screen.getByRole("button", { name: "Turn off next month" });
  expect(action).toBeEnabled();
  expect(action).toHaveFocus();
  const back = screen.getByRole("button", { name: "Back" });
  act(() => back.focus());
  expect(back).toHaveFocus();
  act(() => screen.getByRole("button", { name: "Menu" }).focus());
  view.rerender(<button>Settings</button>);
  expect(back).not.toBeInTheDocument();
  view.rerender(content);
  await act(async () => {
    jest.advanceTimersByTime(32);
  });
  expect(screen.getByRole("button", { name: "Back" })).toHaveFocus();
  expect(
    store.getState().game.policies!.programs.timeOfUse.pending,
  ).toBeUndefined();
});
