import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { TUTORIALS } from "../data/Scenarios";
import { store } from "../Store";
import { CARD_TRANSITION_ANIMATION_MS } from "../Constants";
import Compositor, { Props } from "./Compositor";

jest.mock("./base/AudioContainer", () => () => null);
jest.mock("./base/VictoryDialogContainer", () => () => null);
jest.mock("./base/CampaignHandoverContainer", () => () => null);
jest.mock("./base/SaveTransitionDialog", () => () => null);
jest.mock("./base/DisplayNameDialogContainer", () => () => null);
jest.mock("./base/DataCenterGuide", () => () => null);
jest.mock("./base/LowCashWarning", () => () => null);
let mockScreenAttempts = 0;
let mockHelpAttempts = 0;
jest.mock("./views/NewGameContainer", () => {
  if (++mockScreenAttempts === 1) throw new Error("Screen download failed");
  return { __esModule: true, default: () => <p>Recovered screen</p> };
});
jest.mock("./base/ManualHelpPopover", () => {
  if (++mockHelpAttempts === 1) throw new Error("Help download failed");
  return { __esModule: true, default: () => <p>Recovered help</p> };
});
jest.mock("./views/SavedGames", () => ({
  __esModule: true,
  default: () => <p>Saved games list</p>,
}));
jest.mock("./base/MapWorkspace", () => () => {
  const [clicks, setClicks] = jest
    .requireActual<typeof import("react")>("react")
    .useState(0);
  return (
    <button onClick={() => setClicks(clicks + 1)}>
      Retained workspace {clicks}
    </button>
  );
});

it("keeps focus in feedback when the tutorial completion dialog finishes opening", async () => {
  jest.useFakeTimers();
  const state = store.getState();
  const props: Props = {
    card: { ...state.card, name: "FACILITIES" },
    settings: state.settings,
    ui: {
      ...state.ui,
      dialog: {
        open: true,
        title: "Mission complete",
        message: "Tutorial completed.",
        action: jest.fn(),
        actionLabel: "Next tutorial",
        tutorialComplete: true,
        notCancellable: true,
      },
    },
    transition: "next",
    scenarioId: 1,
    tutorialStep: -1,
    closeDialog: jest.fn(),
    closeSnackbar: jest.fn(),
    dismissSnackbar: jest.fn(),
    onTutorialStep: jest.fn(),
    onTutorialReview: jest.fn(),
  };
  const view = render(
    <Provider store={store}>
      <Compositor {...props} />
    </Provider>,
  );
  try {
    await act(async () => undefined);
    view.rerender(
      <Provider store={store}>
        <Compositor
          {...props}
          ui={{ ...props.ui, feedback: { source: "tutorial", scenarioId: 1 } }}
        />
      </Provider>,
    );
    const message = screen.getByRole("textbox", { name: "Your feedback" });
    expect(message).toHaveFocus();
    act(() => jest.advanceTimersByTime(1000));
    expect(message).toHaveFocus();
  } finally {
    view.unmount();
    jest.useRealTimers();
  }
});

it.each(["screen", "help"])(
  "contains a rejected %s download and preserves the app and game state",
  async (kind) => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    const state = store.getState();
    const props: Props = {
      card: {
        ...state.card,
        name: kind === "screen" ? "NEW_GAME" : "FACILITIES",
      },
      settings: state.settings,
      ui: state.ui,
      transition: "next",
      scenarioId: 1,
      tutorialStep: -1,
      closeDialog: jest.fn(),
      closeSnackbar: jest.fn(),
      dismissSnackbar: jest.fn(),
      onTutorialStep: jest.fn(),
      onTutorialReview: jest.fn(),
    };
    const compositor = React.createRef<Compositor>();
    const view = render(
      <Provider store={store}>
        <Compositor ref={compositor} {...props} />
      </Provider>,
    );
    const instance = compositor.current;
    try {
      // Flush the mocked import and React's Suspense retry before inspecting the screen.
      await act(async () => undefined);
      if (kind === "help") {
        const workspace = screen.getByRole("button", {
          name: "Retained workspace 0",
        });
        fireEvent.click(workspace);
        view.rerender(
          <Provider store={store}>
            <Compositor
              ref={compositor}
              {...props}
              ui={{ ...props.ui, manualHelpEntry: "Demand" }}
            />
          </Provider>,
        );
        await act(async () => undefined);
      }
      expect(screen.getByRole("dialog")).toHaveTextContent("couldn't load");
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await act(async () => undefined);
      expect(screen.getByText(`Recovered ${kind}`)).toBeVisible();
      expect(kind === "screen" ? mockScreenAttempts : mockHelpAttempts).toBe(2);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(compositor.current).toBe(instance);
      expect(store.getState()).toBe(state);
      const retainedScreen =
        kind === "help" ? "Retained workspace 1" : "Recovered screen";
      expect(screen.getByText(retainedScreen)).toBeInTheDocument();
      view.rerender(
        <Provider store={store}>
          <Compositor ref={compositor} {...props} />
        </Provider>,
      );
      expect(screen.getByText(retainedScreen)).toBeVisible();
    } finally {
      view.unmount();
      error.mockRestore();
    }
  },
);

