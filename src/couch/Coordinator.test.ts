import "../Store";
import cloneDeep from "lodash.clonedeep";
import { loadSimData } from "../testing/SimData";
import { summarizeTimeline } from "../helpers/DateTime";
import { COOP_TEST_SPEC } from "../testing/MultiplayerFixtures";
import { SAVE_TIMEOUT_MS } from "../multiplayer/Timing";
import {
  applyCommand,
  checkpointWorld,
  createWorld,
  roomView,
  setWorldBlockers,
  pauseWorld,
  stepWorld,
} from "../multiplayer/World";
import type { Seat, World } from "../multiplayer/Types";
import type {
  WorkerRequest,
  WorkerResponse,
} from "../multiplayer/WorkerProtocol";
import { CouchCoordinator } from "./Coordinator";
import { CouchClient } from "./Client";
import type { CouchSummary, SeatEvent } from "./Protocol";

jest.mock("../data/Cities", () => ({
  ...jest.requireActual("../data/Cities"),
  getCities: () => jest.requireActual("../testing/SimData").simCities(),
}));

beforeAll(() => ["SF", "Sacramento", "Fresno", "LA"].forEach(loadSimData));
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});
const seats = [
  { id: "local-p1", name: "Ada" },
  { id: "local-p2", name: "Grace" },
];

function fixture(
  persist = jest.fn().mockResolvedValue(undefined),
  onAccountView = jest.fn(),
  onMenu = jest.fn(),
  onSharedView = jest.fn(),
  onSettings = jest.fn(),
  roster = seats,
  afterSeatPaint?: (callback: () => void) => () => void,
) {
  jest.useFakeTimers();
  let world: World;
  const posts: WorkerRequest[] = [];
  const emit = (data: WorkerResponse) =>
    worker.onmessage?.({ data } as MessageEvent<WorkerResponse>);
  const publish = () =>
    emit({
      kind: "views",
      views: Object.fromEntries(
        roster.map((seat) => [seat.id, roomView(world, seat.id)]),
      ),
    });
  const worker = {
    onmessage: null as ((message: MessageEvent<WorkerResponse>) => void) | null,
    onerror: null as (() => void) | null,
    terminate: jest.fn(),
    postMessage(request: WorkerRequest) {
      posts.push(request);
      if (request.kind === "create") {
        world = createWorld(
          request.spec,
          request.seats,
          request.matchId,
          request.epoch,
        );
        publish();
      } else if (request.kind === "command") {
        applyCommand(
          world,
          request.sender,
          request.envelope,
          request.allowReady,
        );
        publish();
      } else if (request.kind === "blockers") {
        if (request.requireReady)
          pauseWorld(world, request.readyReason || "Ready up");
        setWorldBlockers(world, request.reasons);
        publish();
      } else if (request.kind === "checkpoint") {
        if (request.pause) pauseWorld(world, "Saved and paused");
        emit({
          kind: "checkpoint",
          world: cloneDeep(checkpointWorld(world)),
          requestId: request.requestId,
        });
      }
    },
  };
  const onError = jest.fn();
  const refreshLifecycle = jest.fn().mockResolvedValue(undefined);
  const coordinator = new CouchCoordinator(worker as unknown as Worker, {
    persist,
    onError,
    refreshLifecycle,
    onAccountView,
    onMenu,
    onSharedView,
    onSettings,
    afterSeatPaint,
  });
  const messages: Record<string, SeatEvent[]> = {};
  const clients = roster.map((seat) => {
    const client = new CouchClient(seat.id, 1, (message) =>
      coordinator.receive(seat.id, 1, message),
    );
    messages[seat.id] = [];
    coordinator.attachSeat(seat.id, 1, (event) => {
      messages[seat.id].push(event);
      client.receive(event);
    });
    return client;
  });
  coordinator.start(COOP_TEST_SPEC, roster, "match", "epoch");
  const dispose = () => {
    clients.forEach((client) => client.dispose());
    coordinator.dispose();
  };
  return {
    coordinator,
    clients,
    posts,
    worker,
    emit,
    publish,
    messages,
    persist,
    onError,
    refreshLifecycle,
    onAccountView,
    onMenu,
    onSharedView,
    onSettings,
    world: () => world,
    dispose,
  };
}

it("returns worker view credit after shared presentation and drops credit after disposal", () => {
  const f = fixture();
  try {
    f.posts.length = 0;
    f.onSharedView.mockImplementation(() => {
      expect(f.posts).not.toContainEqual({ kind: "views-applied" });
    });
    f.publish();
    expect(f.onSharedView).toHaveBeenCalled();
    expect(f.posts).toEqual([{ kind: "views-applied" }]);
    f.posts.length = 0;
    f.onSharedView.mockImplementation(() => f.coordinator.dispose());
    f.publish();
    expect(f.worker.terminate).toHaveBeenCalled();
    expect(f.posts).toEqual([]);
  } finally {
    f.dispose();
  }
});

