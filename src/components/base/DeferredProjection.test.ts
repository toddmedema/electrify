import {
  GameType,
  MonthlyHistoryType,
  TickPresentFutureType,
} from "../../Types";
import {
  projectionReady,
  readProjection,
  requestProjection,
  subscribeProjection,
} from "./DeferredProjection";

const mockSelectProjection = jest.fn();
const mockCacheProjection = jest.fn();
const mockCreateWorker = jest.fn();
const mockDecodeProjection = jest.fn();
jest.mock("./ProjectionTransport", () => ({
  projectionDecoder: (transport: unknown) => mockDecodeProjection(transport),
}));
jest.mock("./ProjectionWorkerClient", () => ({
  createProjectionWorker: () => mockCreateWorker(),
}));
jest.mock("../../helpers/Projection", () => ({
  projectionCacheKey: (_game: GameType, _scope: string, shared: string) =>
    shared,
  projectionSignature: (game: GameType) => `month ${game.date.monthsElapsed}`,
  selectProjection: (...args: unknown[]) => mockSelectProjection(...args),
  cacheProjection: (...args: unknown[]) => mockCacheProjection(...args),
}));

const now = { minute: 0 } as TickPresentFutureType;

// Each test gets its own history array, which is part of what makes a projection current, so
// the module's state from one test never counts as ready in the next
function makeGame(
  monthsElapsed: number,
  monthlyHistory: MonthlyHistoryType[] = [],
): GameType {
  return { date: { monthsElapsed }, monthlyHistory } as unknown as GameType;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockSelectProjection.mockReset();
  mockCacheProjection.mockReset();
  mockDecodeProjection
    .mockReset()
    .mockImplementation((projection) => () => projection);
  mockSelectProjection.mockImplementation((game: GameType) => ({
    month: game.date.monthsElapsed,
  }));
});
afterEach(() => jest.useRealTimers());

it("computes a requested projection after paint and tells every subscriber at once", () => {
  const game = makeGame(1);
  const first = jest.fn();
  const second = jest.fn();
  const unsubscribe = [subscribeProjection(first), subscribeProjection(second)];
  requestProjection(game, now);
  // A second reader asking for the same inputs shares the one computation
  requestProjection(makeGame(1, game.monthlyHistory), now);
  expect(mockSelectProjection).not.toHaveBeenCalled();
  expect(projectionReady(game)).toBe(false);
  jest.runAllTimers();
  expect(mockSelectProjection).toHaveBeenCalledTimes(1);
  expect(mockSelectProjection).toHaveBeenCalledWith(
    game,
    now,
    `month ${game.date.monthsElapsed}`,
    "planning",
  );
  expect(projectionReady(game)).toBe(true);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  unsubscribe.forEach((u) => u());
});

it("drops a request that newer inputs replaced before it ran", () => {
  const history: MonthlyHistoryType[] = [];
  const unsubscribe = subscribeProjection(jest.fn());
  requestProjection(makeGame(1, history), now);
  const newer = makeGame(2, history);
  requestProjection(newer, now);
  jest.runAllTimers();
  expect(mockSelectProjection).toHaveBeenCalledTimes(1);
  expect(mockSelectProjection).toHaveBeenCalledWith(
    newer,
    now,
    "month 2",
    "planning",
  );
  unsubscribe();
});

it("treats a projection read synchronously as ready, so no request is made", () => {
  const game = makeGame(3);
  expect(readProjection(game, now)).toEqual({ month: 3 });
  expect(projectionReady(game)).toBe(true);
  requestProjection(game, now);
  jest.runAllTimers();
  expect(mockSelectProjection).toHaveBeenCalledTimes(1);
  // A different run with the same signature is not the same projection
  expect(projectionReady(makeGame(3))).toBe(false);
});

it("cancels pending work once nobody is listening", () => {
  const unsubscribe = subscribeProjection(jest.fn());
  requestProjection(makeGame(4), now);
  unsubscribe();
  jest.runAllTimers();
  expect(mockSelectProjection).not.toHaveBeenCalled();
});

