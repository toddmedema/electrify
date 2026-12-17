import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Button, Dialog, MenuItem, Select, Slider } from "@mui/material";
import { DragDropContext, Draggable, Droppable } from "@hello-pangea/dnd";
import ConfirmDialog from "../components/base/ConfirmDialog";
import {
  backInput,
  confirmInput,
  inputScope,
  moveInputFocus,
  visibleControls,
} from "./InputNavigation";

let positions = new WeakMap<HTMLElement, DOMRect>();
beforeEach(() => {
  positions = new WeakMap();
  jest
    .spyOn(HTMLElement.prototype, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
  // JSDOM has no layout. Give ordinary fixtures a rendered vertical control list;
  // spatial tests below override this with the actual row/column arrangement.
  jest
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      const placed = positions.get(this);
      if (placed) return placed;
      const index = Array.from(
        // eslint-disable-next-line testing-library/no-node-access -- JSDOM geometry follows document order.
        document.querySelectorAll(
          "button,input,select,textarea,summary,[tabindex]",
        ),
      ).indexOf(this);
      return {
        left: 0,
        right: 80,
        top: index * 60,
        bottom: index * 60 + 40,
        width: 80,
        height: 40,
      } as DOMRect;
    });
});
afterEach(() => jest.restoreAllMocks());

it("uses real focus, skips unavailable controls, stops at boundaries and continues after a tool heading", () => {
  render(
    <main className="base_main">
      <button>Pause</button>
      <h2 tabIndex={-1}>Build</h2>
      <button hidden>Hidden</button>
      <button disabled>Disabled</button>
      <div aria-hidden="true">
        <button>Inaccessible</button>
      </div>
      <button style={{ visibility: "hidden" }}>Invisible</button>
      <button>Close Build</button>
      <button>Build solar</button>
    </main>,
  );
  screen.getByText("Build").focus();
  moveInputFocus("down");
  expect(screen.getByText("Close Build")).toHaveFocus();
  moveInputFocus("down");
  expect(screen.getByText("Build solar")).toHaveFocus();
  moveInputFocus("down");
  expect(screen.getByText("Build solar")).toHaveFocus();
  moveInputFocus("up");
  expect(screen.getByText("Close Build")).toHaveFocus();
  expect(visibleControls(inputScope())).toHaveLength(3);
});

it("leaves the grid usable while a non-modal scenario choice is open", () => {
  const sell = jest.fn();
  render(
    <div className="appFrame">
      <main className="base_main">
        <button onClick={sell}>Sell Coal</button>
      </main>
      <section role="dialog" aria-modal="false" aria-label="Winterize plants">
        <button>Winterize</button>
      </section>
    </div>,
  );
  screen.getByRole("button", { name: "Sell Coal" }).focus();
  confirmInput();
  expect(sell).toHaveBeenCalledTimes(1);
  expect(inputScope()).toHaveClass("appFrame");
});

it("keeps movement and confirmation within the top popup, even when it has no actions", () => {
  const play = jest.fn();
  render(
    <>
      <main className="base_main">
        <button onClick={play}>Play</button>
      </main>
      <div role="dialog" aria-label="Outer">
        <button>Cancel</button>
      </div>
      <div role="dialog" aria-label="Forced choice" />
    </>,
  );
  screen.getByText("Play").focus();
  moveInputFocus("down");
  confirmInput();
  backInput();
  expect(inputScope()).toBe(
    screen.getByRole("dialog", { name: "Forced choice" }),
  );
  expect(play).not.toHaveBeenCalled();
});

it("includes the tutorial's sibling actions while skipping an outgoing inert screen", () => {
  const next = jest.fn();
  render(
    <div className="app_container">
      <main
        className="base_main"
        ref={(element) => element?.setAttribute("inert", "")}
      >
        <button>Previous screen</button>
      </main>
      <main className="base_main">
        <h2 tabIndex={-1}>Build</h2>
        <button>Close Build</button>
      </main>
      <section className="tutorialHud">
        <button onClick={next}>Next step</button>
      </section>
    </div>,
  );
  screen.getByText("Build").focus();
  confirmInput();
  expect(screen.getByText("Close Build")).toHaveFocus();
  moveInputFocus("down");
  confirmInput();
  expect(next).toHaveBeenCalledTimes(1);
  moveInputFocus("down");
  expect(screen.getByText("Next step")).toHaveFocus();
});

