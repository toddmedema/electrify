import {
  computeOutlook,
  OutlookRequest,
} from "../components/base/OutlookForecast";
import { loadSimulationData } from "../data/SimulationData";

const worker = globalThis as unknown as Worker;
let pending: OutlookRequest | undefined;
let running = false;

async function runPending(): Promise<void> {
  if (running) return;
  running = true;
  while (pending) {
    const {
      requestId,
      kind,
      game,
      facility,
      territoryId,
      tileId,
      repower,
      comparison,
    } = pending;
    pending = undefined;
    try {
      await loadSimulationData(game.location);
      if (kind === "seasonalTrade") {
        // A missing neighbor record should not suppress the local grid forecast.
        await Promise.allSettled(
          (game.multiplayer?.peers ?? []).flatMap((peer) =>
            peer.connected && peer.trading?.remoteLocation
              ? [loadSimulationData(peer.trading.remoteLocation)]
              : [],
          ),
        );
      }
      if (pending) continue;
      worker.postMessage({
        requestId,
        result: computeOutlook(
          kind,
          game,
          facility,
          territoryId,
          tileId,
          repower,
          comparison,
        ),
      });
    } catch (_error) {
      worker.postMessage({ requestId, error: true });
    }
  }
  running = false;
}

worker.onmessage = (event: MessageEvent<OutlookRequest>) => {
  pending = event.data;
  void runPending();
};

export {};