describe("worker forecasts", () => {
  const originalWorker = global.Worker;
  let worker: {
    postMessage: jest.Mock;
    terminate: jest.Mock;
    onmessage?: (event: { data: unknown }) => void;
    onerror?: () => void;
  };
  beforeEach(() => {
    global.Worker = jest.fn() as unknown as typeof Worker;
    worker = { postMessage: jest.fn(), terminate: jest.fn() };
    mockCreateWorker.mockReturnValue(worker);
  });
  afterEach(() => {
    global.Worker = originalWorker;
  });

  it("shares one worker result with all readers without simulating on the UI thread", () => {
    const game = makeGame(5);
    const changed = jest.fn();
    const unsubscribe = subscribeProjection(changed);
    requestProjection(game, now);
    requestProjection(makeGame(5, game.monthlyHistory), now);
    jest.runAllTimers();
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    expect(mockSelectProjection).not.toHaveBeenCalled();
    const request = worker.postMessage.mock.calls[0][0];
    const projection = { month: 5 };
    worker.onmessage?.({
      data: { requestId: request.requestId, transport: projection },
    });
    expect(mockCacheProjection).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(mockCacheProjection).toHaveBeenCalledWith(
      game,
      projection,
      "planning",
    );
    expect(projectionReady(game)).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(mockSelectProjection).not.toHaveBeenCalled();
    unsubscribe();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("settles concurrent top-bar and planning requests independently", () => {
    const game = makeGame(18);
    const topBarWorker: typeof worker = {
      postMessage: jest.fn(),
      terminate: jest.fn(),
    };
    mockCreateWorker.mockReturnValueOnce(topBarWorker);
    const unsubscribeTopBar = subscribeProjection(jest.fn(), "top-bar");
    const unsubscribePlanning = subscribeProjection(jest.fn());
    try {
      requestProjection(game, now, "top-bar");
      requestProjection(game, now);
      jest.runAllTimers();
      const topBar = topBarWorker.postMessage.mock.calls[0][0];
      const planning = worker.postMessage.mock.calls[0][0];
      expect(topBar.scope).toBe("top-bar");
      expect(planning.scope).toBe("planning");

      topBarWorker.onmessage?.({
        data: { requestId: topBar.requestId, transport: { months: 60 } },
      });
      jest.runAllTimers();
      expect(projectionReady(game, "top-bar")).toBe(true);
      expect(projectionReady(game)).toBe(false);
      expect(mockCacheProjection).toHaveBeenCalledWith(
        game,
        { months: 60 },
        "top-bar",
      );

      worker.onmessage?.({
        data: { requestId: planning.requestId, transport: { months: 240 } },
      });
      jest.runAllTimers();
      expect(projectionReady(game)).toBe(true);
      expect(projectionReady(game, "top-bar")).toBe(true);
      expect(mockCacheProjection).toHaveBeenCalledWith(
        game,
        { months: 240 },
        "planning",
      );
    } finally {
      unsubscribePlanning();
      unsubscribeTopBar();
    }
  });

  it("discards obsolete replies and collapses rapid edits to the newest snapshot", () => {
    const changed = jest.fn();
    const unsubscribe = subscribeProjection(changed);
    requestProjection(makeGame(6), now);
    jest.runAllTimers();
    const first = worker.postMessage.mock.calls[0][0];
    requestProjection(makeGame(7), now);
    const latest = makeGame(8);
    requestProjection(latest, now);
    jest.runAllTimers();
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    worker.onmessage?.({
      data: { requestId: first.requestId, transport: {} },
    });
    expect(changed).not.toHaveBeenCalled();
    expect(mockCacheProjection).not.toHaveBeenCalled();
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    const last = worker.postMessage.mock.calls[1][0];
    expect(last.game).toMatchObject(latest);
    worker.onmessage?.({ data: { requestId: last.requestId, transport: {} } });
    jest.runAllTimers();
    expect(projectionReady(latest)).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("falls back after paint when a worker fails", () => {
    const unsubscribe = subscribeProjection(jest.fn());
    const game = makeGame(9);
    requestProjection(game, now);
    jest.runAllTimers();
    worker.onerror?.();
    expect(mockSelectProjection).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(mockSelectProjection).toHaveBeenCalledWith(
      game,
      now,
      `month ${game.date.monthsElapsed}`,
      "planning",
    );
    expect(projectionReady(game)).toBe(true);
    unsubscribe();
  });

  it("yields decoding and cancels a partly decoded reply when a new month replaces it", () => {
    const decode = jest
      .fn()
      .mockReturnValueOnce(undefined)
      .mockReturnValue({ month: 10 });
    mockDecodeProjection.mockReturnValueOnce(decode);
    const changed = jest.fn();
    const unsubscribe = subscribeProjection(changed);
    requestProjection(makeGame(10), now);
    jest.runAllTimers();
    const first = worker.postMessage.mock.calls[0][0];
    worker.onmessage?.({ data: { requestId: first.requestId, transport: {} } });
    jest.runOnlyPendingTimers();
    jest.runOnlyPendingTimers();
    expect(decode).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
    const next = makeGame(11);
    requestProjection(next, now);
    jest.runAllTimers();
    expect(decode).toHaveBeenCalledTimes(1);
    const last = worker.postMessage.mock.calls[1][0];
    worker.onmessage?.({
      data: { requestId: last.requestId, transport: { month: 11 } },
    });
    jest.runAllTimers();
    expect(mockCacheProjection).toHaveBeenCalledWith(
      next,
      { month: 11 },
      "planning",
    );
    expect(changed).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("continues a partial decode before the next animation frame", () => {
    const projection = { ready: true };
    const decode = jest
      .fn()
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(projection);
    mockDecodeProjection.mockReturnValueOnce(decode);
    const changed = jest.fn();
    const unsubscribe = subscribeProjection(changed);
    const game = makeGame(14);
    requestProjection(game, now);
    jest.runAllTimers();
    const request = worker.postMessage.mock.calls[0][0];
    worker.onmessage?.({
      data: { requestId: request.requestId, transport: {} },
    });
    expect(decode).not.toHaveBeenCalled();
    const time = jest.spyOn(performance, "now").mockReturnValue(100);
    try {
      jest.runOnlyPendingTimers();
      jest.runOnlyPendingTimers();
      expect(decode.mock.calls).toEqual([[103]]);
      expect(changed).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(decode.mock.calls).toEqual([[103], [103]]);
    } finally {
      time.mockRestore();
    }
    expect(mockCacheProjection).toHaveBeenCalledWith(
      game,
      projection,
      "planning",
    );
    expect(changed).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("cancels partial decoding when a same-calendar imported run replaces the source", () => {
    const decode = jest.fn().mockReturnValue(undefined);
    mockDecodeProjection.mockReturnValueOnce(decode);
    const changed = jest.fn();
    const unsubscribe = subscribeProjection(changed);
    const original = makeGame(12);
    requestProjection(original, now);
    jest.runAllTimers();
    const first = worker.postMessage.mock.calls[0][0];
    worker.onmessage?.({ data: { requestId: first.requestId, transport: {} } });
    jest.runOnlyPendingTimers();
    jest.runOnlyPendingTimers();
    const imported = makeGame(12);
    requestProjection(imported, now);
    jest.runAllTimers();
    expect(decode).toHaveBeenCalledTimes(1);
    expect(mockCacheProjection).not.toHaveBeenCalled();
    const last = worker.postMessage.mock.calls[1][0];
    worker.onmessage?.({
      data: { requestId: last.requestId, transport: { imported: true } },
    });
    jest.runAllTimers();
    expect(mockCacheProjection).toHaveBeenCalledWith(
      imported,
      {
        imported: true,
      },
      "planning",
    );
    expect(changed).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("falls back after paint if decoding a worker reply fails", () => {
    mockDecodeProjection.mockReturnValueOnce(() => {
      throw new Error("decode");
    });
    const unsubscribe = subscribeProjection(jest.fn());
    const game = makeGame(13);
    requestProjection(game, now);
    jest.runAllTimers();
    const request = worker.postMessage.mock.calls[0][0];
    worker.onmessage?.({
      data: { requestId: request.requestId, transport: {} },
    });
    expect(mockSelectProjection).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(mockSelectProjection).toHaveBeenCalledWith(
      game,
      now,
      `month ${game.date.monthsElapsed}`,
      "planning",
    );
    expect(projectionReady(game)).toBe(true);
    unsubscribe();
  });

  it.each([
    ["before", 0],
    ["after", 1],
  ] as const)(
    "cancels decoding %s its first slice when the last reader unmounts",
    (_, slices) => {
      const decode = jest.fn().mockReturnValue(undefined);
      mockDecodeProjection.mockReturnValueOnce(decode);
      const changed = jest.fn();
      const unsubscribe = subscribeProjection(changed);
      requestProjection(makeGame(14), now);
      jest.runAllTimers();
      const request = worker.postMessage.mock.calls[0][0];
      worker.onmessage?.({
        data: { requestId: request.requestId, transport: {} },
      });
      if (slices) {
        jest.runOnlyPendingTimers();
        jest.runOnlyPendingTimers();
      }
      expect(decode).toHaveBeenCalledTimes(slices);
      unsubscribe();
      jest.runAllTimers();
      expect(decode).toHaveBeenCalledTimes(slices);
      expect(changed).not.toHaveBeenCalled();
      expect(worker.terminate).toHaveBeenCalledTimes(1);
    },
  );
});
