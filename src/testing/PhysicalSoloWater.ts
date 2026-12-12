import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  hasPhysicalSoloWater,
  initPhysicalSoloWater,
  PHYSICAL_SOLO_WATER_PATH,
} from "../data/PhysicalSoloWaterAsset";
import { simulationDataRequest } from "../helpers/SimulationDataIntegrity";

/** Headless saves and the server validator consume the same exact bytes as browsers. */
export function loadPhysicalSoloWaterFromDisk(): void {
  if (hasPhysicalSoloWater()) return;
  const path = join(__dirname, "../../public", PHYSICAL_SOLO_WATER_PATH);
  const bytes = readFileSync(path);
  const digest = createHash("sha256").update(bytes).digest("base64");
  const { integrity } = simulationDataRequest(PHYSICAL_SOLO_WATER_PATH);
  if (integrity !== `sha256-${digest}`)
    throw new Error("Regional water data does not match this build");
  initPhysicalSoloWater(JSON.parse(bytes.toString("utf8")));
}