it.each([false, true])(
  "shows a stopped worker's final couch views and first cause once (fault notice delivered=%s)",
  (notified) => {
    const f = fixture();
    try {
      const message = "Worker publication failed";
      if (notified) f.emit({ kind: "error", message, stopped: {} });
      pauseWorld(f.world(), "Safety stop");
      f.posts.length = 0;
      f.emit({
        kind: "views",
        stopped: message,
        views: Object.fromEntries(
          seats.map((seat) => [seat.id, roomView(f.world(), seat.id)]),
        ),
      });
      expect(f.coordinator.getSnapshot()).toMatchObject({
        phase: "faulted",
        error: message,
      });
      expect(f.onSharedView.mock.calls.at(-1)![0]).toMatchObject({
        speed: "PAUSED",
        reason: "Safety stop",
      });
      expect(f.posts).toEqual([{ kind: "views-applied" }]);
      f.worker.onerror?.();
      jest.advanceTimersByTime(11000);
      for (const seat of seats) {
        expect(
          f.messages[seat.id].filter((event) => event.kind === "error"),
        ).toEqual([{ kind: "error", generation: 1, message }]);
      }
      expect(f.coordinator.getSnapshot().error).toBe(message);
    } finally {
      f.dispose();
    }
  },
);

it("uses independent sequence one commands for simultaneous seat actions and rejects forged/stale routes", async () => {
  const f = fixture();
  try {
    await Promise.all(
      f.clients.map((client, i) =>
        client.submit({ kind: "rate", value: 0.1 + i * 0.01 }),
      ),
    );
    expect(f.world().sequences).toEqual({ "local-p1": 1, "local-p2": 1 });
    expect(f.world().grids.map((grid) => grid.dollarsPerkWh)).toEqual([
      0.1, 0.11,
    ]);
    const valid = {
      kind: "command",
      matchId: "match",
      epoch: "epoch",
      sequence: 2,
      command: { kind: "rate", value: 0.12 },
    };
    expect(
      f.coordinator.receive("local-p1", 1, { ...valid, sender: "local-p2" }),
    ).toBe(false);
    expect(f.coordinator.receive("local-p1", 0, valid)).toBe(false);
    expect(f.coordinator.receive("unknown", 1, valid)).toBe(false);
    expect(
      f.coordinator.receive("local-p1", 1, { ...valid, epoch: "old" }),
    ).toBe(false);
    expect(f.world().grids.map((grid) => grid.dollarsPerkWh)).toEqual([
      0.1, 0.11,
    ]);
    expect(f.coordinator.receive("local-p1", 1, valid)).toBe(true);
    expect(f.world().grids.map((grid) => grid.dollarsPerkWh)).toEqual([
      0.12, 0.11,
    ]);
  } finally {
    f.dispose();
  }
});

it("applies a retried purchase once and still permits a purchase while the clock is paused", async () => {
  const f = fixture();
  try {
    const before = f.world().grids.map((grid) => grid.facilities.length);
    const command = {
      kind: "action" as const,
      name: "buildFacility",
      payload: { facility: { name: "Wind", peakW: 50e6 }, financed: true },
    };
    await f.clients[0].submit(command);
    const sent = f.posts.find(
      (post): post is Extract<WorkerRequest, { kind: "command" }> =>
        post.kind === "command" && post.envelope.command.kind === "action",
    )!;
    expect(f.world().grids.map((grid) => grid.facilities.length)).toEqual([
      before[0] + 1,
      before[1],
    ]);
    f.coordinator.receive("local-p1", 1, { kind: "command", ...sent.envelope });
    expect(f.world().grids[0].facilities).toHaveLength(before[0] + 1);
    expect(f.world().speed).toBe("PAUSED");
  } finally {
    f.dispose();
  }
});

it("composes shell blockers and needs fresh consent after recovery, without economic catch-up", async () => {
  const f = fixture();
  try {
    await Promise.all(
      f.clients.map((client) =>
        client.submit({ kind: "speed", speed: "FAST" }),
      ),
    );
    expect(f.world().speed).toBe("FAST");
    f.coordinator.setBlocker("overlay", "Steam overlay");
    f.coordinator.setBlocker("background", "Game in background", true);
    expect(f.coordinator.getSnapshot().blockers).toEqual([
      "Steam overlay",
      "Game in background",
    ]);
    expect(f.world().speed).toBe("PAUSED");
    const minute = f.world().grids[0].date.minute;
    stepWorld(f.world());
    expect(f.world().grids[0].date.minute).toBe(minute);
    f.coordinator.setBlocker("overlay", null);
    expect(f.coordinator.getSnapshot().blockers).toEqual([
      "Game in background",
    ]);
    expect(f.world().speed).toBe("PAUSED");
    expect(f.world().selectedSpeeds).toEqual({
      "local-p1": "FAST",
      "local-p2": "FAST",
    });
    f.coordinator.setBlocker("background", null);
    expect(f.world().speed).toBe("PAUSED");
    await f.clients[0].submit({ kind: "speed", speed: "FAST" });
    expect(f.world().speed).toBe("PAUSED");
    await f.clients[1].submit({ kind: "speed", speed: "NORMAL" });
    expect(f.world().speed).toBe("NORMAL");
  } finally {
    f.dispose();
  }
});

