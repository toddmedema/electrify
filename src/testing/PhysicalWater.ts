import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  hasPhysicalWaterAsset,
  initPhysicalWaterAsset,
  PHYSICAL_WATER_ASSET_PATHS,
} from "../data/PhysicalSoloWaterAsset";
import { simulationDataRequest } from "../helpers/SimulationDataIntegrity";

/** Headless saves and the server validator consume the same exact bytes as browsers. */
export function loadPhysicalWaterFromDisk(): void {
  for (const path of PHYSICAL_WATER_ASSET_PATHS) {
    if (hasPhysicalWaterAsset(path)) continue;
    const bytes = readFileSync(join(__dirname, "../../public", path));
    const digest = createHash("sha256").update(bytes).digest("base64");
    const { integrity } = simulationDataRequest(path);
    if (integrity !== `sha256-${digest}`)
      throw new Error(`Regional water data does not match this build: ${path}`);
    initPhysicalWaterAsset(path, JSON.parse(bytes.toString("utf8")));
  }
}