it.each([true, false])(
  "Up from Map layers returns to its tutorial when highlighted (%s)",
  (highlighted) => {
    render(
      <div className="app_container">
        <section className="tutorialHud">
          <button>Next</button>
        </section>
        <main className="base_main">
          <button className="territoryTileTarget">Inspect Plains</button>
          <button
            className={
              highlighted
                ? "territoryMapLayerToggle tutorialTarget"
                : "territoryMapLayerToggle"
            }
          >
            Map layers
          </button>
        </main>
      </div>,
    );
    screen.getByText("Map layers").focus();
    moveInputFocus("up");
    expect(screen.getByText("Next")).toHaveFocus();
  },
);

it("routes portaled listbox keys through its combobox owner", () => {
  const choose = jest.fn();
  render(
    <>
      <main className="base_main">
        <input
          role="combobox"
          aria-label="Location"
          aria-controls="locations"
          aria-expanded="true"
          onKeyDown={(event) => {
            event.preventDefault();
            choose(event.key);
          }}
        />
      </main>
      <ul role="listbox" id="locations">
        <li role="option" aria-selected="false">
          Toronto
        </li>
      </ul>
    </>,
  );
  screen.getByRole("combobox").focus();
  moveInputFocus("down");
  confirmInput();
  expect(backInput()).toBe(true);
  expect(choose.mock.calls.flat()).toEqual(["ArrowDown", "Enter", "Escape"]);
  expect(screen.getByRole("combobox")).toHaveFocus();
});

it("respects widget-owned arrows and Enter without activating twice", () => {
  const inspect = jest.fn();
  const custom = jest.fn();
  render(
    <main className="base_main">
      <div
        role="img"
        aria-label="Demand chart"
        tabIndex={0}
        onKeyDown={(event) => {
          if (
            ["ArrowLeft", "ArrowRight", "Enter", "Escape"].includes(event.key)
          ) {
            event.preventDefault();
            inspect(event.key);
          }
        }}
      />
      <button
        onClick={custom}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.click();
        }}
      >
        Custom action
      </button>
      <button>Next</button>
    </main>,
  );
  screen.getByRole("img").focus();
  moveInputFocus("right");
  confirmInput();
  expect(backInput()).toBe(true);
  expect(inspect.mock.calls.flat()).toEqual(["ArrowRight", "Enter", "Escape"]);
  expect(screen.getByRole("img")).toHaveFocus();
  moveInputFocus("down");
  confirmInput();
  expect(custom).toHaveBeenCalledTimes(1);
});

it("changes native values through React and leaves value controls vertically", () => {
  function Values() {
    const [volume, setVolume] = useState("0.5");
    const [mode, setMode] = useState("one");
    return (
      <main className="base_main">
        <input
          aria-label="Volume"
          type="range"
          min="0"
          max="1"
          step="0.25"
          value={volume}
          onChange={(event) => setVolume(event.target.value)}
        />
        <select
          aria-label="Mode"
          value={mode}
          onChange={(event) => setMode(event.target.value)}
        >
          <option value="one">One</option>
          <option disabled>Unavailable</option>
          <option value="two">Two</option>
        </select>
        <output>
          {volume}/{mode}
        </output>
      </main>
    );
  }
  render(<Values />);
  screen.getByRole("slider").focus();
  act(() => moveInputFocus("right"));
  expect(screen.getByRole("status")).toHaveTextContent("0.75/one");
  moveInputFocus("down");
  expect(screen.getByRole("combobox")).toHaveFocus();
  act(() => moveInputFocus("right"));
  expect(screen.getByRole("status")).toHaveTextContent("0.75/two");
  moveInputFocus("up");
  expect(screen.getByRole("slider")).toHaveFocus();
});

