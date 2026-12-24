import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  deriveExpandedSummary,
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
  summarizeTimeline,
} from "../../helpers/DateTime";
import { TICK_MINUTES } from "../../Constants";
import { isDesktopScreen } from "../../Globals";
import { formatMoneyStable, formatForecastMoney } from "../../helpers/Format";
import { ThemeProvider } from "@mui/material/styles";
import { createAppTheme } from "../../Theme";
import userEvent from "@testing-library/user-event";
import * as Projection from "../../helpers/Projection";
import { signature } from "./DeferredProjection";
import { createGame } from "../../testing/Simulator";
import gameReducer, { delta } from "../../reducers/Game";
import { schedulePolicy } from "../../reducers/GameActions";
import { modScenario } from "../../mods/ModScenario";
import { SpeedType, TickPresentFutureType } from "../../Types";
import {
  GameAppBar,
  getGridHealth,
  monthProfit,
  upcomingMonthProfit,
  Props,
  reserveCapacityW,
  stableGridSummary,
} from "./GameAppBar";
import { openPauseMenuFromEscape } from "./openPauseMenu";
import { getScenario } from "../../data/Scenarios";

let mockDesktop = false;
let mockPaneLayout = true;
jest.mock("../../Globals", () => ({
  ...jest.requireActual("../../Globals"),
  isBigScreen: () => true,
  isDesktopScreen: jest.fn(() => false),
  isPaneLayout: () => mockPaneLayout,
}));
jest.mocked(isDesktopScreen).mockImplementation(() => mockDesktop);

function appBar(overrides: Partial<Props>) {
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
  return (
    <ThemeProvider theme={createAppTheme()}>
      <GameAppBar {...props} />
    </ThemeProvider>
  );
}

