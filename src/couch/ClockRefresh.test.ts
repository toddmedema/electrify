import "../Store";
import cloneDeep from "lodash.clonedeep";
import { TICK_MS } from "../Constants";
import type {
  WorkerRequest,
  WorkerResponse,
} from "../multiplayer/WorkerProtocol";
import { loadSimData } from "../testing/SimData";
import { COOP_TEST_SPEC } from "../testing/MultiplayerFixtures";
import { CouchClient } from "./Client";
import { CouchCoordinator } from "./Coordinator";

test("a replacement couch seat cannot reuse the sequence of a command held for clock refresh", async () => {
  loadSimData("SF");
  jest.useFakeTimers();
  const scope = globalThis as unknown as Worker;
  const previousHandler = scope.onmessage;
  const inbox: WorkerRequest[] = [];
  const worker = {
    onmessage: null as ((event: MessageEvent<WorkerResponse>) => void) | null,
    postMessage: (request: WorkerRequest) => inbox.push(request),
    terminate: jest.fn(),
  };
  const post = jest.spyOn(scope, "postMessage").mockImplementation((data) => {
    worker.onmessage?.({
      data: cloneDeep(data),
    } as MessageEvent<WorkerResponse>);
  });
  const refresh = Promise.withResolvers<void>();
  const refreshLifecycle = jest.fn(() => refresh.promise);
  const coordinator = new CouchCoordinator(worker as unknown as Worker, {
    persist: jest.fn(),
    refreshLifecycle,
  });
  const clients: CouchClient[] = [];
  function attach(seat: string, generation: number) {
    const client = new CouchClient(seat, generation, (request) =>
      coordinator.receive(seat, generation, request),
    );
    clients.push(client);
    coordinator.attachSeat(seat, generation, (event) => client.receive(event));
    return client;
  }
  async function flush() {
    while (inbox.length)
      await scope.onmessage!({
        data: inbox.shift()!,
      } as MessageEvent<WorkerRequest>);
  }
  async function publish() {
    await flush();
    jest.advanceTimersByTime(TICK_MS.PAUSED);
    await flush();
  }

  try {
    require("../workers/Multiplayer.worker");
    const original = attach("local-p1", 1);
    attach("local-p2", 1);
    coordinator.start(
      {
        ...COOP_TEST_SPEC,
        territorialVersion: 3,
        customScenario: { ...COOP_TEST_SPEC.customScenario!, seed: 188 },
        buildStartingGrid: true,
      },
      [
        { id: "local-p1", name: "Ada" },
        { id: "local-p2", name: "Grace" },
      ],
      "match",
      "epoch",
    );
    await flush();
    const ready = original.submit({ kind: "ready" });
    void ready.catch(() => undefined);
    await publish();
    await ready;
    expect(original.getSnapshot().view?.lastSequence).toBe(1);

    // Leave the tick callback overdue with a countdown still active.
    jest.setSystemTime(Date.now() + 30_000);
    void original.submit({ kind: "unready" }).catch(() => undefined);
    await flush();
    expect(refreshLifecycle).toHaveBeenCalledTimes(1);
    expect(original.getSnapshot().view?.lastSequence).toBe(1);

    const replacement = attach("local-p1", 2);
    const speed = { kind: "speed", speed: "FAST" } as const;
    const submittedEarly = replacement.submit(speed).then(
      () => true,
      () => false,
    );
    await flush();
    refresh.resolve();
    await refresh.promise;
    await publish();

    // The prior route's successful withdrawal cannot acknowledge a different action.
    expect(await submittedEarly).toBe(false);
    expect(replacement.getSnapshot().view?.lastSequence).toBe(2);
    const submittedAfterReceipt = replacement.submit(speed);
    void submittedAfterReceipt.catch(() => undefined);
    await publish();
    await submittedAfterReceipt;
    const view = replacement.getSnapshot().view;
    expect(view?.lastSequence).toBe(3);
    expect(
      view?.grids.find(({ seat }) => seat.id === "local-p1")?.selectedSpeed,
    ).toBe("FAST");
  } finally {
    clients.forEach((client) => client.dispose());
    coordinator.dispose();
    post.mockRestore();
    scope.onmessage = previousHandler;
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});
