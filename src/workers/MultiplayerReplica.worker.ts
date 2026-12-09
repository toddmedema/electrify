import { loadMultiplayerSimulationData } from "../multiplayer/SimulationData";
import { ReplicaRuntime } from "../multiplayer/ReplicaRuntime";
import type { ReplicaRequest } from "../multiplayer/ReplicaProtocol";

const worker = globalThis as unknown as Worker;
const runtime = new ReplicaRuntime(
  (response) => worker.postMessage(response),
  loadMultiplayerSimulationData,
);
// Replica workers deliberately never install account achievement hooks.
worker.onmessage = ({ data }: MessageEvent<ReplicaRequest>) => {
  void runtime.receive(data);
};
