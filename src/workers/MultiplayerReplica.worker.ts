import { achievementHooks } from "../achievements/Achievements";
import { installSimulationHooks } from "../achievements/SimulationHooks";
import { loadMultiplayerSimulationData } from "../multiplayer/SimulationData";
import { ReplicaRuntime } from "../multiplayer/ReplicaRuntime";
import type { ReplicaRequest } from "../multiplayer/ReplicaProtocol";
import { loadOutlookWorker } from "../multiplayer/OutlookPublication";

const worker = globalThis as unknown as Worker;
const runtime = new ReplicaRuntime(
  (response) => worker.postMessage(response),
  loadMultiplayerSimulationData,
  undefined,
  undefined,
  loadOutlookWorker,
);
// Replay the same deterministic evidence as the host; only the shell publishes awards.
installSimulationHooks(achievementHooks);
worker.onmessage = ({ data }: MessageEvent<ReplicaRequest>) => {
  void runtime.receive(data);
};
