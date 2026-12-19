import { act, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { useState } from "react";
import { Autocomplete, TextField } from "@mui/material";
import type {
  DesktopBridge,
  DesktopInputFrame,
  DesktopTextInputResult,
} from "../Desktop";
import { store, useAppSelector } from "../Store";
import { delta, setSpeed } from "../reducers/Game";
import { quit } from "../reducers/GameActions";
import { navigate } from "../reducers/Card";
import { getInputPresentation, startDesktopInput } from "./Input";
import { buildSpeedOptions } from "../components/base/SpeedControls";
import InputHints from "./InputHints";
import { controllerMapPanEvent } from "./MapPan";
import { dialogClose, snackbarOpen } from "../reducers/UI";
import { registerMultiplayerRuntime } from "../multiplayer/Registry";
import MapStatusLayers from "../components/base/MapStatusLayers";

let stop: () => void;
beforeEach(() => {
  jest.useFakeTimers();
  jest
    .spyOn(HTMLElement.prototype, "getClientRects")
    .mockReturnValue([{}] as unknown as DOMRectList);
  store.dispatch(quit());
});
afterEach(() => {
  registerMultiplayerRuntime(undefined);
  delete window.electrifyCouch;
  stop?.();
  store.dispatch(quit());
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const empty: DesktopInputFrame = {
  connected: true,
  actions: [],
  glyphs: { confirm: { label: "Cross" } },
};
function bridge() {
  let input: (frame: DesktopInputFrame) => void = () => {};
  let focus: (focused: boolean) => void = () => {};
  const unsubscribe = jest.fn();
  const desktop = {
    setInputContext: jest.fn().mockResolvedValue(empty),
    onInput: (callback: typeof input) => {
      input = callback;
      return unsubscribe;
    },
    onGameFocusChanged: (callback: typeof focus) => {
      focus = callback;
      return unsubscribe;
    },
    onBeforeQuit: () => unsubscribe,
  } as unknown as DesktopBridge;
  return {
    desktop,
    unsubscribe,
    emit: (frame: Partial<DesktopInputFrame>) =>
      act(() => input({ ...empty, ...frame })),
    focus: (focused: boolean) => focus(focused),
  };
}
function Game() {
  return (
    <main className="base_main">
      <div className="gameWorkspace">
        {buildSpeedOptions({
          speed: store.getState().game.speed,
          onSpeedChange: (speed) => {
            store.dispatch(setSpeed(speed));
          },
          desktop: false,
        })}
        <button className="gameMenuButton">Menu</button>
      </div>
    </main>
  );
}

it.each(["pointerdown", "keydown"] as const)(
  "keeps controller help mounted through trusted %s activation and hands off outside the footer",
  async (eventType) => {
    const listeners = jest.spyOn(document, "addEventListener");
    render(
      <Provider store={store}>
        <main className="base_main">
          <button>Other action</button>
        </main>
        <InputHints />
      </Provider>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    f.emit({ actions: ["down"] });
    const help = screen.getByRole("button", { name: "All controls" });
    const pointer = listeners.mock.calls.find(
      ([type]) => type === eventType,
    )![1] as EventListener;
    const trustedPointer = (target: Element) =>
      pointer({ isTrusted: true, target, key: "Enter" } as unknown as Event);
    act(() => trustedPointer(help));
    expect(getInputPresentation().active).toBe(true);
    expect(help).toBeInTheDocument();
    fireEvent.click(help);
    expect(store.getState().ui.dialog).toMatchObject({
      open: true,
      title: "Controller controls",
    });
    act(() =>
      trustedPointer(screen.getByRole("button", { name: "Other action" })),
    );
    expect(getInputPresentation().active).toBe(eventType === "pointerdown");
    if (eventType === "pointerdown") {
      const click = listeners.mock.calls.find(
        ([type]) => type === "click",
      )![1] as EventListener;
      act(() =>
        click({
          isTrusted: true,
          target: screen.getByRole("button", { name: "Other action" }),
        } as unknown as Event),
      );
    }
    expect(getInputPresentation().active).toBe(false);
    store.dispatch(dialogClose());
  },
);

it.each(["click", "pointerup", "pointercancel"] as const)(
  "retains the hints through pointer-down and hands off after %s",
  async (completion) => {
    const listeners = jest.spyOn(document, "addEventListener");
    render(
      <Provider store={store}>
        <button>Settings</button>
        <InputHints />
      </Provider>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    f.emit({ actions: ["down"] });
    const target = screen.getByRole("button", { name: "Settings" });
    const trusted = (eventType: string, eventTarget: Element = target) => {
      const listener = listeners.mock.calls.find(
        ([type]) => type === eventType,
      )![1] as EventListener;
      act(() =>
        listener({ isTrusted: true, target: eventTarget } as unknown as Event),
      );
    };
    trusted("pointerdown");
    expect(screen.getByRole("button", { name: "All controls" })).toBeVisible();
    expect(getInputPresentation().active).toBe(true);
    if (completion === "click") trusted("pointerup");
    expect(getInputPresentation().active).toBe(true);
    trusted(completion, document.body);
    if (completion === "pointerup") act(() => jest.advanceTimersByTime(0));
    expect(getInputPresentation().active).toBe(false);
    expect(
      screen.queryByRole("button", { name: "All controls" }),
    ).not.toBeInTheDocument();
  },
);

function TextForm({ readonly = false, disabled = false } = {}) {
  const [value, setValue] = useState("Campaign one");
  return (
    <main className="base_main">
      <form onSubmit={(event) => event.preventDefault()}>
        <label>
          Save name
          <input
            value={value}
            maxLength={80}
            readOnly={readonly}
            disabled={disabled}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <output aria-label="Saved name">{value}</output>
        <button>Rename</button>
      </form>
    </main>
  );
}

it.each(["submitted", "cancelled", "unavailable"] as const)(
  "controller text entry handles %s, preserves React state and restores focus",
  async (status) => {
    render(<TextForm />);
    const f = bridge();
    let complete!: (result: DesktopTextInputResult) => void;
    const showTextInput = jest.fn(
      () =>
        new Promise<DesktopTextInputResult>((resolve) => {
          complete = resolve;
        }),
    );
    f.desktop.showTextInput = showTextInput;
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    const field = screen.getByRole("textbox", { name: "Save name" });
    for (const [index, control] of [
      field,
      screen.getByRole("button", { name: "Rename" }),
    ].entries()) {
      jest.spyOn(control, "getBoundingClientRect").mockReturnValue({
        left: 0,
        right: 160,
        top: index * 60,
        bottom: index * 60 + 40,
        width: 160,
        height: 40,
      } as DOMRect);
    }
    field.focus();
    f.emit({ actions: ["confirm"] });
    expect(showTextInput).toHaveBeenCalledWith({
      description: "Save name",
      text: "Campaign one",
      maxLength: 80,
      multiline: false,
      password: false,
    });
    f.emit({ actions: ["down"] });
    f.emit({ actions: ["confirm"] });
    expect(field).toHaveFocus();
    expect(showTextInput).toHaveBeenCalledTimes(1);
    field.blur();
    await act(async () => {
      complete(
        status === "submitted"
          ? { status, text: "Électricité ⚡" }
          : { status },
      );
    });
    expect(field).toHaveFocus();
    expect(field).toHaveValue(
      status === "submitted" ? "Électricité ⚡" : "Campaign one",
    );
    expect(screen.getByLabelText("Saved name")).toHaveTextContent(
      status === "submitted" ? "Électricité ⚡" : "Campaign one",
    );
    f.emit({ actions: ["down"] });
    expect(screen.getByRole("button", { name: "Rename" })).toHaveFocus();
  },
);

it.each([{ readonly: true }, { disabled: true }])(
  "does not open text entry on unavailable fields: %j",
  async (props) => {
    render(<TextForm {...props} />);
    const f = bridge();
    f.desktop.showTextInput = jest.fn();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    screen.getByRole("textbox", { name: "Save name" }).focus();
    f.emit({ actions: ["confirm"] });
    expect(f.desktop.showTextInput).not.toHaveBeenCalled();
  },
);

it("does not write a dismissed keyboard into an obsolete surface", async () => {
  const view = render(<TextForm />);
  const f = bridge();
  let complete!: (result: DesktopTextInputResult) => void;
  f.desktop.showTextInput = () =>
    new Promise((resolve) => {
      complete = resolve;
    });
  stop = startDesktopInput(store, f.desktop);
  await act(async () => {
    await Promise.resolve();
  });
  const original = screen.getByRole("textbox", { name: "Save name" });
  original.focus();
  f.emit({ actions: ["confirm"] });
  view.rerender(
    <main className="base_main">
      <button>New screen</button>
    </main>,
  );
  await act(async () => {
    complete({ status: "submitted", text: "Obsolete result" });
  });
  expect(original).toHaveValue("Campaign one");
  expect(screen.getByRole("button", { name: "New screen" })).not.toHaveFocus();
});

it("submits text to the focused autocomplete field that owns a portaled listbox", async () => {
  const changed = jest.fn();
  render(
    <>
      <main className="base_main">
        <input
          role="combobox"
          aria-label="Search playable cities"
          aria-controls="city-options"
          aria-expanded="true"
          onChange={changed}
        />
      </main>
      <div role="listbox" id="city-options">
        <div role="option" aria-selected="false">
          San Francisco
        </div>
      </div>
    </>,
  );
  const f = bridge();
  f.desktop.showTextInput = jest
    .fn()
    .mockResolvedValue({ status: "submitted", text: "San Francisco" });
  stop = startDesktopInput(store, f.desktop);
  await act(async () => {
    await Promise.resolve();
  });
  const field = screen.getByRole("combobox");
  field.focus();
  await act(async () => {
    f.emit({ actions: ["confirm"] });
  });
  expect(field).toHaveValue("San Francisco");
  expect(changed).toHaveBeenCalledTimes(1);
  expect(field).toHaveFocus();
});

it("selects a highlighted city with Confirm after controller navigation instead of reopening the keyboard", async () => {
  const picked = jest.fn();
  render(
    <main className="base_main">
      <Autocomplete
        options={["Toronto", "Vancouver"]}
        openOnFocus
        autoHighlight
        onChange={(_event, value) => picked(value)}
        renderInput={(params) => <TextField {...params} label="City" />}
      />
    </main>,
  );
  const f = bridge();
  f.desktop.showTextInput = jest
    .fn()
    .mockResolvedValue({ status: "cancelled" });
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  act(() => screen.getByRole("combobox").focus());
  f.emit({ actions: ["down"] });
  f.emit({ actions: ["confirm"] });
  expect(picked).toHaveBeenCalledWith("Vancouver");
  expect(f.desktop.showTextInput).not.toHaveBeenCalled();
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

it("opens text entry before accepting an auto-highlighted city and can confirm the submitted search", async () => {
  const picked = jest.fn();
  render(
    <main className="base_main">
      <Autocomplete
        options={["Toronto", "Vancouver"]}
        openOnFocus
        autoHighlight
        onChange={(_event, value) => picked(value)}
        renderInput={(params) => <TextField {...params} label="City" />}
      />
    </main>,
  );
  const f = bridge();
  f.desktop.showTextInput = jest.fn().mockResolvedValue({
    status: "submitted",
    text: "Vancouver",
  });
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  act(() => screen.getByRole("combobox").focus());
  await act(async () => f.emit({ actions: ["confirm"] }));
  expect(f.desktop.showTextInput).toHaveBeenCalledTimes(1);
  expect(picked).not.toHaveBeenCalled();
  expect(screen.getByRole("combobox")).toHaveValue("Vancouver");
  f.emit({ actions: ["confirm"] });
  expect(picked).toHaveBeenCalledWith("Vancouver");
  expect(f.desktop.showTextInput).toHaveBeenCalledTimes(1);
});

it.each(["pause", "confirm"] as const)(
  "keeps disconnected runs paused until explicitly resumed with %s",
  async (action) => {
    store.dispatch(delta({ inGame: true, speed: "NORMAL" }));
    store.dispatch(navigate("FACILITIES"));
    const view = render(<Game />);
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    expect(f.desktop.setInputContext).toHaveBeenCalledWith("Gameplay");
    f.emit({ actions: ["down"] });
    await act(async () => {
      await Promise.resolve();
    });
    expect(getInputPresentation().active).toBe(true);
    f.emit({ connected: false, disconnected: true });
    expect(getInputPresentation().active).toBe(false);
    expect(store.getState().game.speed).toBe("PAUSED");
    expect(getInputPresentation().pausedAfterDisconnect).toBe(true);
    // Dialog/focus restoration cannot silently restart the clock.
    store.dispatch(setSpeed("FAST"));
    expect(store.getState().game.speed).toBe("PAUSED");
    f.emit({ connected: true });
    expect(store.getState().game.speed).toBe("PAUSED");
    view.rerender(<Game />);
    if (action === "confirm")
      act(() => screen.getByRole("button", { name: "normal speed" }).focus());
    f.emit({ actions: [action] });
    await act(async () => {
      await Promise.resolve();
    });
    expect(store.getState().game.speed).toBe("NORMAL");
    expect(getInputPresentation().pausedAfterDisconnect).toBe(false);
  },
);

it("contains forced dialogs and ignores background/obsolete context actions", async () => {
  const menu = jest.fn();
  const buy = jest.fn();
  render(
    <>
      <main className="base_main">
        <div className="gameWorkspace">
          <button className="gameMenuButton" onClick={menu}>
            Menu
          </button>
          <button id="buildNav" aria-expanded="false" onClick={buy}>
            Build
          </button>
        </div>
      </main>
      <div role="dialog" aria-label="Choose a policy">
        <button>Wait</button>
      </div>
    </>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await Promise.resolve();
  expect(f.desktop.setInputContext).toHaveBeenCalledWith("Menu");
  f.emit({ actions: ["build"] });
  f.emit({ actions: ["back"] });
  expect(menu).not.toHaveBeenCalled();
  expect(buy).not.toHaveBeenCalled();
  f.focus(false);
  f.emit({ actions: ["down"] });
  expect(screen.getByText("Wait")).not.toHaveFocus();
  f.focus(true);
  f.emit({ actions: ["down"] });
  expect(screen.getByText("Wait")).toHaveFocus();
  expect(getInputPresentation().glyphs.confirm?.label).toBe("Cross");
  stop();
  expect(f.unsubscribe).toHaveBeenCalledTimes(3);
  f.emit({ actions: ["confirm"] });
  expect(getInputPresentation().active).toBe(false);
  stop = () => {};
});

it("waits for context activation and leaves older/native-unavailable editions usable", async () => {
  const activate = jest.fn();
  render(
    <main className="base_main">
      <button onClick={activate}>Play</button>
    </main>,
  );
  const f = bridge();
  let ready!: (frame: DesktopInputFrame) => void;
  (f.desktop.setInputContext as jest.Mock).mockReturnValue(
    new Promise<DesktopInputFrame>((resolve) => {
      ready = resolve;
    }),
  );
  stop = startDesktopInput(store, f.desktop);
  screen.getByText("Play").focus();
  f.emit({ actions: ["confirm"] });
  expect(activate).not.toHaveBeenCalled();
  await act(async () => ready(empty));
  f.emit({ actions: ["confirm"] });
  expect(activate).toHaveBeenCalledTimes(1);
  stop();
  stop = startDesktopInput(store, {} as DesktopBridge);
  expect(getInputPresentation().active).toBe(false);
});

it("accepts a native menu frame during a pending context reply", async () => {
  const activate = jest.fn();
  render(
    <main className="base_main">
      <button onClick={activate}>Play</button>
    </main>,
  );
  const f = bridge();
  (f.desktop.setInputContext as jest.Mock).mockReturnValue(
    new Promise(() => {}),
  );
  stop = startDesktopInput(store, f.desktop);
  screen.getByRole("button", { name: "Play" }).focus();
  f.emit({ actions: ["confirm"], context: "Gameplay" });
  expect(activate).not.toHaveBeenCalled();
  f.emit({ actions: ["confirm"], context: "Menu" });
  expect(activate).toHaveBeenCalledTimes(1);
});

it.each(["aria-hidden", "hidden", "inert"])(
  "activates an existing dialog before the first Back when its ancestor loses %s",
  async (attribute) => {
    const close = jest.fn();
    render(
      <main className="base_main">
        <div className="gameWorkspace">
          <div
            data-testid="tile-inspector-ancestor"
            {...{
              [attribute]:
                attribute === "hidden"
                  ? true
                  : attribute === "aria-hidden"
                    ? "true"
                    : "",
            }}
          >
            <section
              role="dialog"
              aria-label="Tile inspector"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  close();
                }
              }}
            >
              Tile controls
            </section>
          </div>
        </div>
      </main>,
    );
    const ancestor = screen.getByTestId("tile-inspector-ancestor");
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    expect(f.desktop.setInputContext).toHaveBeenLastCalledWith("Gameplay");
    await act(async () => {
      ancestor.removeAttribute(attribute);
      await Promise.resolve();
    });
    // The native bridge emits actions only on intent; there is no warm-up frame.
    expect(f.desktop.setInputContext).toHaveBeenLastCalledWith("Menu");
    f.emit({ actions: ["back"] });
    expect(close).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ["PROGRAMS", "nextChart"],
  ["PROGRAMS", "previousChart"],
  ["EVENTS", "nextChart"],
  ["EVENTS", "previousChart"],
  ["FACILITIES", "nextChart"],
  ["FACILITIES", "previousChart"],
] as const)(
  "%s %s opens Fleet charts from the compact map",
  async (tool, action) => {
    store.dispatch(delta({ inGame: true }));
    store.dispatch(navigate(tool));
    const fromMap = tool === "FACILITIES";
    function Surface() {
      const card = useAppSelector((state) => state.card.name);
      return (
        <main className="base_main">
          <div className="gameWorkspace">
            <nav className="gameActionDock">
              <button id="fleetNav">Fleet</button>
            </nav>
            <div className="gameStage" data-layout="map">
              <div
                className="gameToolPanel"
                data-game-tool="FLEET"
                hidden={card !== "FLEET"}
              >
                <div className="accessibleChart">
                  <div role="img" aria-label="Supply chart" tabIndex={0} />
                  <div role="img" aria-label="Demand chart" tabIndex={0} />
                </div>
              </div>
              <section
                className="gameToolPanel"
                data-game-tool={tool}
                hidden={fromMap || card === "FLEET"}
              >
                <button>Close tool</button>
              </section>
            </div>
          </div>
        </main>
      );
    }
    render(
      <Provider store={store}>
        <Surface />
      </Provider>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await Promise.resolve();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    f.emit({ actions: [action] });
    expect(store.getState().card.name).toBe("FLEET");
    act(() => jest.advanceTimersByTime(20));
    expect(
      screen.getByRole("img", {
        name: action === "nextChart" ? "Supply chart" : "Demand chart",
      }),
    ).toHaveFocus();
  },
);

it.each([
  ["SCENARIO", "nextPane"],
  ["FLEET", "previousPane"],
] as const)(
  "%s %s returns to the map in the active workspace",
  async (tool, action) => {
    store.dispatch(delta({ inGame: true }));
    store.dispatch(navigate(tool));
    const previousWorkspace = jest.fn();
    render(
      <div className="appFrame">
        <main className="base_main" aria-hidden="true">
          <nav className="gameActionDock">
            <button onClick={previousWorkspace}>Previous workspace</button>
          </nav>
        </main>
        <main className="base_main">
          <div className="gameWorkspace">
            <div className="gameStatusTools">
              <button
                data-game-destination="SCENARIO"
                aria-controls="tool-SCENARIO"
              >
                Scenario
              </button>
              <button onClick={previousWorkspace}>Check finances</button>
            </div>
            <nav className="gameActionDock">
              <button aria-controls="tool-FLEET">Fleet</button>
            </nav>
          </div>
        </main>
      </div>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await Promise.resolve();
    f.emit({ actions: [action] });
    expect(store.getState().card.name).toBe("FACILITIES");
    f.emit({ actions: ["nextPane"] });
    expect(store.getState().card.name).toBe("FLEET");
    f.emit({ actions: ["previousPane"] });
    expect(store.getState().card.name).toBe("FACILITIES");
    expect(previousWorkspace).not.toHaveBeenCalled();
  },
);

it.each(["BUILD_STORAGE", "BUILD_INTERTIES"] as const)(
  "pane cycling retains %s in an already open Build pane",
  async (category) => {
    store.dispatch(delta({ inGame: true }));
    store.dispatch(navigate("PROGRAMS"));
    render(
      <main className="base_main">
        <div className="gameWorkspace">
          <nav className="gameActionDock">
            <button
              aria-controls="tool-BUILD_GENERATORS"
              data-game-destination={category}
            >
              Build
            </button>
            <button aria-controls="tool-PROGRAMS">Programs</button>
          </nav>
        </div>
      </main>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await Promise.resolve();
    f.emit({ actions: ["previousPane"] });
    expect(store.getState().card.name).toBe(category);
  },
);

it.each([
  ["previousPane", "SCENARIO"],
  ["nextPane", "FLEET"],
] as const)(
  "map pane cycling %s treats Map as a single destination",
  async (action, expected) => {
    store.dispatch(delta({ inGame: true }));
    store.dispatch(navigate("FACILITIES"));
    render(
      <main className="base_main">
        <div className="gameWorkspace">
          <nav className="gameActionDock">
            {(
              [
                "FACILITIES",
                "FLEET",
                "AGREEMENTS",
                "PROGRAMS",
                "INSIGHTS",
                "EVENTS",
                "SCENARIO",
              ] as const
            ).map((card) => (
              <button
                key={card}
                aria-controls={`tool-${card}`}
                data-game-destination={card}
              >
                {card}
              </button>
            ))}
          </nav>
        </div>
      </main>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await Promise.resolve();
    f.emit({ actions: [action] });
    expect(store.getState().card.name).toBe(expected);
  },
);

it("includes territorial Build when cycling from the map", async () => {
  store.dispatch(delta({ inGame: true }));
  store.dispatch(navigate("FACILITIES"));
  window.electrifyCouch = {
    role: "seat",
    seatId: "local-p1",
    getGeneration: () => 1,
    ready: async () => {},
    onMessage: () => () => {},
    post: jest.fn(),
  };
  const open = jest.fn();
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <nav className="gameActionDock">
          <button id="buildNav" className="gameDockBuild" onClick={open}>
            Build
          </button>
          <button data-game-destination="FLEET">Fleet</button>
        </nav>
      </div>
    </main>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  f.emit({ actions: ["nextPane"] });
  expect(open).toHaveBeenCalledTimes(1);
});

it("moves controller focus into a floating tool without moving its window", async () => {
  store.dispatch(delta({ inGame: true }));
  store.dispatch(navigate("INSIGHTS"));
  const moveWindow = jest.fn((event) => event.preventDefault());
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <section data-game-tool="INSIGHTS" data-map-window-front="true">
          <h2 tabIndex={0} className="gameToolTitle" onKeyDown={moveWindow}>
            Insights
          </h2>
          <div className="gameToolBody">
            <button>Time range</button>
          </div>
        </section>
      </div>
    </main>,
  );
  screen.getByRole("heading", { name: "Insights" }).focus();
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  f.emit({ actions: ["down"] });
  expect(screen.getByRole("button", { name: "Time range" })).toHaveFocus();
  expect(moveWindow).not.toHaveBeenCalled();
});

it("leaves the shared menu closed when Back has no local action", async () => {
  store.dispatch(delta({ inGame: true }));
  store.dispatch(navigate("FACILITIES"));
  const post = jest.fn();
  window.electrifyCouch = {
    role: "seat",
    seatId: "local-p1",
    getGeneration: () => 1,
    ready: async () => {},
    onMessage: () => () => {},
    post,
  };
  const crypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { randomUUID: () => "00000000-0000-4000-8000-000000000000" },
  });
  render(
    <main className="base_main">
      <div className="gameWorkspace" />
    </main>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  try {
    f.emit({ actions: ["back"] });
    expect(post).not.toHaveBeenCalled();
  } finally {
    if (crypto) Object.defineProperty(globalThis, "crypto", crypto);
    else Reflect.deleteProperty(globalThis, "crypto");
  }
});

it("dismisses the front game notification with Back when no tool or dialog is open", async () => {
  const dismiss = jest.fn();
  const menu = jest.fn();
  const closePanel = jest.fn();
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <button className="gameMenuButton" onClick={menu}>
          Menu
        </button>
        <section
          data-game-tool="FLEET"
          data-map-window-front="true"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            closePanel();
            event.currentTarget.hidden = true;
          }}
        >
          <button>Inspect Solar</button>
        </section>
      </div>
      <div className="gameNotification" data-notification-front>
        <button data-notification-dismiss onClick={dismiss}>
          Dismiss notification
        </button>
      </div>
    </main>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  screen.getByRole("button", { name: "Inspect Solar" }).focus();
  f.emit({ actions: ["back"] });
  expect(closePanel).toHaveBeenCalledTimes(1);
  expect(dismiss).not.toHaveBeenCalled();
  screen.getByRole("button", { name: "Menu" }).focus();
  f.emit({ actions: ["back"] });
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(menu).not.toHaveBeenCalled();
});

it("closes a waiting toast with Back before the notice that stays for a decision", async () => {
  store.dispatch(
    snackbarOpen({
      open: true,
      message: "Paused: hurricane",
      timeout: null,
      keepsSlot: true,
      resumeSpeed: "FAST",
      group: "event-pause",
    }),
  );
  store.dispatch(
    snackbarOpen({
      open: true,
      message: "Hurricane made landfall",
      timeout: 6000,
      routine: true,
      group: "event:41",
    }),
  );
  const dismiss = jest.fn();
  render(
    <main className="base_main">
      <div className="gameWorkspace" />
      <div className="gameNotification" data-notification-front>
        <button data-notification-dismiss onClick={dismiss}>
          Dismiss notification
        </button>
      </div>
    </main>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  f.emit({ actions: ["back"] });
  // The transient toast clears first, so the decision notice is what the player acts on.
  expect(store.getState().ui.snackbar).toMatchObject({
    message: "Paused: hurricane",
  });
  expect(store.getState().ui.snackbarQueue).toBeUndefined();
  expect(dismiss).not.toHaveBeenCalled();
  f.emit({ actions: ["back"] });
  expect(dismiss).toHaveBeenCalledTimes(1);
});

it("closes a front toast with Back before falling back to the game menu", async () => {
  store.dispatch(
    snackbarOpen({
      open: true,
      message: "Tornados over the plains",
      timeout: 6000,
      routine: true,
      group: "event:17",
    }),
  );
  const menu = jest.fn();
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <button className="gameMenuButton" onClick={menu}>
          Menu
        </button>
      </div>
    </main>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  f.emit({ actions: ["back"] });
  expect(store.getState().ui.snackbar.open).toBe(false);
  expect(menu).not.toHaveBeenCalled();
  f.emit({ actions: ["back"] });
  expect(menu).toHaveBeenCalledTimes(1);
});

it("adjusts Build capacity without moving focus and accelerates while the D-pad is held", async () => {
  store.dispatch(delta({ inGame: true }));
  store.dispatch(navigate("BUILD_GENERATORS"));
  window.electrifyCouch = {
    role: "seat",
    seatId: "local-p1",
    getGeneration: () => 1,
    ready: async () => {},
    onMessage: () => () => {},
    post: jest.fn(),
  };
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <section
          data-game-tool="BUILD_GENERATORS"
          className="tileWorkspaceBuilding"
        >
          <button>Choose turbine</button>
          <span className="constructionCapacitySlider">
            <input type="range" min={0} max={100} defaultValue={20} />
          </span>
        </section>
      </div>
    </main>,
  );
  const selected = screen.getByRole("button", { name: "Choose turbine" });
  selected.focus();
  const size = screen.getByRole("slider") as HTMLInputElement;
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  const sample = (dpadHorizontal: -1 | 0 | 1, delay = 0) => {
    act(() => jest.advanceTimersByTime(delay));
    f.emit({ dpadHorizontal });
  };
  sample(1);
  expect(size.value).toBe("21");
  expect(selected).toHaveFocus();
  act(() => jest.advanceTimersByTime(400));
  f.emit({ actions: ["down"], dpadHorizontal: 1 });
  expect(size.value).toBe("21");
  sample(1, 99);
  expect(size.value).toBe("21");
  sample(1, 1);
  expect(size.value).toBe("22");
  sample(1, 99);
  expect(size.value).toBe("22");
  sample(1, 1);
  expect(size.value).toBe("23");

  for (let sampleIndex = 0; sampleIndex < 10; sampleIndex++) sample(1, 100);
  const afterRamp = Number(size.value);
  sample(1, 50);
  expect(size.value).toBe(String(afterRamp + 1));
  sample(0);
  sample(0, 500);
  expect(size.value).toBe(String(afterRamp + 1));
  sample(-1);
  expect(size.value).toBe(String(afterRamp));
  sample(-1, 100);
  expect(size.value).toBe(String(afterRamp));
  expect(selected).toHaveFocus();
});

it("adjusts and holds the D-pad on a focused upgrade capacity slider in a dialog", async () => {
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <section role="dialog" aria-label="Upgrade capacity">
          <button>Cash</button>
          <span
            className="constructionCapacitySlider"
            data-controller-capacity-slider
          >
            <input
              aria-label="New capacity"
              type="range"
              min={0}
              max={6}
              defaultValue={2}
            />
          </span>
        </section>
      </div>
    </main>,
  );
  const size = screen.getByRole("slider", { name: "New capacity" });
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  size.focus();
  f.emit({ context: "Menu", actions: ["right"], dpadHorizontal: 1 });
  expect(size).toHaveValue("3");
  act(() => jest.advanceTimersByTime(500));
  f.emit({ context: "Menu", dpadHorizontal: 1 });
  expect(size).toHaveValue("4");
  f.emit({ context: "Menu", dpadHorizontal: 0 });
  f.emit({ context: "Menu", actions: ["left"], dpadHorizontal: -1 });
  expect(size).toHaveValue("3");
  expect(size).toHaveFocus();
});

it.each(["Generator", "Storage"])(
  "uses the D-pad to size %s and the left stick to navigate the Build catalog",
  async (category) => {
    store.dispatch(delta({ inGame: true }));
    render(
      <main className="base_main">
        <div className="gameWorkspace">
          <section
            data-game-tool="BUILD_GENERATORS"
            data-map-window-front="true"
          >
            <h2 className="gameToolTitle" tabIndex={-1}>
              Build
            </h2>
            <div className="gameToolBody buildFacilities">
              <button>Select site</button>
              <button>Second generator</button>
              <span className="constructionCapacitySlider">
                <input type="range" aria-label={category} defaultValue={20} />
              </span>
            </div>
          </section>
        </div>
      </main>,
    );
    const title = screen.getByRole("heading", { name: "Build" });
    const size = screen.getByRole("slider", { name: category });
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => Promise.resolve());
    title.focus();
    f.emit({ actions: ["up"] });
    expect(size).toHaveValue("21");
    f.emit({ actions: ["left"] });
    expect(size).toHaveValue("20");
    f.emit({ actions: ["right"] });
    expect(size).toHaveValue("21");
    f.emit({ actions: ["down"] });
    expect(size).toHaveValue("20");
    expect(title).toHaveFocus();
    f.emit({ actions: [], sticks: { leftStick: { x: 0, y: 1 } } });
    expect(screen.getByRole("button", { name: "Select site" })).toHaveFocus();
    f.emit({ actions: ["down"], navigationStickAvailable: false });
    expect(
      screen.getByRole("button", { name: "Second generator" }),
    ).toHaveFocus();
    expect(size).toHaveValue("20");
  },
);

it("confirms the current map tile before any directional input in couch play", async () => {
  store.dispatch(delta({ inGame: true }));
  store.dispatch(navigate("FACILITIES"));
  window.electrifyCouch = {
    role: "seat",
    seatId: "local-p1",
    getGeneration: () => 1,
    ready: async () => {},
    onMessage: () => () => {},
    post: jest.fn(),
  };
  const inspect = jest.fn();
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <div className="territoryMap">
          <div className="territoryMapViewport" tabIndex={-1}>
            <button data-map-target="home" tabIndex={0} onClick={inspect}>
              Home tile
            </button>
          </div>
        </div>
      </div>
    </main>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => Promise.resolve());
  f.emit({ actions: ["confirm"] });
  expect(inspect).toHaveBeenCalledTimes(1);
});

it.each([
  ["D-pad", { actions: ["right"] }, false],
  ["left stick", { sticks: { leftStick: { x: 1, y: 0 } } }, true],
  ["right stick", { sticks: { rightStick: { x: 1, y: 0 } } }, true],
] as const)(
  "aims the 3D map with the %s while a tile is focused",
  async (_name, input, continuous) => {
    render(
      <main className="base_main">
        <div className="gameWorkspace territoryMap">
          <div
            className="territoryMapViewport"
            role="region"
            aria-label="Territory map"
            tabIndex={-1}
          >
            <button data-map-target="home">Home tile</button>
          </div>
        </div>
      </main>,
    );
    const tile = screen.getByRole("button", { name: "Home tile" });
    tile.focus();
    const viewport = screen.getByRole("region", { name: "Territory map" });
    const pan = jest.fn();
    viewport.addEventListener(controllerMapPanEvent, pan);
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => Promise.resolve());
    f.emit({ ...input, actions: "actions" in input ? [...input.actions] : [] });
    expect(pan).toHaveBeenCalledTimes(1);
    expect(pan.mock.calls[0][0].detail).toMatchObject({ x: 1, y: 0 });
    expect(Boolean(pan.mock.calls[0][0].detail.continuous)).toBe(continuous);
    expect(viewport).toHaveFocus();
  },
);

it.each(["speedDown", "speedUp"] as const)(
  "opens the tutorial Fleet with %s when the clock is hidden",
  async (action) => {
    store.dispatch(delta({ inGame: true, scenarioId: 0, tutorialStep: 2 }));
    store.dispatch(navigate("FACILITIES"));
    const open = jest.fn();
    render(
      <main className="base_main">
        <div className="gameWorkspace">
          <nav className="gameActionDock">
            <button data-game-destination="FLEET" onClick={open}>
              Fleet
            </button>
          </nav>
        </div>
        <section className="tutorialHud" />
      </main>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => Promise.resolve());
    f.emit({ actions: [action] });
    expect(open).toHaveBeenCalledTimes(1);
  },
);

function hoverConfirmScenario(focusInMap: boolean) {
  store.dispatch(delta({ inGame: true }));
  store.dispatch(navigate("FACILITIES"));
  const tile = jest.fn();
  const other = jest.fn();
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <div className="territoryMap">
          <button
            data-map-target="tile-1"
            data-controller-hovered="true"
            onClick={tile}
          >
            Hovered tile
          </button>
          {focusInMap ? <button onClick={other}>Map control</button> : null}
        </div>
        {!focusInMap && <button onClick={other}>Dock control</button>}
      </div>
    </main>,
  );
  screen.getByRole("button", { name: /control/ }).focus();
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  return {
    f,
    tile,
    other,
  };
}

