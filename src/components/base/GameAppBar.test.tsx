import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  deriveExpandedSummary,
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
  summarizeTimeline,
} from "../../helpers/DateTime";
import { TICK_MINUTES } from "../../Constants";
import { formatMoneyStable, formatForecastMoney } from "../../helpers/Format";
import { ThemeProvider } from "@mui/material/styles";
import { createAppTheme } from "../../Theme";
import userEvent from "@testing-library/user-event";
import { createGame } from "../../testing/Simulator";
import { modScenario } from "../../mods/ModScenario";
import { SpeedType, TickPresentFutureType } from "../../Types";
import {
  GameAppBar,
  getGridHealth,
  monthProfit,
  Props,
  reserveCapacityW,
  stableGridSummary,
} from "./GameAppBar";

let mockDesktop = false;
let mockPaneLayout = true;
jest.mock("../../Globals", () => ({
  ...jest.requireActual("../../Globals"),
  isBigScreen: () => true,
  isDesktopScreen: () => mockDesktop,
  isPaneLayout: () => mockPaneLayout,
}));

function renderAppBar(overrides: Partial<Props> = {}) {
  const game = createGame({ scenarioId: 101 });
  const props: Props = {
    game: { ...game, inGame: true },
    onManual: () => undefined,
    onNextTutorial: () => undefined,
    onQuit: () => undefined,
    onSettings: () => undefined,
    onSpeedChange: () => undefined,
    ...overrides,
  };
  return render(
    <ThemeProvider theme={createAppTheme("light")}>
      <GameAppBar {...props} />
    </ThemeProvider>,
  );
}

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  window.matchMedia = (query: string) => ({
    ...originalMatchMedia(query),
    matches:
      ((query.includes("min-width:1300px") ||
        query.includes("min-width:1120px") ||
        query.includes("min-width:700px")) &&
        mockDesktop) ||
      (query.includes("min-width:600px") && mockPaneLayout),
  });
});
afterEach(() => {
  window.matchMedia = originalMatchMedia;
});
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