it("reports each live tutorial objective once across review and help, and again on a new run", async () => {
  const state = store.getState();
  const props: Props = {
    card: { ...state.card, name: "FACILITIES" },
    settings: state.settings,
    ui: state.ui,
    transition: "next",
    scenarioId: 0,
    tutorialSteps: TUTORIALS[0].tutorialSteps,
    tutorialStep: 0,
    closeDialog: jest.fn(),
    closeSnackbar: jest.fn(),
    dismissSnackbar: jest.fn(),
    onTutorialStep: jest.fn(),
    onTutorialReview: jest.fn(),
  };
  const show = (tutorialStep: number, ui: Partial<Props["ui"]> = {}) => (
    <Provider store={store}>
      <Compositor
        {...props}
        tutorialStep={tutorialStep}
        ui={{ ...state.ui, ...ui }}
      />
    </Provider>
  );
  const { rerender } = render(show(0));
  await screen.findByRole("button", { name: "Retained workspace 0" });
  rerender(show(1));
  rerender(
    show(1, {
      tutorialReview: {
        step: 0,
        returnCard: "FACILITIES",
        returnSpeed: "PAUSED",
      },
    }),
  );
  rerender(show(1));
  rerender(show(1, { manualHelpEntry: "test" }));
  rerender(show(1));
  rerender(show(-2));
  rerender(show(0, { evidenceRunId: 1 }));
  expect(
    window.electrifyAnalyticsQueue
      ?.filter(({ name }) => name === "tutorial_step_view")
      .map(({ params }) => params),
  ).toEqual([
    expect.objectContaining({
      id: 0,
      tutorial_step: "01.01 electricity.inspectCoal",
    }),
    expect.objectContaining({
      id: 0,
      tutorial_step: "01.02 electricity.readOutput",
    }),
    expect.objectContaining({
      id: 0,
      tutorial_step: "01.01 electricity.inspectCoal",
    }),
  ]);
});

it("remounts the same Facilities workspace when the evidence run changes with no notices", async () => {
  const state = store.getState();
  const props: Props = {
    card: { ...state.card, name: "FACILITIES" },
    settings: state.settings,
    ui: state.ui,
    transition: "next",
    scenarioId: 1,
    tutorialStep: -1,
    closeDialog: jest.fn(),
    closeSnackbar: jest.fn(),
    dismissSnackbar: jest.fn(),
    onTutorialStep: jest.fn(),
    onTutorialReview: jest.fn(),
  };
  const workspace = (evidenceRunId?: number) => (
    <Provider store={store}>
      <Compositor {...props} ui={{ ...props.ui, evidenceRunId }} />
    </Provider>
  );
  const { rerender } = render(workspace());
  fireEvent.click(
    await screen.findByRole("button", { name: "Retained workspace 0" }),
  );
  rerender(workspace(0));
  expect(
    screen.getByRole("button", { name: "Retained workspace 1" }),
  ).toBeVisible();
  rerender(workspace(1));
  expect(
    screen.getByRole("button", { name: /^Retained workspace/ }),
  ).toHaveTextContent("Retained workspace 0");
});

