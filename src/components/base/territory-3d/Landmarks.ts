import type { TerritoryTileDefinition } from "../../../data/TerritoryTiles";
import { goldenGateCrossing } from "../MapLandmarks";
import { goldenGate } from "./GoldenGate";
import { Amsterdam, Durban, Zagreb } from "./PublicLandmarks";
import { CAMountains, Hamburg, Toronto } from "./WaterfrontLandmarks";
import { Brasilia, Doha, Vientiane, Xian } from "./CivicLandmarks";
import type { MapModel } from "./Types";

// Offsets from the city center on the ten-kilometer board. Keep each landmark
// fixed when the player expands, builds over its site or retires a plant.
const sites = new Map<string, [number, number, () => MapModel]>([
  ["Durban", [-1, 0, Durban]],
  ["Amsterdam", [0, 1, Amsterdam]],
  ["Zagreb", [1, -1, Zagreb]],
  ["Echo Summit", [0, 1, CAMountains]],
  ["Hamburg", [1, 0, Hamburg]],
  ["Toronto", [-1, 0, Toronto]],
  ["Brasilia", [0, 1, Brasilia]],
  ["Xi'an", [-1, 1, Xian]],
  ["Doha", [0, -1, Doha]],
  ["Vientiane", [1, -1, Vientiane]],
]);

const models = new Map<() => MapModel, MapModel>();
export function mapLandmarks(tiles: readonly TerritoryTileDefinition[]) {
  const landmarks = new Map<string, MapModel>();
  const crossing = goldenGateCrossing(tiles);
  if (crossing) landmarks.set(crossing.water, goldenGate());
  for (const { city, q, r } of tiles) {
    const site = city?.name && sites.get(city.name);
    if (!site) continue;
    const [dq, dr, build] = site;
    const tile = tiles.find((t) => t.q === q + dq && t.r === r + dr);
    if (!tile || tile.city || ["river", "lake", "ocean"].includes(tile.terrain))
      continue;
    const model = models.get(build) ?? build();
    models.set(build, model);
    landmarks.set(tile.id, model);
  }
  return landmarks;
}
