import type { TerritoryTileDefinition } from "../../../data/TerritoryTiles";
import { isCityTerrain } from "../../../helpers/CityTerrain";
import { HEX_NEIGHBORS } from "../../../helpers/HexNeighbors";
import { goldenGateCrossing } from "../MapLandmarks";
import { isDryRiverLot, riverProjectPlacement } from "./CityRiverBank";
import { cityProjectBounds, LANDMARK_PARCEL_RADIUS } from "./CityStreets";
import { MeshBuilder } from "./MeshBuilder";
import { goldenGate } from "./GoldenGate";
import { Amsterdam, Durban, Zagreb } from "./PublicLandmarks";
import { CAMountains, Hamburg, Toronto } from "./WaterfrontLandmarks";
import { Brasilia, Doha, Vientiane, Xian } from "./CivicLandmarks";
import type { MapModel } from "./Types";

// These are preferred sites relative to the city, never instructions to change
// the board. Skip incompatible geography rather than inventing a shoreline.
type Setting = "block" | "coast" | "river" | "lake" | "upland" | "plains";
interface Site {
  locationId: string;
  offset: readonly [number, number];
  setting: Setting;
  build: () => MapModel;
}
function site(
  locationId: string,
  setting: Setting,
  offset: Site["offset"],
  build: Site["build"],
  city = locationId,
): [string, Site] {
  return [city, { locationId, setting, offset, build }];
}

export const landmarkSites: ReadonlyMap<string, Site> = new Map([
  site("Durban", "block", [-1, 0], Durban),
  site("Amsterdam", "lake", [1, 0], Amsterdam),
  site("Zagreb", "upland", [1, -1], Zagreb),
  site("CAMountains", "upland", [0, 1], CAMountains, "Echo Summit"),
  site("Hamburg", "river", [-1, 0], Hamburg),
  site("Toronto", "block", [-1, 0], Toronto),
  site("Brasilia", "block", [0, 1], Brasilia),
  site("Xian", "block", [-1, 1], Xian, "Xi'an"),
  site("Doha", "coast", [0, -1], Doha),
  site("Vientiane", "plains", [1, -1], Vientiane),
]);

function compatible(
  setting: Setting,
  tile: TerritoryTileDefinition,
  tiles: readonly TerritoryTileDefinition[],
) {
  const { terrain, q, r } = tile;
  const neighborAt = ([dq, dr]: readonly [number, number]) =>
    tiles.find((t) => t.q === q + dq && t.r === r + dr);
  switch (setting) {
    case "block":
      return (
        terrain === "city" &&
        HEX_NEIGHBORS.some((offset) => isCityTerrain(neighborAt(offset)))
      );
    case "upland":
      return terrain === "hills" || terrain === "mountain";
    case "plains":
      return terrain === "plains";
    case "coast":
      if (terrain !== "city") return false;
      break;
    default:
      if (terrain !== setting) return false;
  }
  return HEX_NEIGHBORS.some((offset, edge) => {
    const neighbor = neighborAt(offset);
    if (!neighbor) return false;
    if (setting === "coast") return neighbor.terrain === "ocean";
    const open = (t: TerritoryTileDefinition, e: number) =>
      t.waterMask === undefined || !!(t.waterMask & (1 << e));
    return (
      (neighbor.terrain === "river" || neighbor.terrain === "lake") &&
      open(tile, edge) &&
      open(neighbor, (edge + 3) % 6)
    );
  });
}

// Reserve a city parcel, leaving the edge blocks and through streets to the
// normal city generators. Use a common maximum width for new urban models.
function buildSite(site: Site) {
  const model = site.build();
  if (site.setting !== "block" && site.setting !== "coast") return model;
  const b = cityProjectBounds(model);
  const scale = Math.min(
    1,
    LANDMARK_PARCEL_RADIUS / Math.max(b.east, -b.west, b.south, -b.north),
  );
  return {
    ...model,
    footprint: scale * model.footprint,
    parts: model.parts.map((part) => ({
      ...part,
      ...(part.position && {
        position: [
          part.position[0] * scale,
          part.position[1],
          part.position[2] * scale,
        ] as const,
      }),
      mesh: new MeshBuilder()
        .merge(part.mesh, undefined, undefined, [scale, 1, scale])
        .build(),
    })),
  };
}

const models = new Map<Site, MapModel>();
export function mapLandmarks(tiles: readonly TerritoryTileDefinition[]) {
  const landmarks = new Map<string, MapModel>();
  const crossing = goldenGateCrossing(tiles);
  if (crossing) landmarks.set(crossing.water, goldenGate());
  for (const { city, q, r } of tiles) {
    const site = city?.name && landmarkSites.get(city.name);
    if (!site) continue;
    const [dq, dr] = site.offset;
    const tile = tiles.find((t) => t.q === q + dq && t.r === r + dr);
    if (!tile || tile.city || !compatible(site.setting, tile, tiles)) continue;
    const model = models.get(site) ?? buildSite(site);
    models.set(site, model);
    landmarks.set(tile.id, model);
  }
  return landmarks;
}

// Fit to the very same triangles that the renderer uses to clip streets and
// buildings. Never display the unplaced model if there is no room on shore.
export function bankLandmark(model: MapModel, ground: MapModel) {
  const bounds = cityProjectBounds(model);
  for (const turnToFit of [true, false]) {
    const place = riverProjectPlacement(ground, bounds, { turnToFit });
    const fitted = place?.(model);
    if (fitted && isDryRiverLot(cityProjectBounds(fitted), ground))
      return { ...fitted, key: model.key };
  }
  return undefined;
}