it.each([
  // The player aimed the stick at the hovered tile, so A clicks it.
  ["a map control", true, 0, 1],
  // Focus on a workspace control keeps its own confirm behavior.
  ["a workspace control", false, 1, 0],
] as const)(
  "confirm clicks the controller-hovered map tile when focus is on %s",
  async (description, focusInMap, expectedTarget, expectedOther) => {
    const { f, tile, other } = hoverConfirmScenario(focusInMap);
    await act(async () => Promise.resolve());
    f.emit({ actions: ["confirm"] });
    expect([tile, other][expectedTarget]).toHaveBeenCalledTimes(1);
    expect([tile, other][expectedOther]).not.toHaveBeenCalled();
  },
);

it.each(["seat", "online"])(
  "routes %s speed and readiness through the shared clock",
  async (role) => {
    Object.defineProperty(window, "electrifyCouch", {
      configurable: true,
      value: role === "seat" ? { role: "seat", seatId: "local-p2" } : undefined,
    });
    const clock = (
      selectedSpeed: "PAUSED" | "NORMAL" | "FAST",
      readyRequired = false,
    ) => {
      store.dispatch(
        delta({
          inGame: true,
          multiplayer: {
            seat: "local-p2",
            clock: {
              activeSpeed: "PAUSED",
              selectedSpeed,
              readyRequired,
              ready: !readyRequired,
              reason: "",
              players: [],
            },
          },
        }),
      );
    };
    clock("PAUSED", true);
    store.dispatch(navigate("FACILITIES"));
    const runtime = {
      command: jest.fn(),
      submit: jest.fn().mockResolvedValue(undefined),
      activity: jest.fn(),
      leave: jest.fn().mockResolvedValue(undefined),
    };
    registerMultiplayerRuntime(runtime);
    render(
      <main className="base_main">
        <div className="gameWorkspace">
          <button className="gameMenuButton">Menu</button>
        </div>
      </main>,
    );
    expect(
      screen.queryByRole("button", { name: /speed/i }),
    ).not.toBeInTheDocument();
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => Promise.resolve());
    f.emit({ actions: ["pause"] });
    expect(runtime.command).toHaveBeenLastCalledWith({
      kind: "speed",
      speed: "NORMAL",
    });
    clock("NORMAL", true);
    f.emit({ actions: ["pause"] });
    expect(runtime.command).toHaveBeenLastCalledWith({
      kind: "speed",
      speed: "NORMAL",
    });
    clock("NORMAL");
    f.emit({ actions: ["speedUp"] });
    expect(runtime.command).toHaveBeenLastCalledWith({
      kind: "speed",
      speed: "FAST",
    });
    clock("FAST");
    f.emit({ actions: ["speedDown"] });
    expect(runtime.command).toHaveBeenLastCalledWith({
      kind: "speed",
      speed: "NORMAL",
    });
    clock("NORMAL");
    f.emit({ actions: ["pause"] });
    expect(runtime.command).toHaveBeenLastCalledWith({
      kind: "speed",
      speed: "PAUSED",
    });
  },
);

