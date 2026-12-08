import { regionalGroundClimate } from "../../../data/RegionalGeography";
import { closestHexEdge } from "../../../helpers/HexNeighbors";
import type { TerritoryTileDefinition } from "../../../data/TerritoryTiles";
import type { TerritoryTileView } from "../../../helpers/TerritoryMapState";
import type { LocationType, TerrainType } from "../../../Types";
import { HEX_NEIGHBORS, waterPorts } from "../TerritoryHexGeometry";
import { tilePosition3D } from "./Projection";

// These surveyed inland channels have two off-map ends. Use their known
// bearings to distinguish the downstream exit from the upstream continuation.
const REGIONAL_DRAINAGE: ReadonlyMap<string, readonly [number, number]> =
  new Map([
    ["Austin", [8, 1]],
    ["Madrid", [-2, 10]],
    ["Paris", [-8, -1]],
  ]);

export function regionalDrainage(location: LocationType) {
  const downstream = REGIONAL_DRAINAGE.get(location.id);
  return downstream && regionalGroundClimate(location) ? downstream : undefined;
}

type WaterTile = Pick<TerritoryTileView, "tile" | "offMapRiverEdge">;
const key = ({ q, r }: { q: number; r: number }) => `${q},${r}`;
const freshWater = (tile: TerritoryTileDefinition) =>
  tile.terrain === "river" || tile.terrain === "lake";
const nextAt = ({ q, r }: TerritoryTileDefinition, edge: number) => {
  const [dq, dr] = HEX_NEIGHBORS[edge];
  return { q: q + dq, r: r + dr };
};

function connectedEdges(
  tile: TerritoryTileDefinition,
  terrainAt: ReadonlyMap<string, TerrainType>,
  offMapRiverEdge?: number | null,
) {
  const ports = waterPorts(tile, terrainAt, offMapRiverEdge);
  return tile.terrain === "river"
    ? ports
    : ports.concat(
        HEX_NEIGHBORS.flatMap((_, edge) =>
          terrainAt.get(key(nextAt(tile, edge))) === "lake" ? [edge] : [],
        ),
      );
}

/** Route each connected freshwater network toward its mapped outlet. A terminal
 * basin or channel end gives isolated inland schematics a stable direction. */
export function waterwayFlow(
  tiles: readonly TerritoryTileDefinition[],
  terrainAt: ReadonlyMap<string, TerrainType>,
  views: readonly WaterTile[],
  downstream?: readonly [dq: number, dr: number],
) {
  const metadata = new Map(
    views.map(({ tile, offMapRiverEdge }) => [key(tile), offMapRiverEdge]),
  );
  const waterways = new Map(
    tiles.filter(freshWater).map((tile) => {
      const ports = connectedEdges(tile, terrainAt, metadata.get(key(tile)));
      return [key(tile), { tile, ports }] as const;
    }),
  );
  const direction = new Map<string, number>();
  const visited = new Set<string>();
  const bearing = ([q, r]: readonly [number, number]) =>
    tilePosition3D({ q, r });
  const [dx, , dz] = bearing(downstream ?? [1, 1]);
  for (const [origin] of waterways) {
    if (visited.has(origin)) continue;
    const component = [origin];
    visited.add(origin);
    for (const id of component) {
      const { tile, ports } = waterways.get(id)!;
      for (const edge of ports) {
        const next = key(nextAt(tile, edge));
        if (!waterways.has(next) || visited.has(next)) continue;
        visited.add(next);
        component.push(next);
      }
    }
    const drain = component
      .flatMap((id) => {
        const { tile, ports } = waterways.get(id)!;
        const [x, , z] = tilePosition3D(tile);
        const rank = x * dx + z * dz;
        const exits = ports.flatMap((edge) => {
          const land = terrainAt.get(key(nextAt(tile, edge)));
          if (land !== undefined && land !== "ocean") return [];
          return [{ id, edge, rank, priority: land === "ocean" ? 3 : 2 }];
        });
        const edge = ports[0];
        return exits.length
          ? exits
          : [
              {
                id,
                edge: ports.length === 1 ? (edge + 3) % 6 : undefined,
                rank,
                priority:
                  tile.terrain === "lake" ? 1 : ports.length <= 1 ? 0 : -1,
              },
            ];
      })
      .sort(
        (a, b) =>
          b.priority - a.priority ||
          b.rank - a.rank ||
          a.id.localeCompare(b.id),
      )[0];
    const route = [drain.id];
    const routed = new Set(route);
    if (drain.edge !== undefined) direction.set(drain.id, drain.edge);
    for (const id of route) {
      const { tile, ports } = waterways.get(id)!;
      for (const edge of ports) {
        const next = key(nextAt(tile, edge));
        if (!waterways.has(next) || routed.has(next)) continue;
        route.push(next);
        routed.add(next);
        direction.set(next, (edge + 3) % 6);
      }
    }
  }
  return direction;
}

/** Use the tangent through the channel bend so the wall crosses both banks. */
export function damBearing(
  tile: TerritoryTileDefinition,
  terrainAt: ReadonlyMap<string, TerrainType>,
  flow: ReadonlyMap<string, number>,
  offMapRiverEdge?: number | null,
) {
  const ports = connectedEdges(tile, terrainAt, offMapRiverEdge);
  const downstream = flow.get(key(tile)) ?? ports[0];
  if (downstream === undefined) return 0;
  const upstream = closestHexEdge(
    ports.filter((port) => port !== downstream),
    (downstream + 3) % 6,
  );
  const [dx, , dz] = tilePosition3D(nextAt(tile, downstream));
  const [ux, , uz] =
    upstream === undefined
      ? tilePosition3D(tile)
      : tilePosition3D(nextAt(tile, upstream));
  // Bearings land on 30-degree steps, keeping shared geometry caches bounded.
  return Math.round(Math.atan2(dx - ux, dz - uz) / (Math.PI / 6));
}