it("keeps only an in-flight view and the newest replacement for a slow seat", async () => {
  const f = fixture();
  try {
    const slow: SeatEvent[] = [];
    f.coordinator.attachSeat("local-p2", 2, (event) => slow.push(event));
    const first = slow.find((event) => event.kind === "view")! as Extract<
      SeatEvent,
      { kind: "view" }
    >;
    for (let i = 0; i < 20; i++) {
      f.world().revision++;
      f.publish();
    }
    jest.advanceTimersByTime(15_000);
    expect(slow.map((event) => event.kind)).toEqual(["view"]);
    f.coordinator.receive("local-p2", 2, {
      kind: "ack",
      delivery: first.delivery,
    });
    const views = slow.filter(
      (event): event is Extract<SeatEvent, { kind: "view" }> =>
        event.kind === "view",
    );
    expect(views).toHaveLength(2);
    expect(views[1].view.revision).toBe(f.world().revision);
    expect(
      f.coordinator.receive("local-p2", 1, {
        kind: "global-menu",
        requestId: "menu",
      }),
    ).toBe(false);
  } finally {
    f.dispose();
  }
});

it("excludes retired companies from controller recovery blockers", async () => {
  const f = fixture();
  try {
    f.coordinator.detachSeat("local-p2", 1);
    f.emit({
      kind: "summary",
      summary: {
        players: seats.map((seat, i) => ({ ...seat, retired: i === 1 })),
      } as CouchSummary,
    });
    f.world().outcomes["local-p2"] = {
      outcome: "bankrupt",
      title: "Bankrupt",
      month: 0,
    };
    f.publish();
    await f.clients[0].submit({ kind: "speed", speed: "NORMAL" });
    expect(f.world().speed).toBe("NORMAL");
  } finally {
    f.dispose();
  }
});

it("shares acknowledged month rows across skipped views and restores a missing baseline", () => {
  const f = fixture();
  const id = "local-p2";
  const pending: Extract<SeatEvent, { kind: "view" }>[] = [];
  let client: CouchClient | undefined;
  try {
    const game = f.world().grids[1];
    const january = summarizeTimeline(game.timeline, game.startingYear);
    game.monthlyHistory.unshift(january);
    f.publish();
    client = new CouchClient(id, 2, (message) =>
      f.coordinator.receive(id, 2, message),
    );
    f.coordinator.attachSeat(id, 2, (event) => {
      if (event.kind === "view") pending.push(event);
    });
    const baseline = pending.shift()!;
    expect(baseline.historyFrom).toBeUndefined();
    expect(baseline.view.game?.monthlyHistory).toEqual([january]);
    for (const month of [2, 3]) {
      game.monthlyHistory.unshift({ ...january, month });
      f.world().revision++;
      f.publish();
    }
    expect(pending).toHaveLength(0);

    client.receive(baseline);
    const delta = pending.shift()!;
    expect(delta.historyFrom).toBe(baseline.delivery);
    expect(delta.view.game?.monthlyHistory.map(({ month }) => month)).toEqual([
      3, 2,
    ]);
    client.receive(delta);
    const accepted = client.getSnapshot().view!;
    expect(accepted.game?.monthlyHistory).toEqual(game.monthlyHistory);
    expect(accepted.game?.monthlyHistory[2]).toBe(
      baseline.view.game?.monthlyHistory[0],
    );

    f.publish();
    const unchanged = pending.shift()!;
    expect(unchanged.view.game?.monthlyHistory).toEqual([]);
    client.receive({ ...unchanged, historyFrom: unchanged.delivery });
    expect(client.getSnapshot().view).toBe(accepted);
    const replacement = pending.shift()!;
    expect(replacement.historyFrom).toBeUndefined();
    expect(replacement.view.game?.monthlyHistory).toEqual(game.monthlyHistory);
    expect(
      f.coordinator.receive(id, 2, {
        kind: "ack",
        delivery: replacement.delivery,
        history: "missing",
      }),
    ).toBe(true);
    expect(pending).toHaveLength(0);
    f.publish();
    const nextBaseline = pending.shift()!;
    expect(nextBaseline.historyFrom).toBeUndefined();
    client.receive(nextBaseline);
    expect(client.getSnapshot().view?.game?.monthlyHistory).toEqual(
      game.monthlyHistory,
    );
  } finally {
    client?.dispose();
    f.dispose();
  }
});

