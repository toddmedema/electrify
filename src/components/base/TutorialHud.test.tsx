import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import TutorialHud, {
  TutorialHudProps,
  PresentedTutorialStep,
} from "./TutorialHud";
import TutorialPrompt, {
  TutorialFleetPrompt,
} from "../tutorials/TutorialPrompt";
import {
  resetInputPresentation,
  updateInputPresentation,
} from "../../desktop/InputPresentation";

afterEach(() => resetInputPresentation());

// Fake timers and nodes added outside React must not leak into later tests when one fails.
const attached: Element[] = [];
function attach(...nodes: Element[]) {
  document.body.append(...nodes);
  attached.push(...nodes);
}
afterEach(() => {
  jest.useRealTimers();
  attached.splice(0).forEach((node) => node.remove());
});

function objective(
  overrides: Partial<PresentedTutorialStep> = {},
): PresentedTutorialStep {
  return {
    card: "FACILITIES",
    target: "#tutorial-target",
    action: "Tap the target",
    content: <TutorialPrompt text="Keep supply above demand." />,
    ...overrides,
  };
}

function props(overrides: Partial<TutorialHudProps> = {}): TutorialHudProps {
  return {
    desktop: false,
    onBack: jest.fn(),
    onNext: jest.fn(),
    step: objective(),
    stepIndex: 0,
    totalSteps: 3,
    canGoBack: false,
    ...overrides,
  };
}