it("preserves destructive Cancel focus", async () => {
  const cancel = jest.fn();
  const confirm = jest.fn();
  render(
    <ConfirmDialog
      open
      title="Delete save?"
      confirmLabel="Delete"
      destructive
      onCancel={cancel}
      onConfirm={confirm}
    />,
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  act(() => confirmInput());
  expect(cancel).toHaveBeenCalledTimes(1);
  act(() => {
    expect(backInput()).toBe(true);
  });
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(confirm).not.toHaveBeenCalled();
});

it("activates native buttons and checkboxes once without manufacturing a keyboard default", () => {
  const choose = jest.fn();
  render(
    <main className="base_main">
      <input type="checkbox" aria-label="Sound" />
      <button onClick={choose}>Start</button>
    </main>,
  );
  screen.getByRole("checkbox").focus();
  confirmInput();
  expect(screen.getByRole("checkbox")).toBeChecked();
  moveInputFocus("down");
  confirmInput();
  expect(choose).toHaveBeenCalledTimes(1);
});

it("gives MUI slider and select handlers their native semantic keys", async () => {
  function Widgets() {
    const [volume, setVolume] = useState(40);
    const [mode, setMode] = useState("one");
    return (
      <main className="base_main">
        <Slider
          aria-label="Effects volume"
          value={volume}
          onChange={(_event, value) => setVolume(value as number)}
        />
        <Select
          value={mode}
          inputProps={{ "aria-label": "Mode" }}
          onChange={(event) => setMode(event.target.value)}
        >
          <MenuItem value="one">One</MenuItem>
          <MenuItem value="two">Two</MenuItem>
        </Select>
        <Button>Next</Button>
        <output>
          {volume}/{mode}
        </output>
      </main>
    );
  }
  render(<Widgets />);
  await act(async () => {
    await Promise.resolve();
  });
  act(() => screen.getByRole("slider").focus());
  act(() => moveInputFocus("right"));
  expect(screen.getByRole("status")).toHaveTextContent("41/one");
  act(() => moveInputFocus("down"));
  expect(screen.getByRole("combobox")).toHaveFocus();
  await act(async () => moveInputFocus("down"));
  expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  await act(async () => moveInputFocus("up"));
  expect(screen.getByRole("combobox")).toHaveFocus();
  act(() => confirmInput());
  expect(screen.getByRole("listbox")).toBeVisible();
  act(() => moveInputFocus("down"));
  act(() => confirmInput());
  expect(screen.getByRole("status")).toHaveTextContent("41/two");
});

it("lets MUI own Back dismissal and does not choose a dialog action", () => {
  const close = jest.fn();
  render(
    <Dialog open onClose={close}>
      <button autoFocus>Continue</button>
    </Dialog>,
  );
  act(() => backInput());
  expect(close).toHaveBeenCalledTimes(1);
});

it.each(["cancel", "drop"] as const)(
  "can %s a real dispatch reorder using the controller",
  async (finish) => {
    const moved = jest.fn();
    render(
      <main className="base_main">
        <DragDropContext onDragEnd={moved}>
          <Droppable droppableId="dispatch">
            {(provided) => (
              <div ref={provided.innerRef} {...provided.droppableProps}>
                <Draggable
                  draggableId="solar"
                  index={0}
                  disableInteractiveElementBlocking
                >
                  {(draggable, snapshot) => (
                    <div ref={draggable.innerRef} {...draggable.draggableProps}>
                      <button {...draggable.dragHandleProps}>
                        Reorder Solar
                      </button>
                      <output>
                        {snapshot.isDragging ? "Reordering" : "Idle"}
                      </output>
                    </div>
                  )}
                </Draggable>
                {provided.placeholder}
              </div>
            )}
          </Droppable>
        </DragDropContext>
        <button>Next action</button>
      </main>,
    );
    const handle = screen.getByRole("button", { name: "Reorder Solar" });
    handle.focus();
    await act(async () => confirmInput());
    expect(screen.getByRole("status")).toHaveTextContent("Reordering");
    act(() => moveInputFocus("down"));
    expect(handle).toHaveFocus();
    await act(async () => {
      if (finish === "cancel") backInput();
      else confirmInput();
    });
    expect(moved).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: finish === "cancel" ? "CANCEL" : "DROP",
      }),
      expect.anything(),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Idle");
  },
);