describe("GameAppBar", () => {
  it("presents precise game time and local daylight on an analog face", () => {
    const game = createGame({ scenarioId: 101 });
    renderAppBar({
      game: {
        ...game,
        inGame: true,
        date: getDateFromMinute(735, game.startingYear),
      },
    });
    const clock = screen.getByRole("group", { name: "Game clock" });
    expect(clock).toHaveTextContent("12:15 PM");
    expect(clock).toHaveAttribute("data-clock-light", "day");
    expect(clock).not.toHaveTextContent("·");
  });

  it("keeps the digital date and time when the player selects Digital", () => {
    const game = createGame({ scenarioId: 101 });
    renderAppBar({ game: { ...game, inGame: true }, clockType: "digital" });
    const clock = screen.getByRole("group", { name: "Game clock" });
    expect(clock).toHaveTextContent(
      `${game.date.month} ${game.date.year}, 12 AM`,
    );
  });

  it("labels the calendar progress with the simulated year", () => {
    const game = createGame({ scenarioId: 101 });
    renderAppBar({
      game: {
        ...game,
        inGame: true,
        date: { ...game.date, percentOfYear: 0.45 },
      },
    });
    const progress = screen.getByRole("progressbar", {
      name: `Year ${game.date.year} elapsed`,
    });
    expect(progress).not.toHaveTextContent("Year elapsed");
    expect(progress).toHaveAttribute("aria-valuenow", "45");
  });

  it.each<{ seat: string; selectedSpeed: SpeedType; selectedLabel: string }>([
    { seat: "local-p1", selectedSpeed: "FAST", selectedLabel: "fast speed" },
    {
      seat: "local-p2",
      selectedSpeed: "NORMAL",
      selectedLabel: "normal speed",
    },
  ])(
    "shows $seat's own speed controls beside company cash while common chrome stays in the shell",
    ({ seat, selectedSpeed, selectedLabel }) => {
      const previous = Object.getOwnPropertyDescriptor(
        window,
        "electrifyCouch",
      );
      Object.defineProperty(window, "electrifyCouch", {
        configurable: true,
        value: { role: "seat" },
      });
      try {
        const game = createGame({ scenarioId: 101 });
        game.inGame = true;
        game.speed = "SLOW";
        game.multiplayer = {
          seat,
          clock: {
            activeSpeed: "SLOW",
            selectedSpeed,
            reason: "",
            readyRequired: false,
            ready: false,
            players: [
              { id: "local-p1", name: "North Power", selectedSpeed: "FAST" },
              { id: "local-p2", name: "South Power", selectedSpeed: "NORMAL" },
            ],
          },
        };
        const onSpeedChange = jest.fn();
        renderAppBar({ game, onSpeedChange });
        expect(
          screen.getByText(
            formatMoneyStable(
              getTimeFromTimeline(game.date.minute, game.timeline)!.cash,
            ),
          ),
        ).toBeVisible();
        expect(
          screen.getByRole("button", {
            name: /Current grid status:|Open the Reserve manual entry/,
          }),
        ).toBeVisible();
        expect(screen.queryByRole("button", { name: "menu" })).toBeNull();
        expect(screen.queryByLabelText("Mission progress")).toBeNull();
        expect(screen.queryByRole("progressbar")).toBeNull();
        const speeds = screen.getByRole("group", { name: "your game speed" });
        expect(within(speeds).getAllByRole("button")).toHaveLength(5);
        expect(
          within(speeds).getByRole("button", { name: selectedLabel }),
        ).toHaveAttribute("aria-pressed", "true");
        expect(
          within(speeds).getByRole("button", { name: "slow speed" }),
        ).toHaveAttribute("aria-current", "true");
        fireEvent.click(
          within(speeds).getByRole("button", { name: "fast speed" }),
        );
        expect(onSpeedChange).toHaveBeenCalledWith("FAST");
      } finally {
        if (previous) Object.defineProperty(window, "electrifyCouch", previous);
        else delete window.electrifyCouch;
      }
    },
  );

  it("disables speed changes after this company's multiplayer run ends", () => {
    const game = createGame({ scenarioId: 101 });
    game.inGame = true;
    game.multiplayer = {
      seat: "local-p1",
      ending: { outcome: "bankrupt", title: "Bankrupt", month: 1 },
    };
    const onSpeedChange = jest.fn();
    renderAppBar({ game, onSpeedChange });
    const speeds = screen.getByRole("group", { name: "game speed" });
    for (const button of within(speeds).getAllByRole("button")) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(onSpeedChange).not.toHaveBeenCalled();
  });

  it.each([1, -1, 0])(
    "shows the current month profit forecast beside cash on desktop (%s)",
    (sign) => {
      mockDesktop = true;
      try {
        const game = createGame({ scenarioId: 101 });
        game.inGame = true;
        const tick = {
          ...game.timeline[0],
          revenue: sign > 0 ? 200000 : 0,
          expensesFuel: sign < 0 ? 100000 : 0,
          expensesOM: 0,
          expensesCarbonFee: 0,
          expensesInterest: sign === 0 ? 0 : 10000,
          expensesPolicy: 0,
          expensesImports: sign === 0 ? 0 : 5000,
        };
        game.timeline = [
          { ...tick, minute: 0 },
          { ...tick, minute: TICK_MINUTES },
          { ...tick, minute: MINUTES_PER_MONTH, revenue: 1000000000 },
        ];
        // Two current-month samples include interest and imports; the next month is excluded.
        const expected = sign > 0 ? 370000 : sign < 0 ? -230000 : 0;
        renderAppBar({ game });
        const profit = screen.getByLabelText(
          `Monthly profit forecast ${formatForecastMoney(expected)}`,
        );
        expect(profit).toHaveTextContent(
          `${expected > 0 ? "+" : ""}${formatForecastMoney(expected)}/mo`,
        );
        const palette = createAppTheme("light").palette;
        expect(profit).toHaveStyle({
          color:
            sign < 0
              ? palette.error.main
              : sign > 0
                ? palette.success.main
                : palette.text.secondary,
        });
      } finally {
        mockDesktop = false;
      }
    },
  );

  it("opens inline feedback with the active scenario from the game menu", () => {
    const onFeedback = jest.fn();
    renderAppBar({ onFeedback });
    fireEvent.click(screen.getByRole("button", { name: "menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Share feedback" }));
    expect(onFeedback).toHaveBeenCalledWith(101);
  });

  it("keeps the menu action named consistently while announcing offline saving", () => {
    const online = jest
      .spyOn(window.navigator, "onLine", "get")
      .mockReturnValue(false);
    try {
      renderAppBar();
      const menu = screen.getByRole("button", { name: "menu" });
      expect(menu).toHaveAccessibleDescription(
        "Offline: saving to this device only",
      );
      fireEvent.click(menu);
      expect(
        screen.getByRole("menuitem", {
          name: "Offline: saving to this device only",
        }),
      ).toHaveAttribute("aria-disabled", "true");
    } finally {
      online.mockRestore();
    }
  });

  it.each(["click", "{Enter}", " "])(
    "opens scenario info from the months remaining with %s",
    async (action) => {
      const onEvidence = jest.fn();
      renderAppBar({ onEvidence });
      const months = screen.getByRole("button", { name: /months left$/ });
      if (action === "click") await userEvent.click(months);
      else {
        act(() => months.focus());
        await userEvent.keyboard(action);
      }
      expect(onEvidence).toHaveBeenCalledTimes(1);
      expect(onEvidence).toHaveBeenCalledWith("mission-details");
    },
  );

  it.each(["idle", "saving", "saved"] as const)(
    "keeps routine %s indicators off the game screen",
    (saveState) => {
      renderAppBar({
        saveState,
        savedAt: new Date().toISOString(),
        activeSave: { id: "A", name: "Experiment" },
      });
      expect(
        screen.queryByText(/Saved just now|Saving…|Preparing save…/),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "menu" }));
      expect(
        screen.queryByRole("menuitem", { name: /Rename/ }),
      ).not.toBeInTheDocument();
    },
  );
  it("shows save failure details in a themed tooltip and opens recovery", async () => {
    const onSavedGames = jest.fn();
    renderAppBar({
      saveState: "failed",
      saveError: "Browser storage is full.",
      onSavedGames,
    });
    const status = screen.getByRole("alert");
    expect(status).toHaveAttribute("data-save-state", "failed");
    const manage = screen.getByRole("button", {
      name: "Save failed · Manage saves",
    });
    expect(status).not.toHaveAttribute("title");
    expect(manage).not.toHaveAttribute("title");
    fireEvent.mouseOver(manage);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Browser storage is full.",
    );
    fireEvent.click(manage);
    expect(onSavedGames).toHaveBeenCalledTimes(1);
  });
  it("labels a modded run as unranked in words for the whole run", () => {
    const scenario = modScenario({
      schemaVersion: 1,
      gameApi: 1,
      id: "grid",
      title: "Grid",
      creator: "A",
      version: "1",
      description: "A modded grid for testing its unranked label.",
      seed: 42,
      baseScenarioId: 999,
    });
    const game = createGame({ scenarioId: 999, scenario });
    const { unmount } = renderAppBar();
    expect(screen.queryByText("Modded · Unranked")).toBeNull();
    unmount();
    renderAppBar({ game: { ...game, inGame: true } });
    expect(screen.getByText("Modded · Unranked")).toBeInTheDocument();
  });
  afterEach(() => {
    mockDesktop = false;
  });

  it("labels the frame-aligned speeds and offers ULTRA only on desktop-sized screens", async () => {
    const { unmount } = renderAppBar();
    const fast = screen.getByRole("button", { name: "fast speed" });
    expect(fast).not.toHaveAttribute("title");
    fireEvent.pointerOver(fast);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "fast speed (12×)",
    );
    expect(screen.queryByRole("button", { name: "ultra speed" })).toBeNull();
    unmount();

    mockDesktop = true;
    renderAppBar();
    const ultra = screen.getByRole("button", { name: "ultra speed" });
    expect(ultra).not.toHaveAttribute("title");
    fireEvent.pointerOver(ultra);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "ultra speed (24×)",
    );
  });

  it("drops ULTRA to FAST once the screen is no longer desktop-sized", () => {
    const onSpeedChange = jest.fn();
    const game = createGame({ scenarioId: 101 });
    renderAppBar({
      game: { ...game, inGame: true, speed: "ULTRA" },
      onSpeedChange,
    });
    expect(onSpeedChange).toHaveBeenCalledWith("FAST");
  });

  it("keeps a multiplayer player's ULTRA selection on phones while the shared clock is paused", () => {
    const game = createGame({ scenarioId: 101 });
    const onSpeedChange = jest.fn();
    renderAppBar({
      onSpeedChange,
      game: {
        ...game,
        inGame: true,
        speed: "PAUSED",
        multiplayer: {
          seat: "1",
          clock: {
            activeSpeed: "PAUSED",
            selectedSpeed: "ULTRA",
            reason: "Waiting for players",
            readyRequired: true,
            ready: false,
            players: [
              { id: "1", name: "Player 1", selectedSpeed: "ULTRA" },
              { id: "2", name: "Player 2", selectedSpeed: "SLOW" },
            ],
          },
        },
      },
    });
    expect(screen.getByRole("button", { name: "ultra speed" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("group", { name: "your game speed" }),
    ).toHaveAccessibleDescription(/Game speed: Paused/);
    expect(onSpeedChange).not.toHaveBeenCalled();
    expect(
      screen.getByRole("group", { name: "your game speed" }),
    ).toHaveAccessibleDescription(/Player 2 selected 1×/);
    fireEvent.click(screen.getByRole("button", { name: "ultra speed" }));
    expect(onSpeedChange).toHaveBeenCalledWith("ULTRA");
  });

  /* eslint-disable testing-library/no-container, testing-library/no-node-access --
     where the status row sits in the bar is the behaviour under test */
  it("folds the status row into the top bar, between the date and the speeds, on wide windows", () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = (query: string) =>
      ({
        ...matchMedia(query),
        matches: query.includes("min-width:1120px"),
      }) as MediaQueryList;
    try {
      const { container } = renderAppBar();
      const appbar = container.querySelector("#appbar")!;
      const toolbar = appbar.querySelector("#topbar .MuiToolbar-root")!;
      expect(appbar).toHaveClass("appbarSingleRow");
      expect(Array.from(toolbar.children, (child) => child.className)).toEqual([
        expect.stringContaining("gameMenuButton"),
        expect.stringContaining("gameStatus"),
        "gameStatusBar",
        "",
      ]);
      expect(toolbar.lastElementChild).toHaveAttribute(
        "id",
        "speedChangeButtons",
      );
      expect(appbar.querySelectorAll(".gameStatusBar")).toHaveLength(1);
      // The months label keeps its full text for assistive tech and copy, only its tail can hide.
      expect(
        screen.getByRole("button", { name: /^\d+ months left$/ }),
      ).toBeInTheDocument();
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it.each([/Wildfire emergency/, /months left$/])(
    "keeps keyboard focus on %s when the window crosses the single-row width",
    async (name) => {
      const matchMedia = window.matchMedia;
      let wide = false;
      const listeners = new Set<() => void>();
      window.matchMedia = (query: string) =>
        ({
          ...matchMedia(query),
          get matches() {
            return /min-width:(1120|1300)px/.test(query) && wide;
          },
          addListener: (listener: () => void) => listeners.add(listener),
          removeListener: (listener: () => void) => listeners.delete(listener),
          addEventListener: (_: string, listener: () => void) =>
            listeners.add(listener),
          removeEventListener: (_: string, listener: () => void) =>
            listeners.delete(listener),
        }) as unknown as MediaQueryList;
      const resize = (next: boolean) =>
        act(async () => {
          wide = next;
          listeners.forEach((listener) => listener());
        });
      try {
        const { container } = renderAppBar({
          activeEvents: [
            {
              key: "fire",
              title: "Wildfire emergency",
              importance: "CRITICAL",
              count: 1,
              throughLabel: "through Mar 2026",
            },
          ],
        });
        const control = () => screen.getByRole("button", { name });
        await act(async () => control().focus());
        // Document geometry can still report the wide layout when the media query changes.
        mockDesktop = true;
        await resize(true);
        expect(
          screen.getByRole("button", { name: "ultra speed" }),
        ).toBeVisible();
        expect(
          container.querySelector("#topbar .gameStatusBar"),
        ).not.toBeNull();
        expect(control()).toHaveFocus();
        await resize(false);
        expect(
          screen.queryByRole("button", { name: "ultra speed" }),
        ).toBeNull();
        expect(container.querySelector("#topbar .gameStatusBar")).toBeNull();
        expect(control()).toHaveFocus();
      } finally {
        window.matchMedia = matchMedia;
      }
    },
  );

  it("keeps the status in its own row below the top bar on narrower windows", () => {
    const { container } = renderAppBar();
    const appbar = container.querySelector("#appbar")!;
    expect(appbar).not.toHaveClass("appbarSingleRow");
    expect(appbar.querySelector("#topbar .gameStatusBar")).toBeNull();
    expect(appbar.querySelector(":scope > .gameStatusBar")).not.toBeNull();
  });

  /* eslint-enable testing-library/no-container, testing-library/no-node-access */

  it.each([
    [100, /Keep ≥80% of customer baseline/],
    [116, /Acquire utilities \(0\/3\)/],
  ] as const)(
    "adds only an authored goal to the term button for scenario %i",
    (scenarioId, goal) => {
      const game = createGame({ scenarioId });
      renderAppBar({ game: { ...game, inGame: true } });
      const term = screen.getByRole("button", { name: /months left$/ });
      expect(term).toHaveAccessibleDescription(goal);
      expect(term).toHaveTextContent(goal);
    },
  );

  it("shows the term alone when only the standard requirements apply", () => {
    const game = createGame({ scenarioId: 104 });
    renderAppBar({ game: { ...game, inGame: true } });
    const term = screen.getByRole("button", { name: /months left$/ });
    expect(term).not.toHaveAccessibleDescription();
    expect(term).toHaveTextContent(/^\d+ months left$/);
  });

  it("uses reachable reserve from the simulation rather than plant nameplates", () => {
    const game = createGame({ scenarioId: 101 });
    const now = getTimeFromTimeline(game.date.minute, game.timeline)!;
    now.supplyW = now.demandW;
    now.reserveW = now.demandW * 0.25;
    // Changing a displayed nameplate cannot invent immediately available output.
    game.facilities = game.facilities.map((plant) => ({
      ...plant,
      peakW: 1e15,
    }));
    expect(reserveCapacityW(game, now)).toBe(now.reserveW);
    renderAppBar({ game: { ...game, inGame: true } });
    expect(screen.getByText(/^NOW/)).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Current grid status: NOW .* reserve/),
    ).toBeVisible();
  });

  it("keeps a stable current reserve separate from a future shortfall on phones", async () => {
    mockPaneLayout = false;
    const game = createGame({ scenarioId: 101 });
    const now = getTimeFromTimeline(game.date.minute, game.timeline)!;
    now.demandW = 72e6;
    now.supplyW = now.demandW;
    now.reserveW = 10e6;
    const later = game.timeline.find((tick) => tick.minute > now.minute)!;
    later.demandW = later.supplyW + 120e6;
    expect(getGridHealth(game, now)).toMatchObject({
      state: "stable",
      metric: "10MW reserve",
    });
    expect(stableGridSummary(game, now)).toBe(
      "Stable, 72MW demand met with 10MW reserve",
    );
    renderAppBar({ game: { ...game, inGame: true } });
    const status = screen.getByRole("button", {
      name: /Current grid status: NOW 10MW reserve. FUTURE Short at/,
    });
    expect(status).toHaveTextContent(/NOW 10MW reserve/);
    expect(status).toHaveTextContent(/FUTURE Short at/);
    fireEvent.click(status);
    expect(
      await screen.findByRole("dialog", { name: "Grid status" }),
    ).toHaveTextContent(/120MW short at .* this month/);
    mockPaneLayout = true;
  });

  it.each([
    {
      reserveW: 5e6,
      supplyW: 100e6,
      state: "low-reserve",
      metric: "5MW reserve",
    },
    { reserveW: 0, supplyW: 100e6, state: "at-limit", metric: "0MW reserve" },
    { reserveW: 500e6, supplyW: 90e6, state: "blackout", metric: "10MW short" },
  ])(
    "distinguishes the current $state",
    ({ reserveW, supplyW, state, metric }) => {
      const game = createGame({ scenarioId: 101 });
      const now = { ...game.timeline[0], demandW: 100e6, supplyW, reserveW };
      expect(getGridHealth(game, now)).toMatchObject({ state, metric });
    },
  );

  it("shows active events in the mission row and opens Events", () => {
    const onEvidence = jest.fn();
    renderAppBar({
      activeEvents: [
        {
          key: "fire",
          title: "Wildfire emergency",
          importance: "CRITICAL",
          count: 1,
          throughLabel: "through Mar 2026",
        },
      ],
      onEvidence,
    });
    const chip = screen.getByRole("button", { name: /Wildfire emergency/ });
    const readout = screen.getByLabelText(/Current grid status/);
    expect(readout).not.toContainElement(chip);
    expect(screen.getByLabelText("Mission progress")).toContainElement(chip);
    fireEvent.click(chip);
    expect(onEvidence).toHaveBeenCalledWith({ card: "EVENTS" });
  });

  it("leaves active events to the tutorial HUD", () => {
    const game = createGame({ scenarioId: 0 });
    renderAppBar({
      game: { ...game, inGame: true },
      activeEvents: [
        {
          key: "fire",
          title: "Wildfire emergency",
          importance: "CRITICAL",
          count: 1,
          throughLabel: "through Mar 2026",
        },
      ],
    });
    expect(screen.queryByRole("button", { name: /Active events/ })).toBeNull();
  });

  it("returns focus to the primary action after Save & Quit", () => {
    jest.useFakeTimers();
    const target = document.createElement("button");
    target.dataset.mainAction = "";
    attach(target);
    const onQuit = jest.fn();
    renderAppBar({ onQuit });

    fireEvent.click(screen.getByRole("button", { name: "menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save & Quit" }));
    act(() => jest.advanceTimersByTime(350));

    expect(onQuit).toHaveBeenCalled();
    expect(target).toHaveFocus();
  });

  it("Save & Quit preserves a later menu selection", () => {
    jest.useFakeTimers();
    renderAppBar();
    fireEvent.click(screen.getByRole("button", { name: "menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save & Quit" }));
    render(
      <>
        <button data-main-action>Continue</button>
        <button>Saved games shortcut</button>
      </>,
    );
    const library = screen.getByRole("button", {
      name: "Saved games shortcut",
    });
    act(() => library.focus());
    fireEvent.keyDown(library, { key: "Enter" });
    act(() => jest.advanceTimersByTime(350));
    expect(library).toHaveFocus();
  });

  it("leaves campaign reconnect and save status out of the multiplayer menu", () => {
    const game = createGame({ scenarioId: 101 });
    renderAppBar({
      game: {
        ...game,
        inGame: true,
        multiplayer: { seat: "1" },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "menu" }));
    expect(
      screen.queryByRole("menuitem", { name: "Reconnect to campaign" }),
    ).toBeNull();
    expect(screen.queryByText(/Device save/)).toBeNull();
    expect(screen.queryByText(/Confirmed online save/)).toBeNull();
    expect(screen.queryByText(/required players return/)).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Leave" })).toBeVisible();
  });

  it.each([false, true])(
    "keeps the solo save library outside a multiplayer game (%s)",
    (multiplayer) => {
      const game = createGame({ scenarioId: 101 });
      const onQuit = jest.fn();
      renderAppBar({
        game: {
          ...game,
          inGame: true,
          multiplayer: multiplayer ? { seat: "1" } : undefined,
        },
        onQuit,
      });
      fireEvent.click(screen.getByRole("button", { name: "menu" }));
      expect(
        screen.queryAllByRole("menuitem", { name: "Saved games" }),
      ).toHaveLength(multiplayer ? 0 : 1);
      fireEvent.click(
        screen.getByRole("menuitem", {
          name: multiplayer ? "Leave" : "Save & Quit",
        }),
      );
      expect(onQuit).toHaveBeenCalledTimes(1);
    },
  );
});

test("monthProfit is exactly the profit of the month summary", () => {
  const game = createGame({ scenarioId: 101 });
  const base = game.timeline[0];
  const month = 3;
  const timeline: TickPresentFutureType[] = Array.from(
    { length: 400 },
    (_, i) => ({
      ...base,
      minute: (month - 1) * MINUTES_PER_MONTH + i * TICK_MINUTES * 7,
      revenue: 1234.5678 + i * 0.1 + Math.sin(i) * 1e5,
      expensesFuel: 987.654321 + i * 0.37,
      expensesOM: 12.3456789 * (i + 1),
      expensesCarbonFee: i % 3 ? 0.1 * i : 1e6 / (i + 1),
      expensesInterest: 4567.891 / (i + 3),
      expensesPolicy: i % 2 ? 0.3333333 * i : 0,
      expensesImports: i % 5 ? 0 : 77.7777 * i + 0.01,
    }),
  );
  for (const m of [month - 1, month, month + 1, 99]) {
    expect(monthProfit(timeline, m)).toBe(
      deriveExpandedSummary(
        summarizeTimeline(
          timeline,
          game.startingYear,
          (tick) => Math.floor(tick.minute / MINUTES_PER_MONTH) === m,
        ),
      ).profit,
    );
  }
});
