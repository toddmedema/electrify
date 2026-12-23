import { useEffect, useState } from "react";
import type { GameType } from "../../Types";
import type { BreakevenRate } from "../../helpers/BreakevenRate";
import { signature } from "./DeferredProjection";
import { createProjectionWorker } from "./ProjectionWorkerClient";
import { forecastWorkerSnapshot } from "./ForecastWorkerSnapshot";

export function useBreakevenRate(game: GameType, maximum?: number) {
  const key = maximum === undefined ? undefined : signature(game);
  const [quote, setQuote] = useState<{ key: string; value: BreakevenRate }>();
  useEffect(() => {
    if (key === undefined || maximum === undefined) return;
    let worker: Worker | undefined;
    const stop = () => {
      if (!worker) return;
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      worker = undefined;
    };
    const finish = (value: BreakevenRate) => {
      stop();
      setQuote({ key, value });
    };
    const fail = () => finish("unavailable");
    try {
      worker = createProjectionWorker();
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
    return stop;
    // The planning signature refreshes after decisions and month changes, not every tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, maximum]);
  // Keep showing the last computed amount while a changed signature is repriced, so the
  // pricing indicator never blanks to a placeholder and stays clickable until the new
  // amount arrives.
  return quote?.value;
}
