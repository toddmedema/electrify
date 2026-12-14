import { loadMultiplayerSimulationData } from "../multiplayer/SimulationData";
import { ReplicaRuntime } from "../multiplayer/ReplicaRuntime";
import type { ReplicaRequest } from "../multiplayer/ReplicaProtocol";
import { createCoopOutlookWorker } from "../multiplayer/OutlookWorkerClient";

const worker = globalThis as unknown as Worker;
const runtime = new ReplicaRuntime(
  (response) => worker.postMessage(response),
  loadMultiplayerSimulationData,
  undefined,
  undefined,
  createCoopOutlookWorker,
);
// Replica workers deliberately never install account achievement hooks.
worker.onmessage = ({ data }: MessageEvent<ReplicaRequest>) => {
  void runtime.receive(data);
};