it("paces routine four-seat views across paints and delivers a pause immediately", async () => {
  const roster: Seat[] = [
    ...seats,
    { id: "local-p3", name: "Lin" },
    { id: "local-p4", name: "Jo" },
  ];
  const frames = new Set<() => void>();
  const f = fixture(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    roster,
    (callback) => {
      frames.add(callback);
      return () => frames.delete(callback);
    },
  );
  const deliveries = () =>
    roster.map(
      ({ id }) => f.messages[id].filter(({ kind }) => kind === "view").length,
    );
  const paint = () => {
    const frame = [...frames][0];
    frames.delete(frame);
    frame();
  };
  const advance = (rollover = false) => {
    const world = f.world();
    world.revision++;
    world.grids.forEach(({ date }) => {
      date.minute += 15;
      if (rollover) date.monthsElapsed++;
    });
    f.publish();
  };
  try {
    expect(f.world().grids.map(({ location }) => location.id)).toEqual([
      "SF",
      "Sacramento",
      "Fresno",
      "LA",
    ]);
    await Promise.all(
      f.clients.map((client) =>
        client.submit({ kind: "speed", speed: "ULTRA" }),
      ),
    );
    expect(f.world().speed).toBe("ULTRA");
    for (const { id } of roster) f.messages[id].length = 0;

    advance();
    expect(deliveries()).toEqual([0, 0, 0, 0]);
    advance(true);
    expect(frames.size).toBe(1);
    paint();
    expect(deliveries()).toEqual([1, 0, 0, 0]);
    expect(f.clients[0].getSnapshot().view?.revision).toBe(f.world().revision);
    paint();
    expect(deliveries()).toEqual([1, 1, 0, 0]);

    await f.clients[3].submit({ kind: "speed", speed: "PAUSED" });
    expect(deliveries()).toEqual([2, 2, 1, 1]);
    expect(
      f.clients.every(
        (client) => client.getSnapshot().view?.speed === "PAUSED",
      ),
    ).toBe(true);
    f.dispose();
    expect(frames.size).toBe(0);
  } finally {
    f.dispose();
  }
});

it("uses the saved company mark in recovery messages for an older couch roster", () => {
  const world = createWorld(COOP_TEST_SPEC, seats, "couch-brand", "old");
  const oldSave = {
    ...world,
    seats: [
      { id: "local-p1", name: "P1 Utility", utilityLogo: "sunburst" as const },
      {
        id: "local-p2",
        name: "P2 Utility",
        utilityLogo: "clipped-bolt" as const,
      },
    ],
  };
  const worker = {
    onmessage: null,
    onerror: null,
    postMessage: jest.fn(),
    terminate: jest.fn(),
  };
  const coordinator = new CouchCoordinator(worker as unknown as Worker, {
    refreshLifecycle: jest.fn(),
    persist: jest.fn(),
  });
  coordinator.restore(oldSave, "resumed");
  coordinator.attachSeat("local-p1", 1, jest.fn());
  coordinator.detachSeat("local-p1", 1);
  expect(coordinator.getSnapshot().blockers).toContain(
    "Sunburst: Game view unavailable",
  );
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "restore", world: oldSave }),
  );
  coordinator.dispose();
});

