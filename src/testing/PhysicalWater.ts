import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  NEIGHBOR_CITIES_PATH,
  hasRegionalAsset,
  initRegionalAsset,
  REGIONAL_ASSET_PATHS,
} from "../data/RegionalAssets";
import { simulationDataRequest } from "../helpers/SimulationDataIntegrity";

/** Headless saves and the server validator consume the same exact bytes as browsers. */
export function loadPhysicalWaterFromDisk(): void {
  for (const path of REGIONAL_ASSET_PATHS) {
    if (hasRegionalAsset(path)) continue;
    const bytes = readFileSync(join(__dirname, "../../public", path));
    const digest = createHash("sha256").update(bytes).digest("base64");
    const { integrity } = simulationDataRequest(path);
    if (integrity !== `sha256-${digest}`)
      throw new Error(
        `${path === NEIGHBOR_CITIES_PATH ? "Neighbor catalog" : "Regional water data"} does not match this build: ${path}`,
      );
    initRegionalAsset(path, JSON.parse(bytes.toString("utf8")));
  }
}
