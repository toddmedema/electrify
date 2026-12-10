import { loadSimulationData } from "../data/SimulationData";
import type { MatchSpec } from "./Types";
import { matchLocations } from "./World";

/** Both authority and replicas simulate every company, including their local weather. */
export async function loadMultiplayerSimulationData(
  spec: MatchSpec,
  seatCount: number,
) {
  await Promise.all(matchLocations(spec, seatCount).map(loadSimulationData));
}