it("saves a complete FIFO command barrier and acknowledges only the successful durable write", async () => {
  let finish = () => {};
  const persist = jest.fn().mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const f = fixture(persist);
  try {
    await f.clients[0].submit({ kind: "rate", value: 0.12 });
    let saved = false;
    const save = f.coordinator.save(true).then(() => {
      saved = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(persist).toHaveBeenCalledTimes(1);
    const checkpoint = persist.mock.calls[0][0] as World;
    expect(checkpoint.grids).toHaveLength(2);
    expect(checkpoint.receipts["local-p1"].sequence).toBe(1);
    expect(checkpoint.grids[0].dollarsPerkWh).toBe(0.12);
    expect(saved).toBe(false);
    await expect(
      f.clients[1].submit({ kind: "rate", value: 0.15 }),
    ).rejects.toThrow("not accepting");
    finish();
    await save;
    expect(saved).toBe(true);
    expect(f.coordinator.getSnapshot().lastSavedAt).toBeDefined();
  } finally {
    f.dispose();
  }
});

it("keeps the live match retryable after a failed local save", async () => {
  const persist = jest
    .fn()
    .mockRejectedValueOnce(new Error("Disk full"))
    .mockResolvedValue(undefined);
  const f = fixture(persist);
  try {
    await expect(f.coordinator.save(true)).rejects.toThrow("Disk full");
    expect(f.coordinator.getSnapshot()).toMatchObject({
      phase: "playing",
      closing: false,
      error: "Local save failed: Disk full",
    });
    await f.clients[1].submit({ kind: "rate", value: 0.13 });
    await f.coordinator.save();
    expect(persist).toHaveBeenCalledTimes(2);
    expect(f.coordinator.getSnapshot().lastSavedAt).toBeDefined();
  } finally {
    f.dispose();
  }
});

it.each([
  ["success", "saved"],
  ["failure", "Disk full"],
  ["timeout", "The local save did not finish"],
] as const)(
  "keeps the first worker fault while a pending checkpoint settles by %s",
  async (outcome, expected) => {
    let finish!: () => void;
    let fail!: (error: Error) => void;
    const write = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    const f = fixture(jest.fn().mockReturnValue(write));
    try {
      if (outcome === "timeout") {
        const post = f.worker.postMessage.bind(f.worker);
        jest.spyOn(f.worker, "postMessage").mockImplementation((message) => {
          if (message.kind !== "checkpoint") post(message);
        });
      }
      const result = f.coordinator.save(true).then(
        () => "saved",
        (error: Error) => error.message,
      );
      const cause = "Worker publication failed";
      f.emit({ kind: "error", message: cause, stopped: {} });
      if (outcome === "success") finish();
      if (outcome === "failure") fail(new Error("Disk full"));
      if (outcome === "timeout") jest.advanceTimersByTime(SAVE_TIMEOUT_MS);
      expect(await result).toBe(expected);
      expect(f.coordinator.getSnapshot().lastSavedAt !== undefined).toBe(
        outcome === "success",
      );
      expect(f.coordinator.getSnapshot()).toMatchObject({
        saving: false,
        closing: outcome === "success",
        phase: "faulted",
        error: cause,
      });
      f.coordinator.requireReady("Controller reconnected");
      f.worker.onerror?.();
      jest.advanceTimersByTime(SAVE_TIMEOUT_MS * 2);
      expect(f.coordinator.getSnapshot().error).toBe(cause);
      expect(f.onError.mock.calls).toEqual([[cause]]);
    } finally {
      f.dispose();
    }
  },
);

it("does not reset readiness or flood the worker for unchanged blocker samples", async () => {
  const f = fixture();
  try {
    f.coordinator.setBlocker("controller:local-p2", "Grace disconnected", true);
    const count = f.posts.length;
    for (let i = 0; i < 30; i++)
      f.coordinator.setBlocker(
        "controller:local-p2",
        "Grace disconnected",
        true,
      );
    expect(f.posts).toHaveLength(count);
    f.coordinator.setBlocker("controller:local-p2", null);
    await Promise.all(
      f.clients.map((client) =>
        client.submit({ kind: "speed", speed: "NORMAL" }),
      ),
    );
    expect(f.world().speed).toBe("NORMAL");
    f.coordinator.setBlocker("global-dialog", "P1 reviewing settings");
    expect(f.world().speed).toBe("PAUSED");
    f.coordinator.setBlocker("global-dialog", null);
    expect(f.world().speed).toBe("NORMAL");
  } finally {
    f.dispose();
  }
});

it("does not resolve a save as successful after the session has ended", async () => {
  let finish = () => {};
  const persist = jest.fn().mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const f = fixture(persist);
  const save = f.coordinator.save(true);
  const outcome = save.then(
    () => "saved",
    (error: Error) => error.message,
  );
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  f.dispose();
  finish();
  expect(await outcome).toContain("local session ended");
  expect(f.coordinator.getSnapshot().lastSavedAt).toBeUndefined();
});

it("rejects new operations behind a global input gate without consuming their command sequence", async () => {
  const f = fixture();
  try {
    await f.clients[0].submit({ kind: "rate", value: 0.12 });
    f.coordinator.setInputGate("save-dialog", true);
    await expect(
      f.clients[0].submit({ kind: "rate", value: 0.15 }),
    ).rejects.toThrow("not applied");
    expect(f.world().grids[0].dollarsPerkWh).toBe(0.12);
    expect(f.world().sequences["local-p1"]).toBe(1);
    f.coordinator.setInputGate("save-dialog", false);
    await f.clients[0].submit({ kind: "rate", value: 0.14 });
    expect(f.world().grids[0].dollarsPerkWh).toBe(0.14);
    expect(f.world().sequences["local-p1"]).toBe(2);
  } finally {
    f.dispose();
  }
});

it("an earlier failing autosave cannot reopen a newer Save & Quit barrier", async () => {
  let fail = (_error: Error) => {};
  let finish = () => {};
  const persist = jest
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
  const f = fixture(persist);
  try {
    f.emit({
      kind: "checkpoint",
      world: cloneDeep(checkpointWorld(f.world())),
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const saved = f.coordinator.save(true);
    fail(new Error("Earlier autosave failed"));
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(f.coordinator.getSnapshot().closing).toBe(true);
    expect(f.clients[0].getSnapshot().closing).toBe(true);
    await expect(
      f.clients[0].submit({ kind: "rate", value: 0.13 }),
    ).rejects.toThrow("not accepting");
    finish();
    await saved;
  } finally {
    f.dispose();
  }
});

it("retains an applied command's error receipt when newer ordinary views replace it", () => {
  const f = fixture();
  try {
    const events: SeatEvent[] = [];
    f.coordinator.attachSeat("local-p1", 2, (event) => events.push(event));
    const baseline = events.find((event) => event.kind === "view")! as Extract<
      SeatEvent,
      { kind: "view" }
    >;
    f.coordinator.receive("local-p1", 2, {
      kind: "command",
      matchId: "match",
      epoch: "epoch",
      sequence: 1,
      command: {
        kind: "action",
        name: "buildFacility",
        payload: {
          facility: { name: "Invented plant", peakW: 50e6 },
          financed: true,
        },
      },
    });
    const receipt = f.world().receipts["local-p1"];
    expect(receipt.error).toBeDefined();
    f.world().revision++;
    f.publish();
    f.coordinator.receive("local-p1", 2, {
      kind: "ack",
      delivery: baseline.delivery,
    });
    const views = events.filter(
      (event): event is Extract<SeatEvent, { kind: "view" }> =>
        event.kind === "view",
    );
    expect(views).toHaveLength(2);
    expect(views[1].view.receipt).toEqual(receipt);
    expect(views[1].view.lastSequence).toBe(1);
  } finally {
    f.dispose();
  }
});

it("rejects attachment of companies outside the frozen roster", () => {
  const f = fixture();
  try {
    expect(() => f.coordinator.attachSeat("local-p3", 1, () => {})).toThrow(
      "Invalid local seat route",
    );
    expect(
      f.coordinator.receive("local-p3", 1, {
        kind: "global-menu",
        requestId: "menu",
      }),
    ).toBe(false);
  } finally {
    f.dispose();
  }
});

it("retains the live world and seat routes through an arbitrarily long pause", async () => {
  const f = fixture();
  try {
    const [first, second] = f.clients;
    await first.submit({ kind: "speed", speed: "FAST" });
    await second.submit({ kind: "speed", speed: "NORMAL" });
    expect(f.world().speed).toBe("NORMAL");
    f.coordinator.setBlocker("foreground", "Game in background");
    f.coordinator.setBlocker("power", "System sleeping or resuming");
    const minute = f.world().grids[0].date.minute;
    const world = f.world();

    // Model sleep while every local endpoint is unable to run its event loop.
    jest.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    jest.advanceTimersByTime(500);
    stepWorld(world);
    expect(world.grids[0].date.minute).toBe(minute);
    expect(f.coordinator.getSnapshot().phase).toBe("playing");
    expect(first.getSnapshot().view?.disconnected).toEqual([]);
    expect(second.getSnapshot().view?.disconnected).toEqual([]);
    expect(first.getSnapshot().error).toBeUndefined();
    expect(second.getSnapshot().error).toBeUndefined();

    f.coordinator.setBlocker("foreground", null);
    expect(world.speed).toBe("PAUSED");
    f.coordinator.setBlocker("power", null);
    expect(world.speed).toBe("NORMAL");
    expect(world.readyRequired).toBe(false);
    expect(f.world()).toBe(world);
    await second.submit({ kind: "speed", speed: "FAST" });
    expect(world.speed).toBe("FAST");
  } finally {
    f.dispose();
  }
});

it("refreshes native pause state before allowing the worker to advance after a long stall", async () => {
  const f = fixture();
  try {
    const refresh = Promise.withResolvers<void>();
    f.refreshLifecycle.mockReturnValueOnce(refresh.promise);
    f.posts.length = 0;
    f.emit({ kind: "local-clock-interrupted" });
    expect(f.refreshLifecycle).toHaveBeenCalledTimes(1);
    expect(f.posts).toEqual([]);

    f.coordinator.setBlocker("power", "System sleeping or resuming");
    refresh.resolve();
    await refresh.promise;
    expect(f.posts.map(({ kind }) => kind)).toEqual([
      "blockers",
      "views-applied",
      "local-clock-ready",
    ]);
  } finally {
    f.dispose();
  }
});

it("sends each queued action once while the worker is stalled", async () => {
  const f = fixture();
  const dispatch = f.worker.postMessage;
  const buffered: WorkerRequest[] = [];
  f.worker.postMessage = (request) => {
    if (request.kind === "command") buffered.push(request);
    else dispatch(request);
  };
  try {
    const client = f.clients[0];
    const first = client.submit({ kind: "rate", value: 0.12 });
    const second = client.submit({ kind: "rate", value: 0.13 });
    jest.advanceTimersByTime(15_000);
    expect(buffered).toHaveLength(1);

    dispatch(buffered[0]);
    await first;
    expect(buffered).toHaveLength(2);
    dispatch(buffered[1]);
    await second;
    expect(f.world().grids[0].dollarsPerkWh).toBe(0.13);
    expect(client.getSnapshot().view?.lastSequence).toBe(2);
  } finally {
    f.dispose();
  }
});

it("publishes authoritative P1 account state while its renderer has an unacknowledged view", async () => {
  const f = fixture();
  try {
    const slow: SeatEvent[] = [];
    f.coordinator.attachSeat("local-p1", 2, (event) => slow.push(event));
    const before = f.onAccountView.mock.calls.length;
    for (const rate of [0.11, 0.12, 0.13])
      await f.clients[1].submit({ kind: "rate", value: rate });
    expect(slow.filter((event) => event.kind === "view")).toHaveLength(1);
    expect(f.onAccountView).toHaveBeenCalledTimes(before + 3);
    const latest = f.onAccountView.mock.calls.at(-1)![0];
    expect(latest.revision).toBe(f.world().revision);
    expect(latest.game.multiplayer.seat).toBe("local-p1");
  } finally {
    f.dispose();
  }
});

it("routes each shared speed selector through its owning queue and preserves independent sequence receipts", async () => {
  const f = fixture();
  try {
    await f.clients[0].submit({ kind: "rate", value: 0.11 });
    expect(
      f.coordinator.commandForSeat("local-p1", {
        kind: "speed",
        speed: "FAST",
      }),
    ).toBe(true);
    expect(
      f.coordinator.commandForSeat("local-p2", {
        kind: "speed",
        speed: "NORMAL",
      }),
    ).toBe(true);
    await Promise.resolve();
    expect(f.world().selectedSpeeds).toEqual({
      "local-p1": "FAST",
      "local-p2": "NORMAL",
    });
    expect(f.world().speed).toBe("NORMAL");
    expect(f.world().sequences).toEqual({ "local-p1": 2, "local-p2": 1 });
    expect(f.world().receipts["local-p1"].sequence).toBe(2);
    expect(f.world().receipts["local-p2"].sequence).toBe(1);
    expect(
      f.coordinator.commandForSeat("unknown", { kind: "speed", speed: "FAST" }),
    ).toBe(false);
    f.clients[0].receive({
      kind: "shell-command",
      generation: 1,
      matchId: "match",
      epoch: "old",
      command: { kind: "speed", speed: "ULTRA" },
    });
    f.clients[0].receive({
      kind: "shell-command",
      generation: 0,
      matchId: "match",
      epoch: "epoch",
      command: { kind: "speed", speed: "ULTRA" },
    });
    expect(f.world().selectedSpeeds["local-p1"]).toBe("FAST");
    f.coordinator.setInputGate("global-menu", true);
    expect(
      f.coordinator.commandForSeat("local-p2", {
        kind: "speed",
        speed: "ULTRA",
      }),
    ).toBe(false);
    expect(f.world().selectedSpeeds["local-p2"]).toBe("NORMAL");
  } finally {
    f.dispose();
  }
});

it("authenticates a global menu request by its bound seat and rejects forged or stale owners", () => {
  const f = fixture();
  try {
    expect(
      f.coordinator.receive("local-p2", 1, {
        kind: "global-menu",
        requestId: "menu-2",
      }),
    ).toBe(true);
    expect(f.onMenu).toHaveBeenCalledWith("local-p2", 1, "menu-2");
    expect(
      f.coordinator.receive("local-p2", 0, {
        kind: "global-menu",
        requestId: "stale",
      }),
    ).toBe(false);
    expect(
      f.coordinator.receive("local-p1", 1, {
        kind: "global-menu",
        requestId: "forged",
        sender: "local-p2",
      }),
    ).toBe(false);
    expect(f.onMenu).toHaveBeenCalledTimes(1);
  } finally {
    f.dispose();
  }
});

it("retains the first active company when only another company's view is published", () => {
  const f = fixture();
  try {
    const shared = f.onSharedView.mock.calls.at(-1)![0];
    const calls = f.onSharedView.mock.calls.length;
    f.emit({
      kind: "views",
      views: { "local-p2": roomView(f.world(), "local-p2") },
    });
    expect(f.onSharedView).toHaveBeenCalledTimes(calls);
    expect(f.onSharedView.mock.calls.at(-1)![0]).toBe(shared);
    f.emit({
      kind: "views",
      views: { "local-p1": roomView(f.world(), "local-p1") },
    });
    expect(f.onSharedView).toHaveBeenCalledTimes(calls + 1);
    expect(f.onSharedView.mock.calls.at(-1)![0].game.multiplayer.seat).toBe(
      "local-p1",
    );
  } finally {
    f.dispose();
  }
});

it("keeps shared presentation on an active company after P1 retires without changing account attribution", () => {
  const f = fixture();
  try {
    expect(f.onSharedView.mock.calls.at(-1)![0].game.multiplayer.seat).toBe(
      "local-p1",
    );
    f.world().outcomes["local-p1"] = {
      outcome: "bankrupt",
      title: "Bankrupt",
      month: 0,
    };
    f.publish();
    expect(f.onSharedView.mock.calls.at(-1)![0].game.multiplayer.seat).toBe(
      "local-p2",
    );
    expect(f.onAccountView.mock.calls.at(-1)![0].game.multiplayer.seat).toBe(
      "local-p1",
    );
    const calls = f.onSharedView.mock.calls.length;
    f.emit({
      kind: "views",
      views: { "local-p1": roomView(f.world(), "local-p1") },
    });
    expect(f.onSharedView).toHaveBeenCalledTimes(calls);
    f.world().outcomes["local-p2"] = {
      outcome: "bankrupt",
      title: "Bankrupt",
      month: 0,
    };
    f.publish();
    expect(f.onSharedView.mock.calls.at(-1)![0].game.multiplayer.seat).toBe(
      "local-p1",
    );
  } finally {
    f.dispose();
  }
});

it.each(["global-menu", "global-settings"] as const)(
  "accepts %s only during live play outside the closing checkpoint",
  async (kind) => {
    const f = fixture();
    const callback = kind === "global-menu" ? f.onMenu : f.onSettings;
    const request = { kind, requestId: "global-request" };
    let saving: Promise<void> | undefined;
    try {
      expect(f.coordinator.receive("local-p2", 0, request)).toBe(false);
      expect(
        f.coordinator.receive("local-p2", 1, {
          ...request,
          sender: "local-p1",
        }),
      ).toBe(false);
      expect(f.coordinator.receive("local-p2", 1, request)).toBe(true);
      expect(callback).toHaveBeenCalledTimes(1);
      saving = f.coordinator.save(true);
      expect(f.coordinator.getSnapshot().closing).toBe(true);
      expect(f.coordinator.receive("local-p2", 1, request)).toBe(false);
      expect(callback).toHaveBeenCalledTimes(1);
      await saving;
      f.worker.onerror?.();
      expect(f.coordinator.getSnapshot().phase).toBe("faulted");
      expect(f.coordinator.receive("local-p2", 1, request)).toBe(false);
      expect(callback).toHaveBeenCalledTimes(1);
    } finally {
      await saving?.catch(() => {});
      f.dispose();
    }
  },
);

it("rejects settings before play starts", () => {
  jest.useFakeTimers();
  const onSettings = jest.fn();
  const worker = { postMessage: jest.fn(), terminate: jest.fn() };
  const coordinator = new CouchCoordinator(worker as unknown as Worker, {
    persist: jest.fn(),
    refreshLifecycle: async () => {},
    onSettings,
  });
  try {
    coordinator.attachSeat("local-p1", 1, jest.fn());
    const request = { kind: "global-settings", requestId: "settings" };
    expect(coordinator.receive("local-p1", 1, request)).toBe(false);
    coordinator.start(COOP_TEST_SPEC, seats, "match", "epoch");
    expect(coordinator.getSnapshot().phase).toBe("starting");
    expect(coordinator.receive("local-p1", 1, request)).toBe(false);
    expect(onSettings).not.toHaveBeenCalled();
  } finally {
    coordinator.dispose();
  }
});

it("accepts settings during play and rejects them while closing or faulted", async () => {
  const pending = Promise.withResolvers<void>();
  const onSettings = jest.fn();
  const f = fixture(
    jest.fn(() => pending.promise),
    undefined,
    undefined,
    undefined,
    onSettings,
  );
  try {
    const request = { kind: "global-settings", requestId: "settings" };
    expect(f.coordinator.receive("local-p2", 1, request)).toBe(true);
    expect(onSettings).toHaveBeenCalledWith("local-p2", 1, "settings");
    const saving = f.coordinator.save(true);
    void saving.catch(() => undefined);
    expect(f.coordinator.getSnapshot().closing).toBe(true);
    expect(f.coordinator.receive("local-p2", 1, request)).toBe(false);
    pending.resolve();
    await saving;
    f.worker.onerror?.();
    expect(f.worker.terminate).toHaveBeenCalledTimes(1);
    expect(f.coordinator.getSnapshot().phase).toBe("faulted");
    expect(f.coordinator.receive("local-p2", 1, request)).toBe(false);
    expect(onSettings).toHaveBeenCalledTimes(1);
  } finally {
    pending.resolve();
    f.dispose();
  }
});
