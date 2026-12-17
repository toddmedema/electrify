import * as React from "react";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  GameToolMemoryContext,
  useBuildSize,
  useToolScroll,
  useToolFocusMemory,
  rememberToolInput,
} from "./GameToolMemory";
import { wToSliderTick } from "../../helpers/BuildSizing";

let inputMemory: Map<string, unknown>;
let stopInput: () => void;
beforeEach(() => {
  inputMemory = new Map();
  stopInput = rememberToolInput(() => inputMemory);
});

test.each(["inside", "outside"])(
  "a button %s the list remembers scroll before its scroll event",
  (position) => {
    function Tool() {
      const [detail, setDetail] = React.useState(false);
      const ref = useToolScroll<HTMLDivElement>(detail ? "detail" : "list");
      const button = (
        <button onClick={() => setDetail(!detail)}>
          {detail ? "Back" : "Open detail"}
        </button>
      );
      return (
        <>
          {position === "outside" && button}
          <div ref={ref} role="region" aria-label="Tool">
            {position === "inside" && button}
          </div>
        </>
      );
    }
    const memory = new Map<string, unknown>();
    render(
      <GameToolMemoryContext.Provider value={memory}>
        <Tool />
      </GameToolMemoryContext.Provider>,
    );
    const body = screen.getByRole("region", { name: "Tool" });
    // Browsers dispatch scroll asynchronously, including when clicking scrolls a target into view.
    body.scrollTop = 180;
    fireEvent.click(screen.getByRole("button", { name: "Open detail" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(body.scrollTop).toBe(180);
  },
);

afterEach(() => {
  stopInput();
  delete document.documentElement.dataset.controllerInput;
});

test.each(["keyboard", "controller"])(
  "%s tools restore the same semantic control after remount and delayed readiness without a layout preference",
  async (device) => {
    const memory = inputMemory;
    function Workspace({
      tool,
      loading = false,
    }: {
      tool: string;
      loading?: boolean;
    }) {
      const ref = React.useRef<HTMLDivElement>(null);
      useToolFocusMemory(ref, memory, tool);
      return (
        <div ref={ref}>
          <section data-game-tool={tool} key={tool}>
            <button>First</button>
            <button aria-label={`Inspect ${tool}`} disabled={loading}>
              Inspect
            </button>
          </section>
        </div>
      );
    }
    const view = render(<Workspace tool="BUILD_GENERATORS" />);
    if (device === "controller")
      document.documentElement.dataset.controllerInput = "true";
    else fireEvent.keyDown(document, { key: "Tab" });
    act(() =>
      screen.getByRole("button", { name: "Inspect BUILD_GENERATORS" }).focus(),
    );
    view.rerender(<Workspace tool="INSIGHTS" />);
    act(() => screen.getByRole("button", { name: "First" }).focus());
    view.rerender(<Workspace tool="BUILD_GENERATORS" loading />);
    expect(
      screen.getByRole("button", { name: "Inspect BUILD_GENERATORS" }),
    ).toBeDisabled();
    view.rerender(<Workspace tool="BUILD_GENERATORS" />);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Inspect BUILD_GENERATORS" }),
      ).toHaveFocus(),
    );
  },
);

test("pointer tool changes and pointer input during a pending restore retain pointer focus", async () => {
  const memory = inputMemory;
  function Workspace({ tool }: { tool: string }) {
    const ref = React.useRef<HTMLDivElement>(null);
    useToolFocusMemory(ref, memory, tool);
    return (
      <div ref={ref}>
        <button>Dock</button>
        <section key={tool} data-game-tool={tool}>
          <button>Inspect {tool}</button>
        </section>
      </div>
    );
  }
  const view = render(<Workspace tool="Build" />);
  screen.getByRole("button", { name: "Inspect Build" }).focus();
  fireEvent.pointerDown(screen.getByRole("button", { name: "Dock" }));
  screen.getByRole("button", { name: "Dock" }).focus();
  view.rerender(<Workspace tool="Insights" />);
  view.rerender(<Workspace tool="Build" />);
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(screen.getByRole("button", { name: "Dock" })).toHaveFocus();

  fireEvent.keyDown(document, { key: "Tab" });
  view.rerender(<Workspace tool="Insights" />);
  view.rerender(<Workspace tool="Build" />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Dock" }));
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(screen.getByRole("button", { name: "Dock" })).toHaveFocus();
});

test.each(["keyboard", "pointer"])(
  "%s intent while Settings replaces the workspace governs restored widget focus and scrolling",
  async (device) => {
    function Workspace() {
      const ref = React.useRef<HTMLDivElement>(null);
      useToolFocusMemory(ref, inputMemory, "Programs");
      const scroll = useToolScroll<HTMLDivElement>("programs.scroll");
      return (
        <div ref={ref}>
          <section data-game-tool="Programs" ref={scroll} aria-label="Programs">
            <button>First</button>
            <input type="range" aria-label="Electricity price" />
          </section>
        </div>
      );
    }
    function App({ settings = false }) {
      return (
        <GameToolMemoryContext.Provider value={inputMemory}>
          {settings ? <button>Settings</button> : <Workspace />}
        </GameToolMemoryContext.Provider>
      );
    }
    const view = render(<App />);
    fireEvent.keyDown(document, { key: "Tab" });
    act(() => screen.getByRole("slider").focus());
    const pane = screen.getByRole("region", { name: "Programs" });
    pane.scrollTop = 180;
    fireEvent.scroll(pane);
    view.rerender(<App settings />);
    // Input must still be remembered while the workspace and its hook are unmounted.
    if (device === "keyboard") fireEvent.keyDown(document, { key: "Escape" });
    else
      fireEvent.pointerDown(screen.getByRole("button", { name: "Settings" }));
    view.rerender(<App />);
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    const price = screen.getByRole("slider", { name: "Electricity price" });
    expect(price.matches(":focus")).toBe(device === "keyboard");
    expect(screen.getByRole("region", { name: "Programs" }).scrollTop).toBe(
      180,
    );
  },
);

test.each(["keyboard", "controller"])(
  "%s tool closure preserves its explicitly focused dock destination",
  async (device) => {
    function Workspace({ tool = true }) {
      const ref = React.useRef<HTMLDivElement>(null);
      useToolFocusMemory(ref, inputMemory, tool ? "Programs" : "map");
      return (
        <div ref={ref}>
          <button>Programs dock</button>
          <div className="gameMapStage" hidden={tool}>
            <button>Fleet action</button>
          </div>
          {tool && (
            <section data-game-tool="Programs">
              <button>Close Programs</button>
            </section>
          )}
        </div>
      );
    }
    const view = render(<Workspace />);
    if (device === "controller")
      document.documentElement.dataset.controllerInput = "true";
    else fireEvent.keyDown(document, { key: "Escape" });
    act(() => screen.getByRole("button", { name: "Programs dock" }).focus());
    view.rerender(<Workspace tool={false} />);
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(screen.getByRole("button", { name: "Programs dock" })).toHaveFocus();
  },
);

test.each(["keyboard", "controller"])(
  "%s focus on a window heading over the map is not replaced by a map control",
  async (device) => {
    function Workspace() {
      const ref = React.useRef<HTMLDivElement>(null);
      useToolFocusMemory(ref, inputMemory, "map");
      return (
        <div ref={ref}>
          <div className="gameMapStage">
            <aside>
              <button>Power</button>
            </aside>
            <section>
              <h2 tabIndex={-1}>Build</h2>
            </section>
          </div>
        </div>
      );
    }
    if (device === "controller")
      document.documentElement.dataset.controllerInput = "true";
    else fireEvent.keyDown(document, { key: "Tab" });
    const view = render(<Workspace />);
    const heading = screen.getByRole("heading", { name: "Build" });
    act(() => heading.focus());
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(heading).toHaveFocus();
    view.unmount();
  },
);

test("Build shares the rail's first generator tick when the legacy default changes", () => {
  const memory = new Map<string, unknown>();
  const wrapper = ({ children }: React.PropsWithChildren) => (
    <GameToolMemoryContext.Provider value={memory}>
      {children}
    </GameToolMemoryContext.Provider>
  );
  const clearHydro = jest.fn();
  const first = wToSliderTick(100_000);
  const rail = renderHook(
    () => useBuildSize("project.generators", first, "west", clearHydro),
    { wrapper },
  );
  act(() => rail.result.current[3]({ Hydro: 125_000 }));
  const build = renderHook(
    () =>
      useBuildSize("project.generators", () => wToSliderTick(500_000), "west"),
    { wrapper },
  );

  expect(build.result.current[0]).toBe(first);
  expect(rail.result.current[0]).toBe(first);
  expect(build.result.current[2]).toEqual({ Hydro: 125_000 });
  expect(clearHydro).not.toHaveBeenCalled();
});