it("starts a fresh loader when retry occurs before the previous loader exits", () => {
  jest.useFakeTimers();
  const mounted = jest.fn();
  function LoadingProbe() {
    React.useEffect(() => {
      mounted();
    }, []);
    return <div>Loading</div>;
  }
  const renderCard = jest
    .spyOn(
      Compositor.prototype as unknown as {
        renderCard: () => React.JSX.Element;
      },
      "renderCard",
    )
    .mockImplementation(function (this: Compositor) {
      return this.props.card.name === "LOADING" ? (
        <LoadingProbe />
      ) : (
        <div>Facilities</div>
      );
    });
  const state = store.getState();
  const props: Props = {
    card: { ...state.card, name: "LOADING", ts: 1 },
    settings: state.settings,
    ui: state.ui,
    transition: "next",
    scenarioId: 1,
    tutorialStep: 0,
    closeDialog: jest.fn(),
    closeSnackbar: jest.fn(),
    dismissSnackbar: jest.fn(),
    onTutorialStep: jest.fn(),
    onTutorialReview: jest.fn(),
  };
  const view = render(<Compositor {...props} />, {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  });
  try {
    expect(mounted).toHaveBeenCalledTimes(1);
    view.rerender(
      <Compositor
        {...props}
        card={{ ...props.card, name: "FACILITIES", ts: 2 }}
      />,
    );
    act(() => jest.advanceTimersByTime(CARD_TRANSITION_ANIMATION_MS / 2));
    view.rerender(
      <Compositor
        {...props}
        card={{ ...props.card, name: "LOADING", ts: 3 }}
      />,
    );
    expect(mounted).toHaveBeenCalledTimes(2);
    act(() => jest.advanceTimersByTime(CARD_TRANSITION_ANIMATION_MS));
    expect(mounted).toHaveBeenCalledTimes(2);
    view.rerender(
      <Compositor
        {...props}
        card={{ ...props.card, name: "LOADING", ts: 4 }}
      />,
    );
    expect(mounted).toHaveBeenCalledTimes(3);
  } finally {
    view.unmount();
    renderCard.mockRestore();
    jest.useRealTimers();
  }
});

it("keeps toast results visible through page clicks while allowing timeout and explicit dismissal", () => {
  jest.useFakeTimers();
  const focus = jest.spyOn(document, "hasFocus").mockReturnValue(true);
  const renderCard = jest
    .spyOn(
      Compositor.prototype as unknown as {
        renderCard: () => React.JSX.Element;
      },
      "renderCard",
    )
    .mockReturnValue(<button>Another mod action</button>);
  const state = store.getState();
  const closeSnackbar = jest.fn();
  const dismissSnackbar = jest.fn();
  const props: Props = {
    card: state.card,
    settings: state.settings,
    ui: {
      ...state.ui,
      snackbar: { id: 1, open: true, message: "Mod imported.", timeout: 10000 },
    },
    transition: "next",
    scenarioId: 1,
    tutorialStep: -1,
    closeDialog: jest.fn(),
    closeSnackbar,
    dismissSnackbar,
    onTutorialStep: jest.fn(),
    onTutorialReview: jest.fn(),
  };
  const view = render(<Compositor {...props} />);
  try {
    act(() => jest.advanceTimersByTime(1));
    fireEvent.click(screen.getByRole("button", { name: "Another mod action" }));
    expect(closeSnackbar).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(10000));
    expect(closeSnackbar).toHaveBeenCalledWith(1);
    expect(dismissSnackbar).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    expect(dismissSnackbar).toHaveBeenCalledWith(1);
  } finally {
    view.unmount();
    focus.mockRestore();
    renderCard.mockRestore();
    jest.useRealTimers();
  }
});

it("opens Saved games at once, with no loading message, while its code arrives", async () => {
  const state = store.getState();
  render(
    <Provider store={store}>
      <Compositor
        card={{ ...state.card, name: "SAVED_GAMES" }}
        settings={state.settings}
        ui={state.ui}
        transition="next"
        scenarioId={1}
        tutorialStep={-1}
        closeDialog={jest.fn()}
        closeSnackbar={jest.fn()}
        dismissSnackbar={jest.fn()}
        onTutorialStep={jest.fn()}
        onTutorialReview={jest.fn()}
      />
    </Provider>,
  );
  // Before the screen's chunk has resolved: the frame is already there, empty.
  expect(screen.getByText("Saved games")).toBeVisible();
  expect(screen.getByRole("button", { name: /back/i })).toBeVisible();
  expect(screen.queryByText(/loading/i)).toBeNull();
  expect(screen.queryByText("Saved games list")).toBeNull();
  expect(await screen.findByText("Saved games list")).toBeVisible();
  expect(screen.queryByText(/loading/i)).toBeNull();
});