describe("TutorialHud", () => {
  // Jest does not load SCSS. Supply the ring's styles for the geometry tests.
  const ringStyles = document.createElement("style");
  beforeEach(() => {
    ringStyles.textContent =
      ".tutorialTargetRing { border: 3px solid blue; --tutorial-ring-gap: 4px; }";
    document.head.append(ringStyles);
  });
  afterEach(() => ringStyles.remove());

  it.each([
    ["manual", {}, true],
    ["optional state advance", { continueOn: () => false }, false],
    ["optional control advance", { continueOnClick: "#tool" }, false],
    ["required state action", { advanceOn: () => false }, false],
    ["required dispatched action", { advanceOnAction: "game/setSpeed" }, false],
    [
      "capstone",
      {
        capstone: {
          success: () => false,
          successMessage: { promptId: "forecasting.succeeded" },
          failureMessage: { promptId: "forecasting.failed" },
        },
      },
      false,
    ],
  ] as [string, Partial<PresentedTutorialStep>, boolean][])(
    "reserves the desktop background sweep for manual steps (%s)",
    (_name, overrides, manual) => {
      jest.useFakeTimers();
      render(
        <TutorialHud
          {...props({ desktop: true, step: objective(overrides) })}
        />,
      );
      act(() => jest.advanceTimersByTime(6000));
      const sweep = screen.queryByTestId("tutorial-hud-sweep");
      expect(sweep !== null).toBe(manual);
      expect(screen.queryByText(/when you’re ready\./)).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("tutorial-next-pulse"),
      ).not.toBeInTheDocument();
    },
  );

  it.each(["Next", "Start final challenge"])(
    "keeps the %s button pulse in sheet mode without a background sweep or extra text",
    (nextLabel) => {
      jest.useFakeTimers();
      render(<TutorialHud {...props({ step: objective({ nextLabel }) })} />);
      expect(screen.queryByText(/when you’re ready\./)).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("tutorial-hud-sweep"),
      ).not.toBeInTheDocument();
      act(() => jest.advanceTimersByTime(6000));
      expect(screen.getByTestId("tutorial-next-pulse")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: nextLabel })).toHaveClass(
        "MuiButton-contained",
      );
      expect(
        screen.getByRole("button", { name: nextLabel }),
      ).toHaveAccessibleDescription("");
    },
  );

  it.each([true, false])(
    "waits six seconds and resets attention on every new step (desktop=%s)",
    (desktop) => {
      jest.useFakeTimers();
      const cue = desktop ? "tutorial-hud-sweep" : "tutorial-next-pulse";
      const first = objective();
      const second = objective();
      const hudProps = props({ desktop, step: first });
      const { rerender } = render(<TutorialHud {...hudProps} />);
      act(() => jest.advanceTimersByTime(5999));
      expect(screen.queryByTestId(cue)).not.toBeInTheDocument();
      rerender(<TutorialHud {...hudProps} step={second} stepIndex={1} />);
      act(() => jest.advanceTimersByTime(1));
      expect(screen.queryByTestId(cue)).not.toBeInTheDocument();
      act(() => jest.advanceTimersByTime(5998));
      expect(screen.queryByTestId(cue)).not.toBeInTheDocument();
      act(() => jest.advanceTimersByTime(1));
      expect(screen.getByTestId(cue)).toBeInTheDocument();
      rerender(<TutorialHud {...hudProps} stepIndex={2} />);
      expect(screen.queryByTestId(cue)).not.toBeInTheDocument();
      act(() => jest.advanceTimersByTime(6000));
      expect(screen.getByTestId(cue)).toBeInTheDocument();
      rerender(<TutorialHud {...hudProps} step={second} stepIndex={1} />);
      rerender(<TutorialHud {...hudProps} stepIndex={2} />);
      expect(screen.queryByTestId(cue)).not.toBeInTheDocument();
      act(() => jest.advanceTimersByTime(5999));
      expect(screen.queryByTestId(cue)).not.toBeInTheDocument();
      act(() => jest.advanceTimersByTime(1));
      expect(screen.getByTestId(cue)).toBeInTheDocument();
    },
  );

  it("uses controller wording in the objective and its teaching prompt", () => {
    act(() => updateInputPresentation({ active: true, connected: true }));
    render(
      <TutorialHud
        {...props({
          step: objective({
            content: (
              <TutorialPrompt text="Tap Build to inspect construction." />
            ),
          }),
        })}
      />,
    );
    expect(screen.getByText("Select the target")).toBeInTheDocument();
    expect(
      screen.getByText("Select Build to inspect construction."),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("TouchAppOutlinedIcon"),
    ).not.toBeInTheDocument();
    act(() => updateInputPresentation({ active: false }));
    expect(screen.getByText("Tap the target")).toBeInTheDocument();
  });

  it("shows the Fleet controller bindings as accessible glyphs and follows remaps", () => {
    act(() =>
      updateInputPresentation({
        active: true,
        connected: true,
        glyphs: {
          confirm: { label: "A" },
          speedDown: { label: "LB" },
          speedUp: { label: "RB" },
        },
      }),
    );
    render(<TutorialFleetPrompt />);
    for (const name of ["A", "LB", "RB"])
      expect(screen.getByRole("img", { name })).toBeInTheDocument();

    act(() =>
      updateInputPresentation({ glyphs: { confirm: { label: "Cross" } } }),
    );
    expect(screen.getByRole("img", { name: "Cross" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "A" })).not.toBeInTheDocument();
    expect(
      screen.getByText(/left bumper or the right bumper/),
    ).toBeInTheDocument();

    act(() => updateInputPresentation({ active: false }));
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText(/The map shows where/)).toBeInTheDocument();
  });

  it.each([
    ["Efficiency rebates", { continueOnClick: "#preferred-action" }],
    ["Required action", { advanceOn: () => false }],
    [
      "Preferred action",
      {
        advanceOn: () => false,
        controllerFocusTarget: "#preferred-action",
      },
    ],
  ] as [string, Partial<PresentedTutorialStep>][])(
    "focuses %s as the controller's first action",
    async (name, rule) => {
      jest.useFakeTimers();
      jest
        .spyOn(HTMLElement.prototype, "getClientRects")
        .mockReturnValue([{}] as unknown as DOMRectList);
      try {
        act(() => updateInputPresentation({ active: true, connected: true }));
        render(
          <>
            <div id="tutorial-target">
              <button disabled>Unavailable</button>
              <button tabIndex={-1}>Required action</button>
            </div>
            <button id="preferred-action">
              {rule.continueOnClick ? "Efficiency rebates" : "Preferred action"}
            </button>
            <TutorialHud {...props({ step: objective(rule) })} />
          </>,
        );
        await act(async () => {
          jest.advanceTimersByTime(20);
        });
        expect(screen.getByRole("button", { name })).toHaveFocus();
        expect(screen.queryByRole("button", { name: "Next" }) !== null).toBe(
          !!rule.continueOnClick,
        );
      } finally {
        jest.restoreAllMocks();
      }
    },
  );
  it("asks controller players to move sliders rather than drag them", () => {
    act(() => updateInputPresentation({ active: true, connected: true }));
    render(
      <TutorialHud
        {...props({
          step: objective({
            action: "Drag the rate slider below the market price",
            content: <TutorialPrompt text="Then drag it back and tap 1×." />,
          }),
        })}
      />,
    );
    expect(
      screen.getByText("Move the rate slider below the market price"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Then move it back and select 1×."),
    ).toBeInTheDocument();
  });
  it("names a deliberate challenge transition without advancing from unrelated controls", async () => {
    const user = userEvent.setup();
    const hudProps = props({
      desktop: true,
      step: objective({ nextLabel: "Start final challenge" }),
    });
    render(
      <>
        <button>1×</button>
        <TutorialHud {...hudProps} />
      </>,
    );
    expect(
      screen.getByRole("button", { name: "Start final challenge" }),
    ).toHaveAccessibleDescription("");
    expect(screen.queryByTestId("tutorial-hud-sweep")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "1×" }));
    expect(hudProps.onNext).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Start final challenge" }),
    );
    expect(hudProps.onNext).toHaveBeenCalledTimes(1);
  });
  it("lets a control handle its navigation while Next retains its fallback action", async () => {
    const user = userEvent.setup();
    const onAutoAdvance = jest.fn();
    const hudProps = props({
      step: objective({ continueOnClick: "#tool" }),
      onAutoAdvance,
    });
    render(
      <>
        <button id="tool">Open tool</button>
        <TutorialHud {...hudProps} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Open tool" }));
    expect(onAutoAdvance).toHaveBeenCalledTimes(1);
    expect(hudProps.onNext).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(hudProps.onNext).toHaveBeenCalledTimes(1);
    expect(onAutoAdvance).toHaveBeenCalledTimes(1);
  });
  it("continues on explicit UI controls, including keyboard activation, and cleans up", async () => {
    const user = userEvent.setup();
    const hudProps = props({ step: objective({ continueOnClick: "#tab" }) });
    const { rerender } = render(
      <>
        <button id="tab">
          <span>Interties</span>
        </button>
        <button>Unrelated</button>
        <TutorialHud {...hudProps} />
      </>,
    );
    await user.click(screen.getByText("Unrelated"));
    expect(hudProps.onNext).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Interties" }).focus();
    await user.keyboard("{Enter}");
    expect(hudProps.onNext).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Next" })).toBeVisible();
    // The deed is the step's main call to action; Next is only its quiet fallback
    expect(screen.getByRole("button", { name: "Next" })).not.toHaveClass(
      "MuiButton-contained",
    );
    rerender(
      <>
        <button id="tab">Interties</button>
        <TutorialHud {...hudProps} step={objective()} />
      </>,
    );
    await user.click(screen.getByText("Interties"));
    expect(hudProps.onNext).toHaveBeenCalledTimes(1);
  });

  it("ignores disabled controls and cancels a click when its action removes the objective", async () => {
    const user = userEvent.setup();
    const hudProps = props({ step: objective({ continueOnClick: "#tab" }) });
    const { rerender } = render(
      <>
        <button id="tab" disabled>
          Interties
        </button>
        <TutorialHud {...hudProps} />
      </>,
    );
    await user.click(screen.getByText("Interties"));
    expect(hudProps.onNext).not.toHaveBeenCalled();
    rerender(
      <>
        <button id="tab" onClick={() => rerender(<span>Finished</span>)}>
          Interties
        </button>
        <TutorialHud {...hudProps} />
      </>,
    );
    await user.click(screen.getByText("Interties"));
    expect(hudProps.onNext).not.toHaveBeenCalled();
  });

  it("does not count a click on a required purchase gate", async () => {
    const user = userEvent.setup();
    const hudProps = props({
      step: objective({ continueOnClick: "button", advanceOn: () => false }),
    });
    render(
      <>
        <button>Buy</button>
        <TutorialHud {...hudProps} />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Buy" }));
    expect(hudProps.onNext).not.toHaveBeenCalled();
  });

  it("exposes the current step, progress and ordinary navigation", async () => {
    const user = userEvent.setup();
    const hudProps = props({ desktop: true, canGoBack: true, stepIndex: 1 });
    const { rerender } = render(<TutorialHud {...hudProps} />);

    expect(
      screen.getByRole("region", { name: "Step 2 of 3" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Step 2 of 3" }),
    ).toHaveTextContent("2/3");
    expect(screen.getByText("Keep supply above demand.")).toBeInTheDocument();
    expect(screen.getByText("Tap the target")).toBeInTheDocument();
    expect(
      screen
        .getByText("Keep supply above demand.")
        .compareDocumentPosition(screen.getByText("Tap the target")),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    expect(screen.getByRole("button", { name: "Next" })).toHaveClass(
      "MuiButton-contained",
    );
    expect(
      screen.getByRole("button", { name: "Next" }),
    ).toHaveAccessibleDescription("");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    rerender(<TutorialHud {...hudProps} stepIndex={2} />);
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
    expect(hudProps.onBack).toHaveBeenCalledTimes(1);
    expect(hudProps.onNext).toHaveBeenCalledTimes(1);
  });

  it("has no redundant Next for gates", () => {
    render(
      <TutorialHud
        {...props({
          step: objective({
            advanceOn: () => false,
          }),
        })}
      />,
    );

    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.queryByRole("button", { name: /hint/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByText("Complete objective")).toBeNull();
  });

  it("offers Resume while reviewing an earlier action gate", async () => {
    const user = userEvent.setup();
    const hudProps = props({
      reviewNextLabel: "Resume",
      step: objective({ advanceOn: () => true }),
    });
    render(<TutorialHud {...hudProps} />);
    expect(
      screen.getByRole("region", { name: "Reviewing 1 of 3" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(hudProps.onNext).toHaveBeenCalledTimes(1);
  });

  it("delays target reminders and clears them for an untargeted capstone", () => {
    jest.useFakeTimers();
    const target = document.createElement("button");
    target.id = "tutorial-target";
    attach(target);

    const hudProps = props({ step: objective({ advanceOn: () => false }) });
    const { rerender, unmount } = render(<TutorialHud {...hudProps} />);
    expect(target).toHaveClass("tutorialTarget");
    expect(target).not.toHaveClass("tutorialTargetReminder");
    const ring = screen.getByTestId("tutorial-target-ring");
    expect(ring).toBeInTheDocument();
    // One pulse right away points out where to act, before the slower reminder starts
    expect(ring).toHaveClass("tutorialTargetRingIntro");

    act(() => jest.advanceTimersByTime(9_999));
    expect(target).not.toHaveClass("tutorialTargetReminder");
    act(() => jest.advanceTimersByTime(1));
    expect(target).toHaveClass("tutorialTargetReminder");
    expect(ring).toHaveClass("tutorialTargetRingPulse");
    expect(ring).not.toHaveClass("tutorialTargetRingIntro");

    rerender(
      <TutorialHud
        {...hudProps}
        step={objective({
          target: undefined,
          capstone: {
            success: () => false,
            successMessage: { promptId: "forecasting.succeeded" },
            failureMessage: { promptId: "forecasting.failed" },
          },
        })}
      />,
    );
    expect(target).not.toHaveClass("tutorialTarget");
    expect(screen.queryByTestId("tutorial-target-ring")).toBeNull();
    expect(
      screen.getByRole("region", { name: /Your turn/ }),
    ).toBeInTheDocument();

    unmount();
  });

  it("keeps a manual step’s reading target static while Next asks for action", () => {
    jest.useFakeTimers();
    const target = document.createElement("div");
    target.id = "tutorial-target";
    attach(target);
    const { unmount } = render(<TutorialHud {...props()} />);
    const ring = screen.getByTestId("tutorial-target-ring");
    expect(target).toHaveClass("tutorialTarget");
    expect(ring).toHaveClass("tutorialTargetRing-static");
    expect(ring).not.toHaveClass("tutorialTargetRingIntro");
    act(() => jest.advanceTimersByTime(10_000));
    expect(target).not.toHaveClass("tutorialTargetReminder");
    expect(ring).not.toHaveClass("tutorialTargetRingPulse");
    unmount();
  });

  // jsdom lays nothing out, so these tests stub the target's box. The viewport is 1024x768 and
  // no ancestor clips, so the clipping bounds are the viewport itself.
  function stubRect(
    element: Element,
    left: number,
    top: number,
    right: number,
    bottom: number,
  ) {
    element.getBoundingClientRect = () =>
      ({
        left,
        top,
        right,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
  }

  it("reveals the first choice once and leaves subsequent player scrolling alone", () => {
    jest.useFakeTimers();
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    Object.defineProperties(scroller, {
      scrollHeight: { value: 1600 },
      clientHeight: { value: 400 },
    });
    stubRect(scroller, 0, 100, 500, 500);
    const targets = [600, 1000].map((top) => {
      const target = document.createElement("button");
      target.className = "purchase-choice";
      target.getBoundingClientRect = () =>
        ({
          left: 0,
          right: 500,
          top: top - scroller.scrollTop,
          bottom: top + 44 - scroller.scrollTop,
          width: 500,
          height: 44,
        }) as DOMRect;
      scroller.appendChild(target);
      return target;
    });
    attach(scroller);
    const { unmount } = render(
      <TutorialHud
        {...props({ step: objective({ target: ".purchase-choice" }) })}
      />,
    );
    act(() => jest.advanceTimersByTime(500));
    expect(scroller.scrollTop).toBe(144);
    expect(targets[0].getBoundingClientRect().bottom).toBe(500);
    scroller.scrollTop = 0;
    act(() => jest.advanceTimersByTime(1000));
    expect(scroller.scrollTop).toBe(0);
    // Responsive CSS can move a target without replacing its node. A settled resize
    // should reveal it once more, while later manual scrolling remains respected.
    act(() => window.dispatchEvent(new Event("resize")));
    act(() => jest.advanceTimersByTime(500));
    expect(scroller.scrollTop).toBe(144);
    scroller.scrollTop = 0;
    act(() => jest.advanceTimersByTime(1000));
    expect(scroller.scrollTop).toBe(0);
    unmount();
  });

  it.each([
    [true, true],
    [false, true],
    [true, false],
  ])(
    "reveals overlapping targets (%s) above a floating dock only inside the stage (%s)",
    (overlaps, inStage) => {
      jest.useFakeTimers();
      const scroller = document.createElement("div");
      scroller.className = inStage ? "gameStage" : "";
      scroller.style.overflowY = "auto";
      Object.defineProperties(scroller, {
        scrollHeight: { value: 1600 },
        clientHeight: { value: 600 },
      });
      stubRect(scroller, 0, 100, 500, 700);
      const target = document.createElement("div");
      target.id = "tutorial-target";
      target.getBoundingClientRect = () =>
        ({
          left: 0,
          right: 500,
          top: 550 - scroller.scrollTop,
          bottom: 650 - scroller.scrollTop,
          width: 500,
          height: 100,
        }) as DOMRect;
      scroller.appendChild(target);
      const dock = document.createElement("nav");
      dock.id = "navfooter";
      dock.className = "gameActionDock";
      stubRect(dock, overlaps ? 200 : 600, 600, overlaps ? 300 : 700, 680);
      attach(scroller, dock);
      render(<TutorialHud {...props()} />);
      act(() => jest.advanceTimersByTime(500));
      expect(scroller.scrollTop).toBe(overlaps && inStage ? 50 : 0);
      const ring = screen.getByTestId("tutorial-target-ring");
      expect(
        Number.parseFloat(ring.style.top) +
          Number.parseFloat(ring.style.height),
      ).toBe(overlaps && inStage ? 600 : 650);
    },
  );

  it("gives the ring a small gap when the control is not flush with a clipping edge", () => {
    const target = document.createElement("div");
    target.id = "tutorial-target";
    stubRect(target, 200, 150, 400, 250);
    attach(target);

    const { unmount } = render(<TutorialHud {...props()} />);
    const ring = screen.getByTestId("tutorial-target-ring");
    expect(ring).toBeInTheDocument();
    // 4px gap plus the 3px line on every side.
    expect(ring.style.left).toBe("193px");
    expect(ring.style.top).toBe("143px");
    expect(ring.style.width).toBe("214px");
    expect(ring.style.height).toBe("114px");

    unmount();
  });

  it("keeps every side of the ring visible when the control runs edge to edge", () => {
    const target = document.createElement("div");
    target.id = "tutorial-target";
    // Flush with the viewport's left and right, like the facilities chart on a phone or in a
    // pane. An outline lost its sides here; the ring must not.
    stubRect(target, 0, 150, 1024, 250);
    attach(target);

    const { unmount } = render(<TutorialHud {...props()} />);
    const ring = screen.getByTestId("tutorial-target-ring");
    expect(ring).toBeInTheDocument();
    // No room outside on the left and right, so the ring frames the control from inside on
    // every side rather than sitting outside it on two and on top of it on the others.
    expect(ring.style.top).toBe("150px");
    expect(ring.style.height).toBe("100px");
    expect(ring.style.left).toBe("0px");
    expect(ring.style.width).toBe("1024px");

    unmount();
  });

  it("tracks moving targets on every animation frame and stops after unmount", () => {
    let nextFrame: FrameRequestCallback | undefined;
    const requestFrame = jest
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        nextFrame = callback;
        return 1;
      });
    const cancelFrame = jest.spyOn(window, "cancelAnimationFrame");
    const target = document.createElement("div");
    target.id = "tutorial-target";
    stubRect(target, 200, 150, 400, 250);
    attach(target);

    const { unmount } = render(<TutorialHud {...props()} />);
    const ring = screen.getByTestId("tutorial-target-ring");
    // Scroll motion must be reflected at the next paint, including frames less than 66ms
    // apart. This also covers pane dragging and layout animation without scroll events.
    for (const [time, top] of [
      [16, 130],
      [32, 110],
      [48, 90],
    ]) {
      stubRect(target, 200, top, 400, top + 100);
      const frame = nextFrame!;
      act(() => frame(time));
      expect(ring.style.top).toBe(`${top - 7}px`);
    }

    unmount();
    expect(cancelFrame).toHaveBeenCalledWith(1);
    expect(screen.queryByTestId("tutorial-target-ring")).toBeNull();
    requestFrame.mockRestore();
    cancelFrame.mockRestore();
  });

  it("docks a targetless prompt beside an open tool window", () => {
    jest.useFakeTimers();
    render(
      <div className="app_container" data-testid="game-frame">
        <main className="base_main">
          <div id="appbar" data-testid="game-bar">
            <div id="speedChangeButtons" data-testid="speed-controls" />
          </div>
          <section className="gameToolPanel" aria-label="Fleet" />
        </main>
        <TutorialHud
          {...props({ desktop: true, step: objective({ target: undefined }) })}
        />
      </div>,
    );
    const app = screen.getByTestId("game-frame");
    const bar = screen.getByTestId("game-bar");
    const speed = screen.getByTestId("speed-controls");
    const fleet = screen.getByRole("region", { name: "Fleet" });
    const prompt = screen.getByRole("region", { name: /Step/ });
    stubRect(app, 0, 0, 1024, 768);
    stubRect(bar, 0, 0, 1024, 60);
    stubRect(speed, 800, 0, 1000, 60);
    stubRect(fleet, 680, 68, 1000, 530);
    stubRect(prompt, 0, 0, 360, 160);

    act(() => jest.advanceTimersByTime(17));
    expect(prompt).toHaveAttribute("data-placement", "bottom");
    expect(
      parseFloat(prompt.style.getPropertyValue("--tutorial-left")) + 360,
    ).toBeLessThanOrEqual(fleet.getBoundingClientRect().left);

    stubRect(fleet, 12, 68, 1012, 530);
    act(() => jest.advanceTimersByTime(17));
    // The fleet window covers every clear spot. The card still docks under speed,
    // fixed, instead of taking a row above the game.
    expect(prompt).toHaveAttribute("data-placement", "bottom");
    expect(prompt.style.getPropertyValue("--tutorial-top")).toBe("72px");
    expect(prompt.style.getPropertyValue("--tutorial-left")).toBe("640px");
  });

  it("moves one floating prompt with its target and restores the header when the target is gone", () => {
    jest.useFakeTimers();
    const target = document.createElement("button");
    target.id = "tutorial-target";
    stubRect(target, 450, 590, 510, 630);
    const alternative = document.createElement("button");
    alternative.id = "alternate-target";
    alternative.style.visibility = "hidden";
    stubRect(alternative, 800, 430, 860, 470);
    attach(target, alternative);
    const step = objective({ target: "#tutorial-target, #alternate-target" });
    const hudProps = props({ desktop: true, step });
    const { rerender } = render(<TutorialHud {...hudProps} />);
    const prompt = screen.getByRole("region", { name: /Step/ });
    stubRect(prompt, 0, 0, 360, 160);

    act(() => jest.advanceTimersByTime(17));
    expect(prompt).toHaveAttribute("data-placement", "top");
    expect(screen.getAllByTestId("tutorial-target-ring")).toHaveLength(1);
    expect(prompt.style.getPropertyValue("--tutorial-top")).toBe("411px");
    stubRect(target, 450, 570, 510, 610);
    act(() => jest.advanceTimersByTime(17));
    expect(prompt.style.getPropertyValue("--tutorial-top")).toBe("391px");

    stubRect(target, 450, 800, 510, 840);
    act(() => jest.advanceTimersByTime(17));
    expect(prompt).not.toHaveAttribute("data-placement");
    expect(prompt.style.getPropertyValue("--tutorial-top")).toBe("");

    stubRect(target, 450, 590, 510, 630);
    act(() => jest.advanceTimersByTime(17));
    expect(prompt).toHaveAttribute("data-placement", "top");
    expect(screen.getAllByTestId("tutorial-target-ring")).toHaveLength(1);
    alternative.style.visibility = "visible";
    act(() => jest.advanceTimersByTime(17));
    expect(screen.getAllByTestId("tutorial-target-ring")).toHaveLength(2);
    expect(prompt).not.toHaveAttribute("data-placement");
    alternative.style.visibility = "hidden";
    act(() => jest.advanceTimersByTime(17));
    expect(prompt).toHaveAttribute("data-placement", "top");
    expect(screen.getAllByTestId("tutorial-target-ring")).toHaveLength(1);

    rerender(<TutorialHud {...hudProps} desktop={false} />);
    expect(screen.getByRole("region", { name: /Step/ })).toBe(prompt);
    expect(prompt).not.toHaveAttribute("data-placement");
  });

  it("keeps the prompt in the header while a tool window covers the target", () => {
    jest.useFakeTimers();
    const target = document.createElement("button");
    target.id = "tutorial-target";
    stubRect(target, 450, 590, 510, 630);
    const coveringPanel = document.createElement("section");
    coveringPanel.className = "gameToolPanel";
    const hits = jest.fn().mockReturnValue([target]);
    const previous = Object.getOwnPropertyDescriptor(
      document,
      "elementsFromPoint",
    );
    Object.defineProperty(document, "elementsFromPoint", {
      configurable: true,
      value: hits,
    });
    attach(target, coveringPanel);
    const { unmount } = render(
      <TutorialHud {...props({ desktop: true, step: objective({}) })} />,
    );
    try {
      const prompt = screen.getByRole("region", { name: /Step/ });
      stubRect(prompt, 0, 0, 360, 160);
      act(() => jest.advanceTimersByTime(17));
      expect(prompt).toHaveAttribute("data-placement", "top");

      hits.mockReturnValue([coveringPanel, target]);
      act(() => jest.advanceTimersByTime(17));
      expect(prompt).not.toHaveAttribute("data-placement");
      expect(screen.getByTestId("tutorial-target-ring")).not.toBeVisible();

      hits.mockReturnValue([target]);
      act(() => jest.advanceTimersByTime(17));
      expect(prompt).toHaveAttribute("data-placement", "top");
      expect(screen.getByTestId("tutorial-target-ring")).toBeVisible();
    } finally {
      unmount();
      if (previous)
        Object.defineProperty(document, "elementsFromPoint", previous);
      else Reflect.deleteProperty(document, "elementsFromPoint");
    }
  });

  it("restores target hooks overwritten by a render without replacing its ring", () => {
    jest.useFakeTimers();
    const target = document.createElement("div");
    target.id = "tutorial-target";
    stubRect(target, 200, 150, 400, 250);
    attach(target);
    const { unmount } = render(
      <TutorialHud
        {...props({ step: objective({ advanceOn: () => false }) })}
      />,
    );
    const ring = screen.getByTestId("tutorial-target-ring");
    target.className = "facilityRowHeader ready";
    act(() => jest.advanceTimersByTime(20));
    expect(target).toHaveClass("tutorialTarget", "ready");
    expect(screen.getByTestId("tutorial-target-ring")).toBe(ring);
    act(() => jest.advanceTimersByTime(10_000));
    target.className = "facilityRowHeader ready";
    act(() => jest.advanceTimersByTime(20));
    expect(target).toHaveClass(
      "tutorialTarget",
      "tutorialTargetReminder",
      "ready",
    );
    expect(screen.getByTestId("tutorial-target-ring")).toBe(ring);
    unmount();
    expect(target).not.toHaveClass("tutorialTarget", "tutorialTargetReminder");
  });

  it("keeps the gap for a control flush with a pane that clips but does not scroll", () => {
    // The Build button fills the desktop pane header, so its top edge is the pane's top edge.
    const pane = document.createElement("div");
    pane.style.overflow = "hidden";
    stubRect(pane, 0, 100, 425, 768);
    const target = document.createElement("button");
    target.id = "tutorial-target";
    stubRect(target, 320, 100, 410, 140);
    pane.appendChild(target);
    attach(pane);

    const { unmount } = render(<TutorialHud {...props()} />);
    const ring = screen.getByTestId("tutorial-target-ring");
    expect(ring.style.top).toBe("93px");
    expect(ring.style.height).toBe("54px");

    unmount();
  });

  it("draws one ring around targets that touch edge to edge", () => {
    for (const top of [150, 220]) {
      const row = document.createElement("div");
      row.className = "tutorial-row";
      stubRect(row, 200, top, 600, top + 70);
      attach(row);
    }

    const { unmount } = render(
      <TutorialHud
        {...props({ step: objective({ target: ".tutorial-row" }) })}
      />,
    );
    const visible = screen
      .getAllByTestId("tutorial-target-ring")
      .filter((ring) => ring.style.display !== "none");
    expect(visible).toHaveLength(1);
    expect(visible[0].style.top).toBe("143px");
    expect(visible[0].style.height).toBe("154px");

    unmount();
  });

  it("hides the ring while its target has no box", () => {
    const target = document.createElement("div");
    target.id = "tutorial-target";
    stubRect(target, 0, 0, 0, 0);
    attach(target);

    const { unmount } = render(<TutorialHud {...props()} />);
    const ring = screen.getByTestId("tutorial-target-ring");
    expect(ring).toBeInTheDocument();
    expect(ring.style.display).toBe("none");

    unmount();
  });
  it("follows a target that mounts late or is replaced during the step", () => {
    jest.useFakeTimers();
    const { unmount } = render(
      <TutorialHud
        {...props({ step: objective({ advanceOn: () => false }) })}
      />,
    );
    expect(screen.queryByTestId("tutorial-target-ring")).toBeNull();

    // The control mounts after the step starts, like a list that is still loading.
    const first = document.createElement("div");
    first.id = "tutorial-target";
    stubRect(first, 200, 150, 400, 250);
    attach(first);
    act(() => jest.advanceTimersByTime(100));
    expect(first).toHaveClass("tutorialTarget");
    expect(screen.getAllByTestId("tutorial-target-ring")).toHaveLength(1);

    // The layout swaps it for a new node after the reminder has started.
    act(() => jest.advanceTimersByTime(10_000));
    first.remove();
    const second = document.createElement("div");
    second.id = "tutorial-target";
    stubRect(second, 0, 150, 1024, 250);
    attach(second);
    act(() => jest.advanceTimersByTime(100));
    expect(second).toHaveClass("tutorialTarget", "tutorialTargetReminder");
    expect(first).not.toHaveClass("tutorialTarget");
    const rings = screen.getAllByTestId("tutorial-target-ring");
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveClass("tutorialTargetRingPulse");
    expect(rings[0].style.left).toBe("0px");

    unmount();
    expect(screen.queryByTestId("tutorial-target-ring")).toBeNull();
    expect(second).not.toHaveClass("tutorialTarget");
  });

  it("stops the ring above a sticky bar lying across the control", () => {
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    stubRect(scroller, 0, 0, 1024, 768);
    const target = document.createElement("div");
    target.id = "tutorial-target";
    stubRect(target, 0, 600, 1024, 900);
    const footer = document.createElement("nav");
    footer.style.position = "sticky";
    footer.style.bottom = "0px";
    stubRect(footer, 0, 700, 1024, 768);
    scroller.append(target, footer);
    attach(scroller);

    const { unmount } = render(<TutorialHud {...props()} />);
    const ring = screen.getByTestId("tutorial-target-ring");
    // The bar cuts the bottom, so the ring ends at the bar; the control spans the scroller's
    // width, so the rest of the ring frames it from inside.
    expect(ring.style.top).toBe("600px");
    expect(ring.style.height).toBe("100px");

    unmount();
  });

  it("waits for a desktop card's first target and keeps its controls visible when the target closes", () => {
    jest.useFakeTimers();
    render(
      <div className="app_container" data-testid="game-frame">
        <main className="base_main">
          <div id="appbar" data-testid="game-bar">
            <div id="speedChangeButtons" data-testid="speed-controls" />
          </div>
        </main>
        <TutorialHud {...props({ desktop: true })} />
      </div>,
    );
    const app = screen.getByTestId("game-frame");
    const bar = screen.getByTestId("game-bar");
    const speed = screen.getByTestId("speed-controls");
    const prompt = screen.getByRole("region", { name: /Step/ });
    stubRect(app, 0, 0, 1024, 768);
    stubRect(bar, 0, 0, 1024, 60);
    stubRect(speed, 800, 0, 1000, 60);
    stubRect(prompt, 0, 0, 360, 160);

    expect(prompt).toHaveAttribute("data-tutorial-pending");
    expect(prompt).not.toHaveAttribute("data-placement");

    act(() => jest.advanceTimersByTime(999));
    expect(prompt).toHaveAttribute("data-tutorial-pending");
    expect(prompt).not.toHaveAttribute("data-placement");

    const target = document.createElement("button");
    target.id = "tutorial-target";
    stubRect(target, 450, 590, 510, 630);
    attach(target);
    act(() => jest.advanceTimersByTime(20));
    expect(prompt).not.toHaveAttribute("data-tutorial-pending");
    expect(prompt).toHaveAttribute("data-placement", "top");
    expect(prompt.style.getPropertyValue("--tutorial-top")).toBe("411px");

    target.remove();
    act(() => jest.advanceTimersByTime(17));
    expect(prompt).not.toHaveAttribute("data-tutorial-pending");
    expect(prompt).toHaveAttribute("data-placement", "bottom");
  });

  it("docks under the speed controls when the target never appears", () => {
    jest.useFakeTimers();
    render(
      <div className="app_container" data-testid="game-frame">
        <main className="base_main">
          <div id="appbar" data-testid="game-bar">
            <div id="speedChangeButtons" data-testid="speed-controls" />
          </div>
        </main>
        <TutorialHud {...props({ desktop: true })} />
      </div>,
    );
    const app = screen.getByTestId("game-frame");
    const bar = screen.getByTestId("game-bar");
    const speed = screen.getByTestId("speed-controls");
    const prompt = screen.getByRole("region", { name: /Step/ });
    stubRect(app, 0, 0, 1024, 768);
    stubRect(bar, 0, 0, 1024, 60);
    stubRect(speed, 800, 0, 1000, 60);
    stubRect(prompt, 0, 0, 360, 160);

    act(() => jest.advanceTimersByTime(1100));
    expect(prompt).not.toHaveAttribute("data-tutorial-pending");
    expect(prompt).toHaveAttribute("data-placement", "bottom");
    expect(prompt.style.getPropertyValue("--tutorial-top")).toBe("72px");
    expect(prompt.style.getPropertyValue("--tutorial-left")).toBe("640px");
  });

  it("sits next to a highlight inside a tool window that has no room beside it", () => {
    jest.useFakeTimers();
    const panel = document.createElement("section");
    panel.className = "gameToolPanel";
    const target = document.createElement("table");
    target.id = "tutorial-target";
    panel.append(target);
    attach(panel);
    render(
      <div className="app_container" data-testid="game-frame">
        <main className="base_main">
          <div id="appbar" data-testid="game-bar">
            <div id="speedChangeButtons" data-testid="speed-controls" />
          </div>
        </main>
        <TutorialHud {...props({ desktop: true })} />
      </div>,
    );
    const app = screen.getByTestId("game-frame");
    const bar = screen.getByTestId("game-bar");
    const speed = screen.getByTestId("speed-controls");
    const prompt = screen.getByRole("region", { name: /Step/ });
    stubRect(app, 0, 0, 1024, 768);
    stubRect(bar, 0, 0, 1024, 60);
    stubRect(speed, 800, 0, 1000, 60);
    stubRect(prompt, 0, 0, 360, 160);
    // The window runs to the screen edge, so the card cannot sit beside the window.
    stubRect(panel, 20, 80, 1000, 740);
    stubRect(target, 500, 560, 980, 700);

    act(() => jest.advanceTimersByTime(17));
    expect(prompt).not.toHaveAttribute("data-tutorial-pending");
    expect(prompt).toHaveAttribute("data-placement", "top");
    const top = parseFloat(prompt.style.getPropertyValue("--tutorial-top"));
    const left = parseFloat(prompt.style.getPropertyValue("--tutorial-left"));
    expect(top + 160).toBeLessThanOrEqual(560);
    expect(top).toBeGreaterThan(72);
    expect(left).toBeLessThan(980);
    expect(left + 360).toBeGreaterThan(500);
  });
});
