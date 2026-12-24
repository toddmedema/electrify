import type { GameType } from "../../Types";
import { createGame } from "../../testing/Simulator";
import * as React from "react";
import { act, render, screen } from "@testing-library/react";
import { useBreakevenRate } from "./useBreakevenRate";

const mockCreateWorker = jest.fn();
jest.mock("./ProjectionWorkerClient", () => ({
  createProjectionWorker: () => mockCreateWorker(),
}));

type PostedMessage = { kind: string; game: GameType; maximum: number };

function makeGame(): GameType {
  return createGame({ scenarioId: 107, seed: 123 });
}

/** A rate decision changes the projection signature without changing the plan. */
function repriced(game: GameType): GameType {
  return { ...game, dollarsPerkWh: game.dollarsPerkWh + 0.01 };
}

/** A worker stand-in whose replies the test triggers by hand, one per request. */
function makeFakeWorker() {
  const worker = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as (() => void) | null,
    onmessageerror: null as (() => void) | null,
    posted: [] as PostedMessage[],
    postMessage: jest.fn((message: PostedMessage) => {
      worker.posted.push(message);
    }),
    terminate: jest.fn(),
    reply(breakeven: unknown) {
      worker.onmessage?.({ data: { breakeven } });
    },
  };
  return worker;
}

function Probe({ game, maximum }: { game: GameType; maximum?: number }) {
  const quote = useBreakevenRate(game, maximum);
  return (
    <span data-testid="quote">
      {quote === undefined
        ? "none"
        : typeof quote === "string"
          ? quote
          : String(quote)}
    </span>
  );
}

describe("useBreakevenRate", () => {
  let workers: ReturnType<typeof makeFakeWorker>[];
  beforeEach(() => {
    workers = [];
    mockCreateWorker.mockReset();
    mockCreateWorker.mockImplementation(() => {
      const worker = makeFakeWorker();
      workers.push(worker);
      return worker;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it("shows the quote a worker returned", () => {
    const view = render(<Probe game={makeGame()} maximum={0.05} />);
    expect(workers).toHaveLength(1);
    expect(workers[0].posted[0]).toMatchObject({ kind: "breakeven" });
    act(() => workers[0].reply(0.025));
    expect(screen.getByTestId("quote")).toHaveTextContent("0.025");
    view.unmount();
  });

  it("keeps the previous quote on screen while a changed signature is repriced", () => {
    const game = makeGame();
    const view = render(<Probe game={game} maximum={0.05} />);
    act(() => workers[0].reply(0.025));
    expect(screen.getByTestId("quote")).toHaveTextContent("0.025");

    // A rate decision changes the signature, so the hook asks a new worker.
    const next = repriced(game);
    view.rerender(<Probe game={next} maximum={0.05} />);
    expect(workers).toHaveLength(2);
    expect(workers[1].posted[0]).toMatchObject({
      kind: "breakeven",
      game: next,
    });
    // The pending request must not blank the indicator to a placeholder: the
    // last computed amount stays visible, and therefore clickable, until the
    // new one arrives.
    expect(screen.getByTestId("quote")).toHaveTextContent("0.025");

    act(() => workers[1].reply(0.03));
    expect(screen.getByTestId("quote")).toHaveTextContent("0.03");

    // Keep the quote while repricing, then report the worker failure.
    const later = { ...game, dollarsPerkWh: game.dollarsPerkWh - 0.01 };
    view.rerender(<Probe game={later} maximum={0.05} />);
    expect(screen.getByTestId("quote")).toHaveTextContent("0.03");
    act(() => workers[2].onerror?.());
    expect(screen.getByTestId("quote")).toHaveTextContent("unavailable");
  });

  it("still refreshes when inputs change again before the reply", () => {
    const game = makeGame();
    const view = render(<Probe game={game} maximum={0.05} />);
    act(() => workers[0].reply(0.025));

    // Months can pass faster than a quote takes, so each change must not restart the request.
    const next = repriced(game);
    view.rerender(<Probe game={next} maximum={0.05} />);
    const latest = repriced(next);
    view.rerender(<Probe game={latest} maximum={0.05} />);
    act(() => workers[1].reply(0.03));
    expect(screen.getByTestId("quote")).toHaveTextContent("0.03");

    // The newest inputs are priced as soon as the older request is done.
    expect(workers).toHaveLength(3);
    expect(workers[2].posted[0].game.dollarsPerkWh).toBe(latest.dollarsPerkWh);
    act(() => workers[2].reply(0.035));
    expect(screen.getByTestId("quote")).toHaveTextContent("0.035");
    expect(workers).toHaveLength(3);
  });

  it("never shows another game's quote or lets its request finish", () => {
    const view = render(<Probe game={makeGame()} maximum={0.05} />);
    act(() => workers[0].reply(0.025));
    const other = createGame({ scenarioId: 107, seed: 456 });
    view.rerender(<Probe game={other} maximum={0.05} />);
    expect(screen.getByTestId("quote")).toHaveTextContent("none");

    const third = createGame({ scenarioId: 107, seed: 789 });
    view.rerender(<Probe game={third} maximum={0.05} />);
    expect(workers[1].terminate).toHaveBeenCalled();
    expect(workers).toHaveLength(3);
    view.unmount();
    expect(workers[2].terminate).toHaveBeenCalled();
  });
});