function renderAppBar(overrides: Partial<Props> = {}) {
  return render(appBar(overrides));
}

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  window.matchMedia = (query: string) => ({
    ...originalMatchMedia(query),
    matches:
      ((query.includes("min-width:900px") ||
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
  it("replaces a payment and gives the new amount its own 1.7 seconds", () => {
    jest.useFakeTimers();
    const payment = (id: number, amount: number) =>
      appBar({ buildPayment: { id, amount, at: Date.now() } });
    const { rerender } = render(payment(1, 9e6));
    expect(screen.getByText("−$9M")).toHaveAttribute("aria-hidden", "true");
    act(() => jest.advanceTimersByTime(1000));
    rerender(payment(2, 1.8e6));
    expect(screen.queryByText("−$9M")).toBeNull();
    act(() => jest.advanceTimersByTime(1699));
    expect(screen.getByText("−$1.8M")).toBeVisible();
    act(() => jest.advanceTimersByTime(1));
    expect(screen.queryByText("−$1.8M")).toBeNull();
  });

  it("shows a fresh payment when a canceled project's ID is reused", () => {
    jest.useFakeTimers();
    const game = { ...createGame({ scenarioId: 101 }), inGame: true };
    const purchase = () =>
      appBar({ game, buildPayment: { id: 7, amount: 9e6, at: Date.now() } });
    const { rerender } = render(purchase());
    expect(screen.getByText("−$9M")).toBeVisible();
    act(() => jest.advanceTimersByTime(1700));
    expect(screen.queryByText("−$9M")).toBeNull();

    rerender(purchase());
    expect(screen.getByText("−$9M")).toBeVisible();
    act(() => jest.advanceTimersByTime(1700));
    expect(screen.queryByText("−$9M")).toBeNull();
  });

  it("refreshes sampled cash immediately without taking focus during fast forward", () => {
    jest.useFakeTimers();
    const game = createGame({ scenarioId: 101 });
    const frame = (
      minute: number,
      cash: number,
      buildPayment?: Props["buildPayment"],
    ) => {
      const date = getDateFromMinute(minute, game.startingYear);
      const now = getTimeFromTimeline(minute, game.timeline)!;
      return appBar({
        game: {
          ...game,
          inGame: true,
          speed: "FAST",
          date,
          timeline: [{ ...now, minute, cash }],
        },
        buildPayment,
      });
    };
    const { rerender } = render(frame(0, 20e6));
    const menu = screen.getByRole("button", { name: "menu" });
    act(() => menu.focus());
    rerender(frame(TICK_MINUTES, 21e6));
    expect(screen.getByText(formatMoneyStable(20e6))).toBeVisible();
    rerender(frame(TICK_MINUTES, 12e6, { id: 1, amount: 9e6, at: Date.now() }));
    expect(screen.getByText(formatMoneyStable(12e6))).toBeVisible();
    expect(menu).toHaveFocus();
    act(() => jest.advanceTimersByTime(1700));
    expect(menu).toHaveFocus();
  });

  it("samples fast readings but immediately shows a blackout and the paused time", () => {
    const game = createGame({ scenarioId: 101 });
    const frame = (tick: number, speed: SpeedType, blackout = false) => {
      const date = getDateFromMinute(tick * TICK_MINUTES, game.startingYear);
      const now = getTimeFromTimeline(date.minute, game.timeline)!;
      const current = {
        ...now,
        minute: date.minute,
        supplyW: blackout ? 0 : 100,
        demandW: 50,
        reserveW: blackout ? 0 : 50,
      };
      return appBar({
        game: { ...game, inGame: true, speed, date, timeline: [current] },
      });
    };
    const { rerender } = render(frame(0, "FAST"));
    const clock = screen.getByRole("group", { name: "Game clock" });
    rerender(frame(1, "FAST"));
    expect(clock).toHaveAttribute("data-game-minute", "0");
    rerender(frame(2, "FAST", true));
    expect(clock).toHaveAttribute("data-game-minute", "30");
    expect(
      screen.getByLabelText(/Current grid status: NOW .* short/),
    ).toBeInTheDocument();
    rerender(frame(3, "PAUSED", true));
    expect(clock).toHaveAttribute("data-game-minute", "45");
  });

  it("publishes the next fast reading once the hands have finished moving", () => {
    const game = createGame({ scenarioId: 101 });
    const frame = (tick: number) => {
      const date = getDateFromMinute(tick * TICK_MINUTES, game.startingYear);
      const now = getTimeFromTimeline(date.minute, game.timeline)!;
      return appBar({
        game: {
          ...game,
          inGame: true,
          speed: "FAST",
          date,
          timeline: [{ ...now, minute: date.minute }],
        },
      });
    };
    const { rerender } = render(frame(0));
    const clock = screen.getByRole("group", { name: "Game clock" });
    // A 160 ms hand transition spans ten 60 Hz ticks at Fast: the reading holds, then moves on.
    for (let tick = 1; tick < 10; tick++) {
      rerender(frame(tick));
      expect(clock).toHaveAttribute("data-game-minute", "0");
    }
    rerender(frame(10));
    expect(clock).toHaveAttribute("data-game-minute", "150");
    rerender(frame(11));
    expect(clock).toHaveAttribute("data-game-minute", "150");
    rerender(frame(20));
    expect(clock).toHaveAttribute("data-game-minute", "300");
  });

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
      `${game.date.month} ${game.date.year}, 12:00 AM`,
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

  it("keeps the solo balance free of a player badge when a company logo is selected", () => {
    const game = createGame({ scenarioId: 101 });
    renderAppBar({
      game: { ...game, inGame: true, utilityLogo: "sunburst" },
    });
    const balance = screen.getByText(
      formatMoneyStable(
        getTimeFromTimeline(game.date.minute, game.timeline)!.cash,
      ),
    );
    expect(balance).toBeVisible();
    // eslint-disable-next-line testing-library/no-node-access -- The decorative badge would sit beside this cash value.
    expect(balance.previousElementSibling).toBeNull();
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
          utilityLogos: { "local-p1": "sunburst", "local-p2": "grid-pylon" },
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
        const balance = screen.getByText(
          formatMoneyStable(
            getTimeFromTimeline(game.date.minute, game.timeline)!.cash,
          ),
        );
        expect(balance).toBeVisible();
        // eslint-disable-next-line testing-library/no-node-access -- The decorative logo must sit beside this cash value.
        const logo = balance.previousElementSibling;
        expect(logo).toHaveAttribute(
          "data-utility-logo",
          seat === "local-p1" ? "sunburst" : "grid-pylon",
        );
        expect((logo as HTMLElement).style.filter).toContain("url(");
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

  it("shares the rendered grid's forecast key with Insights", () => {
    const game = gameReducer(
      createGame({ scenarioId: 106 }),
      delta({ dollarsPerkWh: 0.12 }),
    );
    const compute = jest.spyOn(Projection, "projectionSignature");
    try {
      signature(game);
      upcomingMonthProfit(game);
      expect(compute).toHaveBeenCalledTimes(1);
    } finally {
      compute.mockRestore();
    }
  });

  it("shows next month's profit and updates it when pricing or programs change", () => {
    mockDesktop = true;
    try {
      const game = createGame({ scenarioId: 106, seed: 4 });
      const low = upcomingMonthProfit(game);
      const raised = gameReducer(
        game,
        delta({ dollarsPerkWh: game.dollarsPerkWh + 0.05 }),
      );
      const high = upcomingMonthProfit(raised);
      expect(high).toBeGreaterThan(low);
      expect(monthProfit(raised.timeline, raised.date.monthsElapsed)).toBe(
        monthProfit(game.timeline, game.date.monthsElapsed),
      );
      const scheduled = gameReducer(
        game,
        schedulePolicy({ id: "efficiency", tier: "On", month: 1 }),
      );
      expect(upcomingMonthProfit(scheduled)).toBeLessThan(low);
      renderAppBar({ game: { ...raised, inGame: true } });
      const profit = screen.getByLabelText(
        `Next month profit forecast ${formatForecastMoney(high)}`,
      );
      expect(profit).toHaveTextContent(
        `${high > 0 ? "+" : ""}${formatForecastMoney(high)}/mo`,
      );
      const palette = createAppTheme().palette;
      expect(profit).toHaveStyle({
        color: high < 0 ? palette.error.main : palette.success.main,
      });
    } finally {
      mockDesktop = false;
    }
  });

  it("opens inline feedback with the active scenario from the game menu", () => {
    const onFeedback = jest.fn();
    renderAppBar({ onFeedback });
    fireEvent.click(screen.getByRole("button", { name: "menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Share feedback" }));
    expect(onFeedback).toHaveBeenCalledWith(101);
  });

  const removedChapterActions = [
    "Review this chapter",
    "Skip chapter",
    "Restart chapter",
  ];

  it("offers no way to cut a tutorial chapter short from the game menu", () => {
    const game = createGame({ scenarioId: 0 });
    renderAppBar({
      game: { ...game, inGame: true, tutorialCampaign: true, tutorialStep: 3 },
    });
    fireEvent.click(screen.getByRole("button", { name: "menu" }));
    const menu = screen.getByRole("dialog", { name: "Game menu" });
    for (const removed of [...removedChapterActions, "Next chapter"])
      expect(within(menu).queryByRole("button", { name: removed })).toBeNull();
    expect(
      within(menu).getByRole("button", { name: "Main menu" }),
    ).toBeVisible();
  });

  it("offers the next chapter from the game menu once the chapter is done", () => {
    const game = createGame({ scenarioId: 0 });
    renderAppBar({
      game: {
        ...game,
        inGame: true,
        tutorialCampaign: true,
        tutorialStep: getScenario(0)!.tutorialSteps!.length,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "menu" }));
    const menu = screen.getByRole("dialog", { name: "Game menu" });
    for (const removed of removedChapterActions)
      expect(within(menu).queryByRole("button", { name: removed })).toBeNull();
    expect(
      within(menu).getByRole("button", { name: "Next chapter" }),
    ).toBeVisible();
  });

  it("keeps the menu action named consistently while announcing offline saving", () => {
    const online = jest
      .spyOn(window.navigator, "onLine", "get")
      .mockReturnValue(false);
    try {
      renderAppBar();
      const menu = screen.getByRole("button", { name: "menu" });
      expect(menu).toContainHTML('data-glyph="list"');
      expect(menu).toHaveAccessibleDescription(
        "Offline: saving to this device only",
      );
      fireEvent.click(menu);
      expect(
        within(screen.getByRole("dialog", { name: "Game menu" })).getByText(
          "Offline: saving to this device only",
        ),
      ).toBeVisible();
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
        within(screen.getByRole("dialog", { name: "Game menu" })).queryByRole(
          "button",
          { name: /Rename/ },
        ),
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
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Fast (12×)");
    expect(screen.queryByRole("button", { name: "ultra speed" })).toBeNull();
    unmount();

    mockDesktop = true;
    renderAppBar();
    const ultra = screen.getByRole("button", { name: "ultra speed" });
    expect(ultra).not.toHaveAttribute("title");
    fireEvent.pointerOver(ultra);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Ultra (24×)");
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
            return /min-width:(1120|900)px/.test(query) && wide;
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
    expect(screen.getByText("Supply")).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Current grid status: NOW .* reserve/),
    ).toBeVisible();
  });

  it("keeps a stable current reserve separate from a future shortfall on phones", () => {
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
    const onEvidence = jest.fn();
    renderAppBar({ game: { ...game, inGame: true }, onEvidence });
    const status = screen.getByRole("button", {
      name: /Current grid status: NOW 10MW reserve. FUTURE Short at/,
    });
    expect(status).toHaveTextContent(/Supply.*Demand.*10MW reserve/);
    expect(status).not.toHaveTextContent(/NOW|FUTURE/);
    expect(status).toHaveTextContent(/Short at/);
    fireEvent.click(status);
    expect(screen.queryByRole("dialog", { name: "Grid status" })).toBeNull();
    expect(onEvidence).toHaveBeenCalledWith({
      card: "INSIGHTS",
      layer: "SPARE_CAPACITY",
      forecastMonth: game.date.monthsElapsed,
    });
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

  it("shows active events in the mission row and jumps to the event", () => {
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
    expect(onEvidence).toHaveBeenCalledWith({
      card: "EVENTS",
      eventKey: "fire",
    });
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
    fireEvent.click(screen.getByRole("button", { name: "Save & Quit" }));
    // Let the menu finish closing before the delayed return of focus.
    act(() => jest.advanceTimersByTime(250));
    act(() => jest.advanceTimersByTime(200));

    expect(onQuit).toHaveBeenCalled();
    expect(target).toHaveFocus();
  });

  it("Save & Quit preserves a later menu selection", () => {
    jest.useFakeTimers();
    renderAppBar();
    fireEvent.click(screen.getByRole("button", { name: "menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Save & Quit" }));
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
    const menu = screen.getByRole("dialog", { name: "Game menu" });
    expect(
      within(menu).queryByRole("button", { name: "Reconnect to campaign" }),
    ).toBeNull();
    expect(screen.queryByText(/Device save/)).toBeNull();
    expect(screen.queryByText(/Confirmed online save/)).toBeNull();
    expect(screen.queryByText(/required players return/)).toBeNull();
    expect(within(menu).getByRole("button", { name: "Leave" })).toBeVisible();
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
      const menu = screen.getByRole("dialog", { name: "Game menu" });
      expect(
        within(menu).queryAllByRole("button", { name: "Saved games" }),
      ).toHaveLength(multiplayer ? 0 : 1);
      fireEvent.click(
        within(menu).getByRole("button", {
          name: multiplayer ? "Leave" : "Save & Quit",
        }),
      );
      expect(onQuit).toHaveBeenCalledTimes(1);
    },
  );

  it("opens a center menu for this mode's actions, and Escape opens and closes it", async () => {
    // Let waitFor advance the dialog's exit fade independently of runner load.
    jest.useFakeTimers();
    const game = createGame({ scenarioId: 101 });
    const rects = jest
      .spyOn(HTMLElement.prototype, "getClientRects")
      .mockReturnValue([{}] as unknown as DOMRectList);
    try {
      render(
        <main className="base_main">
          <ThemeProvider theme={createAppTheme()}>
            <GameAppBar
              game={{ ...game, inGame: true }}
              onManual={() => undefined}
              onNextTutorial={() => undefined}
              onQuit={() => undefined}
              onSettings={() => undefined}
              onSpeedChange={() => undefined}
            />
          </ThemeProvider>
        </main>,
      );
      expect(screen.queryByRole("menu")).toBeNull();
      const trigger = screen.getByRole("button", { name: "menu" });
      const opened = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        document.body.dispatchEvent(opened);
        expect(openPauseMenuFromEscape(opened)).toBe(true);
        rects.mockRestore();
      });
      const menu = screen.getByRole("dialog", { name: "Game menu" });
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(menu).toHaveClass("pauseMenuPaper");
      expect(
        within(menu)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual([
        "Return to game",
        "Manual",
        "Settings",
        "Saved games",
        "Save & Quit",
      ]);
      const resume = within(menu).getByRole("button", {
        name: "Return to game",
      });
      resume.focus();
      fireEvent.keyDown(resume, { key: "ArrowUp" });
      expect(
        within(menu).getByRole("button", { name: "Save & Quit" }),
      ).toHaveFocus();
      const again = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(again);
      expect(openPauseMenuFromEscape(again)).toBe(false);
      fireEvent.keyDown(menu, { key: "Escape" });
      expect(trigger).not.toHaveAttribute("aria-expanded", "true");
      await waitFor(() => expect(menu.isConnected).toBe(false));
      expect(screen.queryByRole("dialog", { name: "Game menu" })).toBeNull();
    } finally {
      jest.restoreAllMocks();
    }
  });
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