it("directions follow visible rows without a layout preference while widgets retain first refusal", () => {
  render(
    <main className="base_main">
      <button>Top left</button>
      <button>Bottom left</button>
      <button>Top right</button>
      <button>Bottom right</button>
      <input
        type="range"
        aria-label="Output"
        min={0}
        max={10}
        defaultValue={5}
      />
    </main>,
  );
  const place = (name: string, x: number, y: number) => {
    positions.set(screen.getByRole("button", { name }), {
      left: x,
      right: x + 80,
      top: y,
      bottom: y + 40,
      width: 80,
      height: 40,
    } as DOMRect);
  };
  place("Top left", 0, 0);
  place("Bottom left", 0, 80);
  place("Top right", 100, 0);
  place("Bottom right", 100, 80);
  screen.getByRole("button", { name: "Top left" }).focus();
  moveInputFocus("right");
  expect(screen.getByRole("button", { name: "Top right" })).toHaveFocus();
  moveInputFocus("down");
  expect(screen.getByRole("button", { name: "Bottom right" })).toHaveFocus();
  moveInputFocus("left");
  expect(screen.getByRole("button", { name: "Bottom left" })).toHaveFocus();
  moveInputFocus("left");
  expect(screen.getByRole("button", { name: "Bottom left" })).toHaveFocus();
  const range = screen.getByRole("slider", { name: "Output" });
  range.focus();
  moveInputFocus("right");
  expect(range).toHaveFocus();
  expect(range).toHaveValue("6");
});

it("includes sibling controller help in the frame while popups retain their scope", () => {
  render(
    <div className="appFrame">
      <main className="base_main">
        <button>Play</button>
      </main>
      <aside>
        <button>All controls</button>
      </aside>
    </div>,
  );
  screen.getByRole("button", { name: "Play" }).focus();
  moveInputFocus("down");
  expect(screen.getByRole("button", { name: "All controls" })).toHaveFocus();
  moveInputFocus("up");
  expect(screen.getByRole("button", { name: "Play" })).toHaveFocus();
});

it("continues right from the last dock action to visible status tools in the same workspace", () => {
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <div className="gameStatusTools">
          <button>Other player</button>
        </div>
      </div>
      <div className="gameWorkspace">
        <div className="gameStatusTools">
          <button hidden>Hidden</button>
          <button disabled>Disabled</button>
          <button>Events</button>
          <button>Scenario</button>
        </div>
        <nav className="gameActionDock">
          <button>Programs</button>
          <button>Insights</button>
        </nav>
      </div>
    </main>,
  );
  const programs = screen.getByText("Programs");
  const insights = screen.getByText("Insights");
  positions.set(programs, {
    left: 0,
    right: 80,
    top: 800,
    bottom: 840,
    width: 80,
    height: 40,
  } as DOMRect);
  positions.set(insights, {
    left: 80,
    right: 160,
    top: 800,
    bottom: 840,
    width: 80,
    height: 40,
  } as DOMRect);
  programs.focus();
  moveInputFocus("right");
  expect(insights).toHaveFocus();
  moveInputFocus("right");
  expect(screen.getByText("Events")).toHaveFocus();
});

it("moves down from the game dock to controller help past offset map controls", () => {
  render(
    <div className="appFrame">
      <main className="base_main">
        <button>Map layers</button>
        <nav className="gameActionDock">
          <button>Events</button>
        </nav>
      </main>
      <aside className="controllerHints">
        <button className="controllerHelpButton">All controls</button>
      </aside>
    </div>,
  );
  for (const [name, left, top, height] of [
    ["Events", 1200, 799, 96],
    ["Map layers", 1720, 855, 48],
    ["All controls", 1400, 932, 88],
  ] as const) {
    positions.set(screen.getByRole("button", { name }), {
      left,
      right: left + 120,
      top,
      bottom: top + height,
      width: 120,
      height,
    } as DOMRect);
  }
  screen.getByRole("button", { name: "Events" }).focus();
  moveInputFocus("down");
  expect(screen.getByRole("button", { name: "All controls" })).toHaveFocus();
});

