import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { randomUUID } from "node:crypto";
import type { ReactNode } from "react";
import { Provider } from "react-redux";
import type { AudioNode } from "../audio/AudioNode";
import { MUSIC_INTRO_FILE, ThemeManager } from "../audio/ThemeManager";
import { MUSIC_DEFINITIONS } from "../Constants";
import { state as audio } from "../data/Audio";
import { getDesktop } from "../Desktop";
import type { DesktopInputFrame } from "../Desktop";
import { getAudioContext } from "../AudioContext";
import AudioContainer from "../components/base/AudioContainer";
import { coopControls } from "../multiplayer/Registry";
import { createMultiplayerWorker } from "../multiplayer/WorkerClient";
import {
  newMatchSpec,
  type WorkerRequest,
  type WorkerResponse,
} from "../multiplayer/WorkerProtocol";
import { createWorld, roomView } from "../multiplayer/World";
import { store } from "../Store";
import { standardCoopSetup } from "../multiplayer/StandardSetup";
import { sizeCustomGameFleet } from "../helpers/CustomGameFleet";
import { loadSimData, simCities } from "../testing/SimData";
import { couchPlatformActive, couchPlatformMatch } from "./Platform";
import CouchRoot from "./Root";
import { ROSTER_ADVANCE_MS } from "./JoinRoster";
import { setSetupRosterSlot } from "./SetupRosterSlot";
import { delta as uiDelta } from "../reducers/UI";

jest.mock("../AudioContext", () => ({
  ...jest.requireActual("../AudioContext"),
  getAudioContext: jest.fn(),
}));
jest.mock("../data/Cities", () => ({
  ...jest.requireActual("../data/Cities"),
  getCities: () => jest.requireActual("../testing/SimData").simCities(),
  initCities: () =>
    Promise.resolve(jest.requireActual("../testing/SimData").simCities()),
}));
jest.mock("../Desktop", () => ({
  ...jest.requireActual("../Desktop"),
  getDesktop: jest.fn(),
  isDesktopApp: () => true,
}));
jest.mock("../multiplayer/WorkerClient", () => ({
  createMultiplayerWorker: jest.fn(),
}));
jest.mock("../desktop/InputHints", () => ({ ControlsLegend: () => null }));
jest.mock("../components/views/SettingsContainer", () => () => null);
jest.mock("../components/views/ManualContainer", () => () => null);

type Device = DesktopInputFrame & { id: string };
let emit: (event: unknown) => void;
let bindings: Record<string, string>;
let nativeDevices: Device[];
let setupReply: Promise<unknown>;
const request = jest.fn();

const device = (id: string, connected = true): Device => ({
  id,
  connected,
  actions: [],
  glyphs: {},
});

beforeEach(() => {
  jest.useFakeTimers();
  store.dispatch(uiDelta({ coop: undefined }));
  bindings = {};
  nativeDevices = [device("101"), device("202")];
  setupReply = Promise.resolve({ available: true, devices: [] });
  request.mockReset();
  request.mockImplementation(async (input: Record<string, unknown>) => {
    switch (input.kind) {
      case "setup":
        return setupReply;
      case "list-saves":
        return { slots: [] };
      case "bind":
        bindings[String(input.seatId)] = String(input.controllerId);
        return;
      case "status":
        return { bindings: { ...bindings }, devices: nativeDevices };
      default:
        return;
    }
  });
  (getDesktop as jest.Mock).mockReturnValue({
    couchRequest: request,
    getState: async () => ({}),
    onGameFocusChanged: () => () => {},
    onCouchEvent: (listener: typeof emit) => {
      emit = listener;
      return () => {};
    },
  });
});

afterEach(() => jest.useRealTimers());

const scoreRequest = jest.fn();
jest.mock("../multiplayer/SnapshotCodec", () => ({
  encodeSnapshot: async () => ({ content: "encoded", digest: "digest" }),
}));
async function mount(audio?: ReactNode) {
  const view = render(
    <Provider store={store}>
      <div ref={setSetupRosterSlot} />
      <CouchRoot scoreApi={{ request: scoreRequest }} onClose={() => {}} />
      {audio}
    </Provider>,
  );
  await act(async () => {
    await setupReply;
  });
  return view;
}