it.each(["menu", "menuAlt"] as const)(
  "opens the shared couch menu from %s even while a company dialog owns local focus",
  async (action) => {
    store.dispatch(delta({ inGame: true }));
    render(
      <main className="base_main">
        <div className="gameWorkspace" />
        <section role="dialog">
          <button>Company purchase</button>
        </section>
      </main>,
    );
    const post = jest.fn();
    window.electrifyCouch = {
      role: "seat",
      seatId: "local-p2",
      getGeneration: () => 1,
      ready: async () => {},
      onMessage: () => () => {},
      post,
    };
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    screen.getByRole("button", { name: "Company purchase" }).focus();
    const previousCrypto = Object.getOwnPropertyDescriptor(
      globalThis,
      "crypto",
    );
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { randomUUID: () => "menu-request" },
    });
    try {
      f.emit({ actions: [action] });
      expect(post).toHaveBeenCalledWith({
        kind: "global-menu",
        requestId: "menu-request",
      });
    } finally {
      if (previousCrypto)
        Object.defineProperty(globalThis, "crypto", previousCrypto);
      else Reflect.deleteProperty(globalThis, "crypto");
    }
    expect(f.desktop.setInputContext).toHaveBeenCalledWith("Menu");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  },
);

it("routes Start and Select to the shared shell event without a visible menu trigger", async () => {
  const toggle = jest.fn();
  const hiddenMenu = jest.fn();
  render(
    <>
      <div hidden>
        <button className="gameMenuButton" onClick={hiddenMenu}>
          Hidden company menu
        </button>
      </div>
      <main className="base_main" data-couch-shell="true" />
    </>,
  );
  window.addEventListener("electrify:couch-menu", toggle);
  try {
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    f.emit({ actions: ["confirm"] });
    expect(toggle).not.toHaveBeenCalled();
    f.emit({ actions: ["menu"] });
    f.emit({ actions: ["menuAlt"] });
    expect(toggle).toHaveBeenCalledTimes(2);
    expect(hiddenMenu).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("electrify:couch-menu", toggle);
  }
});

