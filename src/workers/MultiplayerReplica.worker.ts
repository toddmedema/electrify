import { createForecastDataLoader } from "./ForecastData";
import { matchScenario } from "../multiplayer/World";
import { ReplicaRuntime } from "../multiplayer/ReplicaRuntime";
import type { ReplicaRequest } from "../multiplayer/ReplicaProtocol";

const loadData = createForecastDataLoader();
const worker = globalThis as unknown as Worker;
const runtime = new ReplicaRuntime(
  (response) => worker.postMessage(response),
  async (spec) => {
    const { location } = matchScenario(spec);
    await loadData(location);
  },
);
// Replica workers deliberately never install account achievement hooks.
worker.onmessage = ({ data }: MessageEvent<ReplicaRequest>) => {
  void runtime.receive(data);
};