it("reaches a wide overlapping row before a farther control with a nearer center", () => {
  render(
    <main className="base_main">
      <button>Workspace</button>
      <button>Advanced display</button>
      <button>Fullscreen</button>
    </main>,
  );
  for (const [name, left, top, width] of [
    ["Workspace", 2800, 0, 200],
    ["Advanced display", 0, 100, 3000],
    ["Fullscreen", 2800, 200, 200],
  ] as const) {
    positions.set(screen.getByRole("button", { name }), {
      left,
      right: left + width,
      top,
      bottom: top + 40,
      width,
      height: 40,
    } as DOMRect);
  }
  screen.getByRole("button", { name: "Workspace" }).focus();
  moveInputFocus("down");
  expect(
    screen.getByRole("button", { name: "Advanced display" }),
  ).toHaveFocus();
  moveInputFocus("down");
  expect(screen.getByRole("button", { name: "Fullscreen" })).toHaveFocus();
  moveInputFocus("up");
  expect(
    screen.getByRole("button", { name: "Advanced display" }),
  ).toHaveFocus();
});

it("visits an intervening global row before a farther aligned control", () => {
  render(
    <main className="base_main">
      <button>Exit tutorial</button>
      <button>Pause</button>
      <button>Reserve</button>
    </main>,
  );
  for (const [name, left, top] of [
    ["Exit tutorial", 16, 8],
    ["Pause", 1080, 85],
    ["Reserve", 16, 134],
  ] as const) {
    positions.set(screen.getByRole("button", { name }), {
      left,
      right: left + 40,
      top,
      bottom: top + 40,
      width: 40,
      height: 40,
    } as DOMRect);
  }
  screen.getByRole("button", { name: "Reserve" }).focus();
  moveInputFocus("up");
  expect(screen.getByRole("button", { name: "Pause" })).toHaveFocus();
  moveInputFocus("up");
  expect(screen.getByRole("button", { name: "Exit tutorial" })).toHaveFocus();
  moveInputFocus("down");
  expect(screen.getByRole("button", { name: "Pause" })).toHaveFocus();
  moveInputFocus("down");
  expect(screen.getByRole("button", { name: "Reserve" })).toHaveFocus();
});

it("finishes the scrolling list before leaving for intervening fixed chrome", () => {
  render(
    <main className="base_main">
      <section aria-label="Fleet" style={{ overflowY: "auto" }}>
        <button>First facility</button>
        <button>Last facility</button>
      </section>
      <button>Fixed dock</button>
    </main>,
  );
  Object.defineProperties(screen.getByRole("region", { name: "Fleet" }), {
    scrollHeight: { value: 400 },
    clientHeight: { value: 200 },
  });
  for (const [name, top] of [
    ["First facility", 0],
    ["Last facility", 200],
    ["Fixed dock", 100],
  ] as const) {
    positions.set(screen.getByRole("button", { name }), {
      left: 0,
      right: 80,
      top,
      bottom: top + 40,
      width: 80,
      height: 40,
    } as DOMRect);
  }
  screen.getByRole("button", { name: "First facility" }).focus();
  moveInputFocus("down");
  expect(screen.getByRole("button", { name: "Last facility" })).toHaveFocus();
});

