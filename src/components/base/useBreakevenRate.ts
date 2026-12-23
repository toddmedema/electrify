import { useCallback, useEffect, useRef, useState } from "react";
import type { GameType } from "../../Types";
import type { BreakevenRate } from "../../helpers/BreakevenRate";
import { signature } from "./DeferredProjection";
import { createProjectionWorker } from "./ProjectionWorkerClient";
import { forecastWorkerSnapshot } from "./ForecastWorkerSnapshot";

export function useBreakevenRate(game: GameType, maximum?: number) {
  const key = maximum === undefined ? undefined : signature(game);
  // An amount is only worth keeping for the game it was priced in.
  const run =
    maximum === undefined
      ? undefined
      : [game.scenarioId, game.seed, game.startingYear].join("|");
  const [quote, setQuote] = useState<{
    key: string;
    maximum: number;
    run: string;
    value: BreakevenRate;
  }>();
  const pending = useRef<Worker>();
  const stop = useCallback(() => {
    const worker = pending.current;
    if (!worker) return;
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    pending.current = undefined;
  }, []);
  // Drop work in flight on unmount, or when it would price a game no longer shown.
  useEffect(() => stop, [run, stop]);
  useEffect(() => {
    if (key === undefined || maximum === undefined || run === undefined) return;
    // One request at a time: restarting on every change would never finish one while months
    // pass faster than a quote takes. Its reply re-runs this effect for the latest inputs.
    if (pending.current) return;
    if (quote?.key === key && quote.maximum === maximum) return;
    const finish = (value: BreakevenRate) => {
      stop();
      setQuote({ key, maximum, run, value });
    };
    const fail = () => finish("unavailable");
    try {
      const worker = createProjectionWorker();
      pending.current = worker;
      worker.onmessage = (event: MessageEvent<{ breakeven?: BreakevenRate }>) =>
        finish(event.data.breakeven ?? "unavailable");
      worker.onerror = worker.onmessageerror = fail;
      worker.postMessage({
        kind: "breakeven",
        requestId: 1,
        game: forecastWorkerSnapshot(game),
        maximum,
      });
    } catch {
      fail();
    }
    // The planning signature refreshes after decisions and month changes, not every tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, maximum, run, quote, stop]);
  // The previous amount stays up, and clickable, while the same game is repriced, so the
  // pricing control never blanks to a placeholder.
  return quote && quote.run === run ? quote.value : undefined;
}