it("opens the co-op page with an inline roster and keeps setup hidden before joining", async () => {
  await mount();
  expect(store.getState().card.name).toBe("CUSTOM_GAME");
  expect(store.getState().ui.coop?.localSetupReady).toBe(false);
  const players = screen.getByRole("group", { name: "Co-op players" });
  expect(
    within(players).getAllByText("to join", { exact: false }),
  ).toHaveLength(2);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("restores the setup pointer after the last controller disconnects", async () => {
  await mount();
  act(() =>
    emit({
      kind: "devices",
      devices: [{ ...device("101"), actions: ["down"] }],
    }),
  );
  expect(document.documentElement.dataset.cursorHidden).toBe("true");
  act(() => emit({ kind: "devices", devices: [] }));
  expect(document.documentElement.dataset.cursorHidden).toBeUndefined();
});

it("hides the pointer when a controller opens saves from the roster", async () => {
  const standard = request.getMockImplementation()!;
  request.mockImplementation(async (input) =>
    input.kind === "list-saves"
      ? { slots: [{ id: "save", name: "Test grid", updatedAt: 0 }] }
      : standard(input),
  );
  const view = await mount();
  act(() =>
    emit({
      kind: "devices",
      devices: [{ ...device("101"), actions: ["menu"] }],
    }),
  );
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(document.documentElement.dataset.cursorHidden).toBe("true");
  view.unmount();
  expect(document.documentElement.dataset.cursorHidden).toBeUndefined();
});

it("accepts binding acknowledgments against the newest device frame before React commits", async () => {
  await mount();
  await act(async () => {
    emit({
      kind: "devices",
      devices: nativeDevices.map((item) => ({
        ...item,
        actions: ["confirm"],
        confirmHeld: true,
      })),
    });
    jest.advanceTimersByTime(1000);
    // Immediate native replies settle in this batch, before the device-state render.
    for (let index = 0; index < 4; index++) await Promise.resolve();
  });
  expect(screen.getAllByText("Choose a logo", { exact: true })).toHaveLength(2);
  const colors = (player: string) =>
    within(screen.getByRole("group", { name: player + " color" }));
  fireEvent.click(colors("P1").getByRole("button", { name: "Sunset" }));
  expect(colors("P2").getByRole("button", { name: "Sunset" })).toBeDisabled();
  act(() =>
    emit({
      kind: "devices",
      devices: [{ ...device("101"), actions: ["nextPane"] }, device("202")],
    }),
  );
  expect(colors("P1").getByRole("button", { name: "Copper" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    screen.queryByRole("button", { name: "Choose a game" }),
  ).not.toBeInTheDocument();
});

it("rejects a binding when a newer disconnect arrives before its acknowledgment", async () => {
  let acknowledge!: () => void;
  const nativeRequest = request.getMockImplementation()!;
  request.mockImplementation((input: Record<string, unknown>) =>
    input.kind === "bind"
      ? new Promise<void>((resolve) => {
          bindings[String(input.seatId)] = String(input.controllerId);
          acknowledge = resolve;
        })
      : nativeRequest(input),
  );
  await mount();
  await act(async () => {
    emit({
      kind: "devices",
      devices: [{ ...device("101"), actions: ["confirm"], confirmHeld: true }],
    });
    jest.advanceTimersByTime(1000);
  });
  await act(async () => {
    // Status still reports the connected device; the newer input frame must win.
    emit({ kind: "devices", devices: [device("101", false)] });
    acknowledge();
    for (let index = 0; index < 4; index++) await Promise.resolve();
  });
  expect(
    screen.queryByText("Choose a logo", { exact: true }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "controller assignment could not be confirmed",
  );
  expect(
    screen.queryByRole("button", { name: "Choose a game" }),
  ).not.toBeInTheDocument();
});

// The worker boundary publishes a snapshot; none of these shell tests advance
// the simulation. Build its real two-player world once, not on every TV retry.
let baseline: ReturnType<typeof createWorld>;
beforeAll(() => {
  loadSimData("SF");
  const preset = standardCoopSetup(
    simCities().find((city) => city.id === "SF"),
  );
  const seed = 61;
  baseline = createWorld(
    newMatchSpec(
      {
        scenarioId: preset.id,
        difficulty: "Employee",
        buildStartingGrid: true,
        customScenario: {
          ...preset,
          seed,
          coopSetupMode: "standard",
          facilities: sizeCustomGameFleet(preset, seed),
        },
      },
      2,
      simCities(),
    ),
    [
      { id: "local-p1", name: "Sunburst", utilityLogo: "sunburst" },
      { id: "local-p2", name: "Bolt", utilityLogo: "clipped-bolt" },
    ],
    "couch-fixture",
    "fixture-epoch",
  );
});

/** Publish through the real coordinator, with the worker transport under test control. */
function mockCouchWorker() {
  const worker = {
    onmessage: null as ((event: MessageEvent<WorkerResponse>) => void) | null,
    terminate: jest.fn(),
    postMessage(message: WorkerRequest) {
      if (
        message.kind === "checkpoint" &&
        message.requestId?.startsWith("local-score-")
      ) {
        worker.onmessage!(
          new MessageEvent("message", {
            data: {
              kind: "checkpoint",
              world: baseline,
              requestId: message.requestId,
            },
          }),
        );
        return;
      }
      if (message.kind !== "create") return;
      const { seats, matchId, epoch } = message;
      expect(message.spec).toEqual(baseline.spec);
      expect(seats).toEqual(baseline.seats);
      const view = roomView(
        { ...baseline, seats, matchId, epoch },
        seats[0].id,
      );
      const receive = worker.onmessage!;
      const publish = (data: WorkerResponse) =>
        receive(new MessageEvent("message", { data }));
      // Keep the old transport callback to simulate a delivery already in flight during cleanup.
      replayView = () =>
        publish({ kind: "views", views: { [seats[0].id]: view } });
      replayView();
      publish({
        kind: "summary",
        summary: {
          matchId,
          epoch,
          date: view.game!.date,
          revision: view.revision,
          players: seats.map((seat) => ({
            ...seat,
            retired: false,
          })),
          complete: false,
          outcomes: {},
        },
      });
    },
  };
  let replayView: () => void;
  return { worker, replay: () => replayView() };
}

async function confirmLocalGame() {
  await act(async () => {
    emit({
      kind: "devices",
      devices: nativeDevices.map((item) => ({
        ...item,
        actions: ["confirm"],
        confirmHeld: true,
      })),
    });
    jest.advanceTimersByTime(1000);
  });
  const groups = screen.getAllByRole("group", { name: /^P[12] logo$/ });
  for (const [index, name] of ["Sunburst", "Bolt"].entries()) {
    const button = within(groups[index]).getByRole("button", { name });
    if (button.getAttribute("aria-pressed") === "false")
      fireEvent.click(button);
  }
  act(() => jest.advanceTimersByTime(ROSTER_ADVANCE_MS));
  act(() => coopControls()!.start(baseline.spec));
}

it("cancels a partial join and keeps the logo cursors separate", async () => {
  await mount();
  const first = {
    ...nativeDevices[0],
    actions: ["confirm"],
    confirmHeld: true,
  };
  const second = {
    ...nativeDevices[1],
    actions: ["confirm"],
    confirmHeld: true,
  };
  act(() => emit({ kind: "devices", devices: [first, nativeDevices[1]] }));
  expect(
    screen.getByRole("progressbar", { name: "Joining" }),
  ).toBeInTheDocument();
  act(() => jest.advanceTimersByTime(900));
  act(() => emit({ kind: "devices", devices: nativeDevices }));
  act(() => jest.advanceTimersByTime(1000));
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(bindings).toEqual({});
  await act(async () => {
    emit({ kind: "devices", devices: [first, second] });
    jest.advanceTimersByTime(1000);
  });
  const [p1, p2] = screen.getAllByRole("group", { name: /^P[12] logo$/ });
  act(() =>
    emit({
      kind: "devices",
      devices: [nativeDevices[0], { ...nativeDevices[1], actions: ["down"] }],
    }),
  );
  expect(within(p1).getByRole("button", { name: "Sunburst" })).toHaveAttribute(
    "data-couch-cursor",
    "true",
  );
  expect(within(p2).getByRole("button", { name: "Plume" })).toHaveAttribute(
    "data-couch-cursor",
    "true",
  );
  act(() => emit({ kind: "devices", devices: [first, second] }));
  expect(within(p1).getByRole("button", { name: "Sunburst" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(within(p2).getByRole("button", { name: "Plume" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    screen.getByRole("progressbar", { name: "Opening co-op setup" }),
  ).toBeInTheDocument();
  act(() => jest.advanceTimersByTime(959));
  expect(
    screen.getByRole("progressbar", { name: "Opening co-op setup" }),
  ).toBeInTheDocument();
  act(() => jest.advanceTimersByTime(1));
  expect(store.getState().card.name).toBe("CUSTOM_GAME");
});

describe("a running two-seat session", () => {
  let worker: ReturnType<typeof mockCouchWorker>["worker"];
  let originalCrypto: PropertyDescriptor | undefined;
  beforeEach(async () => {
    jest.useFakeTimers();
    originalCrypto = Object.getOwnPropertyDescriptor(window, "crypto");
    Object.defineProperty(window, "crypto", {
      configurable: true,
      value: { randomUUID },
    });
    worker = mockCouchWorker().worker;
    jest
      .mocked(createMultiplayerWorker)
      .mockReturnValueOnce(worker as unknown as Worker)
      .mockReturnValueOnce(mockCouchWorker().worker as unknown as Worker);
    await mount();
    await confirmLocalGame();
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "layout" }),
      ),
    );
  });
  afterEach(() => {
    if (originalCrypto) Object.defineProperty(window, "crypto", originalCrypto);
    else Reflect.deleteProperty(window, "crypto");
  });

  it("retries a failed couch submission on the shared board without blocking exit", async () => {
    scoreRequest
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ rank: 3 });
    const results = baseline.seats.map((seat) => ({
      ...seat,
      outcome: "completed" as const,
      title: "Mission complete!",
      month: 60,
      score: 500,
      cash: 200e6,
      reliability: 1,
      kgco2e: 500,
    }));
    const publish = () =>
      act(() =>
        worker.onmessage!(
          new MessageEvent("message", {
            data: {
              kind: "summary",
              summary: {
                matchId: baseline.matchId,
                epoch: baseline.epoch,
                date: baseline.grids[0].date,
                revision: baseline.revision + 1,
                players: baseline.seats.map((seat) => ({
                  ...seat,
                  retired: true,
                })),
                complete: true,
                outcomes: Object.fromEntries(
                  results.map((result) => [result.id, result]),
                ),
                results,
              },
            } satisfies WorkerResponse,
          }),
        ),
      );
    publish();
    const dialog = within(
      await screen.findByRole("dialog", { name: "Match complete" }),
    );
    const retry = await dialog.findByRole("button", {
      name: "Retry score submission",
    });
    expect(
      dialog.getByRole("button", { name: "Save & return to setup" }),
    ).toBeEnabled();
    expect(scoreRequest).toHaveBeenCalledWith(
      "scores/couch",
      { content: "encoded", digest: "digest" },
      { userAction: false },
    );
    fireEvent.click(retry);
    expect(
      await dialog.findByText(/Your team placed #3 in San Francisco/),
    ).toBeVisible();
    expect(dialog.queryByText(/Couldn’t submit/)).toBeNull();
  });

  it("keeps the worker cause in session recovery after a seat is lost", async () => {
    const cause = "Worker publication failed";
    act(() =>
      emit({ kind: "seat-attached", seatId: "local-p1", generation: 2 }),
    );
    act(() =>
      worker.onmessage!(
        new MessageEvent("message", {
          data: { kind: "error", message: cause, stopped: {} },
        }),
      ),
    );
    const dialog = screen.getByRole("dialog", { name: "TV session paused" });
    const recovery = within(dialog);
    expect(recovery.getByRole("alert")).toHaveTextContent(cause);
    act(() =>
      emit({
        kind: "seat-lost",
        seatId: "local-p1",
        generation: 1,
        reason: "Seat disconnected",
      }),
    );
    expect(
      recovery.queryByRole("button", { name: "Restore Sunburst" }),
    ).not.toBeInTheDocument();
    act(() =>
      emit({
        kind: "seat-lost",
        seatId: "local-p1",
        generation: 2,
        reason: "Seat disconnected",
      }),
    );
    expect(recovery.getByRole("alert")).toHaveTextContent(cause);
    const restore = recovery.getByRole("button", { name: "Restore Sunburst" });
    expect(recovery.getByText(/^After recovery,/)).toAppearBefore(restore);
    fireEvent.click(
      recovery.getByRole("button", { name: "Return to local saved games" }),
    );
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const library = await screen.findByRole("dialog", {
      name: "Local saved games",
    });
    fireEvent.click(within(library).getByRole("button", { name: "Back" }));
    await confirmLocalGame();
    await waitFor(() =>
      expect(
        request.mock.calls.filter(([input]) => input.kind === "open"),
      ).toHaveLength(2),
    );
    expect(screen.queryByText(cause, { exact: false })).not.toBeInTheDocument();
  });
});

it.each(["open", "layout"])(
  "restarts the opening music after native %s fails without reviving the old session",
  async (operation) => {
    jest.useFakeTimers();
    const first = mockCouchWorker();
    const retry = mockCouchWorker();
    jest
      .mocked(createMultiplayerWorker)
      .mockReturnValueOnce(first.worker as unknown as Worker)
      .mockReturnValueOnce(retry.worker as unknown as Worker);

    const context = { currentTime: 0, state: "running" } as AudioContext;
    jest.mocked(getAudioContext).mockReturnValue(context);
    const visibility = jest
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("visible");
    const originalCrypto = Object.getOwnPropertyDescriptor(window, "crypto");
    Object.defineProperty(window, "crypto", {
      configurable: true,
      value: { randomUUID },
    });
    const node = (duration: number) => ({
      duration,
      play: jest.fn(),
      fadeOut: jest.fn(),
      fadeTo: jest.fn(),
      stopAll: jest.fn(),
    });
    const intro = node(29.3);
    const nodes = Object.fromEntries([
      ...Object.values(MUSIC_DEFINITIONS).flatMap(({ directory, tracks }) =>
        tracks.map((track) => [directory + track, node(400)]),
      ),
      [MUSIC_INTRO_FILE, intro],
    ]);
    const previousAudio = { ...audio };
    Object.assign(audio, {
      loaded: "LOADED",
      paused: false,
      themeManager: new ThemeManager(
        context,
        nodes as unknown as Record<string, AudioNode>,
      ),
    });

    let failStartup!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      failStartup = reject;
    });
    let startupCalled = false;
    const nativeRequest = request.getMockImplementation()!;
    request.mockImplementation((input: Record<string, unknown>) => {
      if (input.kind === "close") bindings = {};
      if (input.kind !== operation || startupCalled)
        return nativeRequest(input);
      startupCalled = true;
      return pending;
    });

    const view = await mount(<AudioContainer />);
    try {
      await confirmLocalGame();
      await waitFor(() => expect(startupCalled).toBe(true));
      const failedToken = couchPlatformMatch()!.token;
      expect(audio.musicRunId).toBe(`couch:${failedToken}`);
      expect(intro.play).toHaveBeenCalledTimes(1);
      expect(intro.play.mock.calls[0][1]).toBe(0);

      await act(async () => failStartup(new Error("Native TV startup failed")));
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Native TV startup failed",
      );
      expect(first.worker.terminate).toHaveBeenCalledTimes(1);
      act(() => first.replay());
      const failedProjection = couchPlatformMatch();
      const failedMusic = audio.musicRunId;

      await confirmLocalGame();
      await waitFor(() =>
        expect(
          request.mock.calls.filter(([input]) => input.kind === operation),
        ).toHaveLength(2),
      );
      const retryProjection = couchPlatformMatch()!;
      const retryToken = retryProjection.token;
      expect(retryToken).not.toBe(failedToken);
      expect(failedProjection).toBeUndefined();
      expect(failedMusic).toBeUndefined();
      expect(audio.musicRunId).toBe(`couch:${retryToken}`);
      expect(intro.fadeOut).toHaveBeenCalledTimes(1);
      expect(intro.play).toHaveBeenCalledTimes(2);
      expect(intro.play.mock.calls[1][1]).toBe(0);

      act(() => first.replay());
      expect(couchPlatformMatch()).toBe(retryProjection);
      expect(audio.musicRunId).toBe(`couch:${retryToken}`);
      expect(intro.play).toHaveBeenCalledTimes(2);
    } finally {
      view.unmount();
      Object.assign(audio, previousAudio);
      visibility.mockRestore();
      if (originalCrypto)
        Object.defineProperty(window, "crypto", originalCrypto);
      else Reflect.deleteProperty(window, "crypto");
      jest.mocked(getAudioContext).mockReset();
    }
    expect(retry.worker.terminate).toHaveBeenCalledTimes(1);
    expect(couchPlatformActive()).toBe(false);
  },
);

it("requires a fresh one-second hold after visiting local saved games", async () => {
  await mount();
  act(() =>
    emit({
      kind: "devices",
      devices: [{ ...device("101"), actions: ["confirm"], confirmHeld: true }],
    }),
  );
  act(() => coopControls()!.openSaves!());
  const library = screen.getByRole("dialog", { name: "Local saved games" });
  act(() => emit({ kind: "devices", devices: [device("101")] }));
  fireEvent.click(within(library).getByRole("button", { name: "Back" }));
  act(() => jest.advanceTimersByTime(1200));
  expect(request).not.toHaveBeenCalledWith(
    expect.objectContaining({ kind: "bind" }),
  );
});
it("locks the save picker while a resume request is outstanding", async () => {
  let rejectRead!: (error: Error) => void;
  const standard = request.getMockImplementation()!;
  request.mockImplementation((input) =>
    input.kind === "list-saves"
      ? Promise.resolve({
          slots: [{ id: "save", name: "Test grid", updatedAt: 0 }],
        })
      : input.kind === "read-save"
        ? new Promise((_, reject) => {
            rejectRead = reject;
          })
        : standard(input),
  );
  await mount();
  act(() => coopControls()!.openSaves!());
  const dialog = within(
    screen.getByRole("dialog", { name: "Local saved games" }),
  );
  const resume = dialog.getByRole("button", { name: /Resume Test grid/ });
  fireEvent.click(resume);
  expect(resume).toBeDisabled();
  expect(dialog.getByRole("button", { name: "Back" })).toBeDisabled();
  expect(
    dialog.getByRole("button", { name: "Delete Test grid" }),
  ).toBeDisabled();
  fireEvent.click(resume);
  expect(
    request.mock.calls.filter(([input]) => input.kind === "read-save"),
  ).toHaveLength(1);
  await act(async () => rejectRead(new Error("Read failed")));
  expect(dialog.getByRole("alert")).toHaveTextContent("Read failed");
  expect(dialog.getByRole("button", { name: "Back" })).toBeEnabled();
});

it("requires a fresh controller assignment after a disconnected save resume resets native ownership", async () => {
  let acknowledgeReset!: () => void;
  const standard = request.getMockImplementation()!;
  request.mockImplementation(async (input) => {
    switch (input.kind) {
      case "list-saves":
        return { slots: [{ id: "save", name: "Test grid", updatedAt: 0 }] };
      case "read-save":
        return baseline;
      case "reset-bindings":
        bindings = {};
        return new Promise<void>((resolve) => {
          acknowledgeReset = resolve;
        });
      default:
        return standard(input);
    }
  });
  const holdConfirm = async () => {
    await act(async () => {
      emit({
        kind: "devices",
        devices: [
          { ...device("101"), actions: ["confirm"], confirmHeld: true },
        ],
      });
      jest.advanceTimersByTime(1000);
    });
  };
  await mount();
  await holdConfirm();
  expect(screen.getByRole("group", { name: "P1 logo" })).toBeInTheDocument();
  act(() => coopControls()!.openSaves!());
  fireEvent.click(screen.getByRole("button", { name: /Resume Test grid/ }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith({ kind: "reset-bindings" }),
  );
  expect(bindings).toEqual({});

  act(() => emit({ kind: "devices", devices: [device("101", false)] }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "A controller disconnected",
  );
  act(() => emit({ kind: "devices", devices: [device("101")] }));
  await act(async () => acknowledgeReset());
  expect(store.getState().ui.coop?.players[0].connected).toBe(false);

  await holdConfirm();
  expect(screen.getByRole("group", { name: "P1 logo" })).toBeInTheDocument();
  expect(bindings).toEqual({ "local-p1": "101" });
});