it("keeps vertical navigation in its pane and uses horizontal navigation across panels", () => {
  render(
    <main className="base_main">
      <section data-game-tool="BUILD_GENERATORS">
        <button>Build solar</button>
      </section>
      <section data-game-tool="INSIGHTS">
        <button>Demand</button>
        <button>Emissions</button>
      </section>
      <button>Dock</button>
    </main>,
  );
  for (const [name, left, top] of [
    ["Build solar", 0, 0],
    ["Demand", 100, 0],
    ["Emissions", 100, 80],
    ["Dock", 0, 160],
  ] as const) {
    positions.set(screen.getByRole("button", { name }), {
      left,
      right: left + 80,
      top,
      bottom: top + 40,
      width: 80,
      height: 40,
    } as DOMRect);
  }
  screen.getByRole("button", { name: "Build solar" }).focus();
  moveInputFocus("right");
  expect(screen.getByRole("button", { name: "Demand" })).toHaveFocus();
  moveInputFocus("left");
  expect(screen.getByRole("button", { name: "Build solar" })).toHaveFocus();
  moveInputFocus("down");
  expect(screen.getByRole("button", { name: "Dock" })).toHaveFocus();
});

it("excludes closed disclosure content even when the browser retains its layout boxes", () => {
  render(
    <main className="base_main">
      <details>
        <summary>Grid context</summary>
        <button>Hidden forecast control</button>
      </details>
      <button>Purchase</button>
    </main>,
  );
  expect(
    visibleControls(inputScope()).map((element) => element.textContent),
  ).toEqual(["Grid context", "Purchase"]);
});

it("keeps setup help paired horizontally and moves vertically to neighboring rows", () => {
  render(
    <main className="base_main">
      <table id="gameSetupTable">
        <tbody>
          <tr>
            <td>
              <button>Earlier</button>
            </td>
          </tr>
          <tr>
            <td>
              <button data-controller-secondary>Help</button>
              <button>Current</button>
            </td>
          </tr>
          <tr>
            <td>
              <button>Later</button>
            </td>
          </tr>
        </tbody>
      </table>
    </main>,
  );
  for (const [name, left, top] of [
    ["Earlier", 80, 0],
    ["Help", 0, 60],
    ["Current", 80, 60],
    ["Later", 80, 120],
  ] as const) {
    positions.set(screen.getByRole("button", { name }), {
      left,
      right: left + 40,
      top,
      bottom: top + 40,
      width: 40,
      height: 40,
    } as DOMRect);
  }
  const help = screen.getByRole("button", { name: "Help" });
  const current = screen.getByRole("button", { name: "Current" });
  current.focus();
  moveInputFocus("left");
  expect(help).toHaveFocus();
  moveInputFocus("left");
  expect(help).toHaveFocus();
  moveInputFocus("right");
  expect(current).toHaveFocus();
  moveInputFocus("left");
  moveInputFocus("up");
  expect(screen.getByText("Earlier")).toHaveFocus();
  help.focus();
  moveInputFocus("down");
  expect(screen.getByText("Later")).toHaveFocus();
});

it("does not move from an overlay into map geography it covers", () => {
  render(
    <main className="base_main">
      <button>pause</button>
      <div className="gameMapStage">
        <button data-map-target="frontier:2:-1">
          <span>Coal</span>
        </button>
        <button data-map-target="frontier:0:2">
          <span>Forest</span>
        </button>
      </div>
      <section className="tutorialHud" aria-label="Tutorial">
        <button>Back</button>
      </section>
    </main>,
  );
  const place = (name: string, left: number, top: number) =>
    positions.set(screen.getByRole("button", { name }), {
      left,
      right: left + 80,
      top,
      bottom: top + 40,
      width: 80,
      height: 40,
    } as DOMRect);
  place("pause", 300, 0);
  place("Coal", 300, 120);
  place("Back", 300, 200);
  place("Forest", 300, 400);
  const card = screen.getByRole("region", { name: "Tutorial" });
  const forest = screen.getByText("Forest");
  // The tutorial card is drawn above the Coal tile; the Forest tile is in view.
  document.elementFromPoint = (_x: number, y: number) =>
    y > 300 ? forest : card;
  try {
    screen.getByRole("button", { name: "Back" }).focus();
    moveInputFocus("up");
    expect(screen.getByRole("button", { name: "pause" })).toHaveFocus();
    screen.getByRole("button", { name: "Back" }).focus();
    moveInputFocus("down");
    expect(screen.getByRole("button", { name: "Forest" })).toHaveFocus();
  } finally {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  }
});