it("keeps solo Select as local Back during gameplay", async () => {
  const back = jest.fn();
  store.dispatch(delta({ inGame: true, speed: "NORMAL" }));
  render(
    <main
      className="base_main"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          back();
        }
      }}
    >
      <div className="gameWorkspace" />
      <button>Fleet</button>
    </main>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => {
    await Promise.resolve();
  });
  f.emit({ actions: ["menuAlt"] });
  expect(back).toHaveBeenCalledTimes(1);
  expect(store.getState().game.speed).toBe("NORMAL");
});

it("keeps the solo Start binding as pause during gameplay", async () => {
  store.dispatch(delta({ speed: "NORMAL" }));
  render(<Game />);
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => {
    await Promise.resolve();
  });
  expect(f.desktop.setInputContext).toHaveBeenCalledWith("Gameplay");
  f.emit({ actions: ["menu"] });
  expect(store.getState().game.speed).toBe("PAUSED");
});

it.each(["menu", "menuAlt"] as const)(
  "keeps solo %s as Back in the Menu action set",
  async (action) => {
    const back = jest.fn();
    render(
      <main className="base_main">
        <button aria-label="Back" onClick={back}>
          Back
        </button>
      </main>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    expect(f.desktop.setInputContext).toHaveBeenCalledWith("Menu");
    f.emit({ actions: [action] });
    expect(back).toHaveBeenCalledTimes(1);
  },
);

it.each([false, true])(
  "toggles the map layers with View across action sets (seat: %s)",
  async (seat) => {
    const post = jest.fn();
    if (seat)
      window.electrifyCouch = {
        role: "seat",
        seatId: "local-p2",
        getGeneration: () => 1,
        ready: async () => {},
        onMessage: () => () => {},
        post,
      };
    store.dispatch(delta({ inGame: true, speed: "NORMAL" }));
    store.dispatch(navigate("FACILITIES"));
    render(
      <main className="base_main">
        <div className="gameWorkspace">
          <MapStatusLayers
            showStatus
            onStatusChange={() => {}}
            showNames={false}
            onNamesChange={() => {}}
          />
        </div>
      </main>,
    );
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    const toggle = screen.getByRole("button", { name: "Map layers" });
    expect(f.desktop.setInputContext).toHaveBeenLastCalledWith("Gameplay");
    f.emit({ context: "Gameplay", actions: ["select"] });
    await act(async () => {
      await Promise.resolve();
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(f.desktop.setInputContext).toHaveBeenLastCalledWith("Menu");
    const previousCrypto = Object.getOwnPropertyDescriptor(
      globalThis,
      "crypto",
    );
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { randomUUID: () => "menu-request" },
    });
    try {
      f.emit({ context: "Menu", actions: ["menuAlt"] });
      expect(post).not.toHaveBeenCalledWith(
        expect.objectContaining({ kind: "global-menu" }),
      );
    } finally {
      if (previousCrypto)
        Object.defineProperty(globalThis, "crypto", previousCrypto);
      else Reflect.deleteProperty(globalThis, "crypto");
    }
    await act(async () => {
      await Promise.resolve();
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  },
);

it("keeps select inert while a tool is open", async () => {
  store.dispatch(delta({ inGame: true, speed: "NORMAL" }));
  store.dispatch(navigate("FACILITIES"));
  const opened = jest.fn();
  render(
    <main className="base_main">
      <div className="gameWorkspace">
        <div className="tileWorkspaceBuilding">
          <button>Generator options</button>
        </div>
        <button
          className="territoryMapLayerToggle"
          aria-label="Map layers"
          onClick={opened}
        >
          Layers
        </button>
      </div>
    </main>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => {
    await Promise.resolve();
  });
  f.emit({ actions: ["select"] });
  expect(opened).not.toHaveBeenCalled();
});

it("keeps select inert while another dialog owns the map", async () => {
  store.dispatch(delta({ inGame: true, speed: "NORMAL" }));
  store.dispatch(navigate("FACILITIES"));
  const opened = jest.fn();
  render(
    <>
      <main className="base_main">
        <div className="gameWorkspace">
          <button
            className="territoryMapLayerToggle"
            aria-label="Map layers"
            onClick={opened}
          >
            Layers
          </button>
        </div>
      </main>
      <section role="dialog" aria-label="Purchase a generator">
        <button>Pay cash</button>
      </section>
    </>,
  );
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => {
    await Promise.resolve();
  });
  f.emit({ actions: ["select"] });
  expect(opened).not.toHaveBeenCalled();
});

it("keeps select inert outside gameplay and off the facilities map", async () => {
  const opened = jest.fn();
  const toggle = () => (
    <button
      className="territoryMapLayerToggle"
      aria-label="Map layers"
      onClick={opened}
    >
      Layers
    </button>
  );
  const view = render(<main className="base_main">{toggle()}</main>);
  const f = bridge();
  stop = startDesktopInput(store, f.desktop);
  await act(async () => {
    await Promise.resolve();
  });
  // No game workspace: the Menu action set owns the controls, so select stays inert.
  f.emit({ actions: ["select"] });
  expect(opened).not.toHaveBeenCalled();
  store.dispatch(delta({ inGame: true, speed: "NORMAL" }));
  store.dispatch(navigate("FLEET"));
  view.rerender(
    <main className="base_main">
      <div className="gameWorkspace">{toggle()}</div>
    </main>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  // The layers live on the facilities map, not the fleet list.
  f.emit({ actions: ["select"] });
  expect(opened).not.toHaveBeenCalled();
});

describe("pointer visibility", () => {
  const root = document.documentElement;
  function startWithUI() {
    render(
      <Provider store={store}>
        <main className="base_main">
          <div className="gameWorkspace">
            <button className="gameMenuButton">Menu</button>
          </div>
        </main>
      </Provider>,
    );
  }
  const trusted = (type: string, listeners: jest.SpyInstance): void => {
    const handler = listeners.mock.calls.find(
      ([name]) => name === type,
    )?.[1] as EventListener | undefined;
    act(() =>
      handler?.({ isTrusted: true, target: document.body } as unknown as Event),
    );
  };

  it("hides the pointer on controller input and restores it on mouse or keyboard input", async () => {
    const listeners = jest.spyOn(document, "addEventListener");
    startWithUI();
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });

    expect(root.dataset.cursorHidden).toBeUndefined();
    f.emit({ actions: ["down"] });
    expect(root.dataset.cursorHidden).toBe("true");

    trusted("wheel", listeners);
    expect(root.dataset.cursorHidden).toBeUndefined();

    f.emit({ actions: ["down"] });
    expect(root.dataset.cursorHidden).toBe("true");
    trusted("pointermove", listeners);
    expect(root.dataset.cursorHidden).toBeUndefined();

    f.emit({ actions: ["down"] });
    expect(root.dataset.cursorHidden).toBe("true");
    trusted("keydown", listeners);
    expect(root.dataset.cursorHidden).toBeUndefined();

    f.emit({ actions: ["down"] });
    expect(root.dataset.cursorHidden).toBe("true");
    trusted("pointerdown", listeners);
    expect(root.dataset.cursorHidden).toBeUndefined();
  });

  it("ignores untrusted pointer movement", async () => {
    startWithUI();
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    f.emit({ actions: ["down"] });
    expect(root.dataset.cursorHidden).toBe("true");
    fireEvent.pointerMove(document.body);
    expect(root.dataset.cursorHidden).toBe("true");
  });

  it("shows the pointer when the controller disconnects or the service stops", async () => {
    startWithUI();
    const f = bridge();
    stop = startDesktopInput(store, f.desktop);
    await act(async () => {
      await Promise.resolve();
    });
    f.emit({ actions: ["down"] });
    expect(root.dataset.cursorHidden).toBe("true");
    f.emit({ connected: false, actions: [] });
    expect(root.dataset.cursorHidden).toBeUndefined();

    f.emit({ actions: ["down"] });
    expect(root.dataset.cursorHidden).toBe("true");
    stop?.();
    expect(root.dataset.cursorHidden).toBeUndefined();
  });
});
