import { regionalGroundClimate } from "../data/RegionalGeography";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import type { LocationType, TerrainType } from "../Types";
import { HEX_NEIGHBORS, waterPorts } from "./HexNeighbors";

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

type WaterTile = {
  tile: TerritoryTileDefinition;
  offMapRiverEdge?: number | null;
};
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
          terrainAt.get(key(nextAt(tile, edge))) === "lake" &&
          (tile.waterMask === undefined || (tile.waterMask & (1 << edge)) !== 0)
            ? [edge]
            : [],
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
      return [key(tile), { tile, ports }];
    }),
  );
  // Surveyed masks can close one side of a neighboring basin.
  for (const entry of waterways.values()) {
    entry.ports = entry.ports.filter((edge) => {
      const next = waterways.get(key(nextAt(entry.tile, edge)));
      return !next || next.ports.includes((edge + 3) % 6);
    });
  }
  const direction = new Map<string, number>();
  const stepsToOutlet = new Map<string, number>();
  const visited = new Set<string>();
  const [dq, dr] = downstream ?? [1, 1];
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
        const rank = (tile.q + tile.r / 2) * (dq + dr / 2) + tile.r * dr * 0.75;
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
    stepsToOutlet.set(drain.id, 0);
    const routed = new Set(route);
    if (drain.edge !== undefined) direction.set(drain.id, drain.edge);
    for (const id of route) {
      const { tile, ports } = waterways.get(id)!;
      for (const edge of ports) {
        const next = key(nextAt(tile, edge));
        if (!waterways.has(next) || routed.has(next)) continue;
        route.push(next);
        routed.add(next);
        stepsToOutlet.set(next, stepsToOutlet.get(id)! + 1);
        direction.set(next, (edge + 3) % 6);
      }
    }
  }
  const upstreamWater = new Map<string, string[]>();
  for (const { tile } of waterways.values()) {
    const id = key(tile);
    const edge = direction.get(id);
    if (edge === undefined) continue;
    const receiver = key(nextAt(tile, edge));
    // An off-map outlet has no receiving tile in this drainage tree.
    if ((stepsToOutlet.get(receiver) ?? Infinity) >= stepsToOutlet.get(id)!)
      continue;
    const inputs = upstreamWater.get(receiver);
    if (inputs) inputs.push(id);
    else upstreamWater.set(receiver, [id]);
  }
  return { direction, stepsToOutlet, upstreamWater };
}

export function waterwayOutlet(
  tile: TerritoryTileDefinition,
  terrainAt: ReadonlyMap<string, TerrainType>,
  flow: ReadonlyMap<string, number>,
  offMapRiverEdge?: number | null,
) {
  return (
    tile.damOutlet ??
    flow.get(key(tile)) ??
    connectedEdges(tile, terrainAt, offMapRiverEdge)[0] ??
    0
  );
}

/** Join both abutments to shore. Prefer dry neighbors, then extend the closest
 * shoreline over open water that is outside the dam's upstream basin. */
export function bankDamSites<T extends TerritoryTileDefinition>(
  tiles: readonly T[],
  damSite: (tile: T) => boolean,
  downstream?: readonly [number, number],
  offMapEdges: ReadonlyMap<T["id"], number | null> = new Map(),
  occupied: (tile: T) => boolean = () => false,
): T[] {
  const sites = tiles.filter((tile) => freshWater(tile) && damSite(tile));
  if (!sites.length) return [...tiles];
  const terrainAt = new Map(tiles.map((tile) => [key(tile), tile.terrain]));
  const byPosition = new Map(tiles.map((tile) => [key(tile), tile]));
  const views = tiles.map((tile) => ({
    tile,
    offMapRiverEdge: offMapEdges.get(tile.id),
  }));
  const { direction, stepsToOutlet } = waterwayFlow(
    tiles,
    terrainAt,
    views,
    downstream,
  );
  const dams = new Set(sites.map(key));
  const layouts = new Map<string, { damOutlet: number; damBankMask: number }>();
  const landBanks = new Set<string>();
  const offMap = new Set<string>();
  const closed = new Map<string, number>();
  const narrowed = new Map<string, number>();
  const mark = (edges: Map<string, number>, id: string, edge: number) =>
    edges.set(id, (edges.get(id) ?? 0) | (1 << edge));
  for (const tile of sites) {
    const id = key(tile);
    const preferred = waterwayOutlet(
      tile,
      terrainAt,
      direction,
      offMapEdges.get(tile.id),
    );
    const bankCost = (edge: number) => {
      const position = nextAt(tile, edge);
      const neighborId = key(position);
      const neighbor = byPosition.get(neighborId);
      if (!neighbor) return 3;
      if (
        landBanks.has(neighborId) ||
        (!freshWater(neighbor) && neighbor.terrain !== "ocean")
      )
        return 0;
      if (neighbor.city || dams.has(neighborId) || (neighbor.maxPeakW ?? 0) > 0)
        return 3;
      // The American River and other channels keep their channel and supply
      // a dry shoulder beside the narrow opening.
      if (neighbor.terrain === "river") return 1;
      let current = neighborId;
      let cell = neighbor;
      while (current !== id) {
        const flow = direction.get(current);
        if (flow === undefined) break;
        const next = key(nextAt(cell, flow));
        if (
          (stepsToOutlet.get(next) ?? Infinity) >=
          (stepsToOutlet.get(current) ?? 0)
        )
          break;
        cell = byPosition.get(next)!;
        current = next;
      }
      return current === id ? 2 : 1;
    };
    const banksAt = (outlet: number) =>
      [-1, 1].map((side) => {
        const near = (outlet + side + 6) % 6;
        const far = (outlet + 2 * side + 6) % 6;
        const nearCost = bankCost(near);
        const farCost = bankCost(far);
        return nearCost <= farCost
          ? { edge: near, cost: nearCost }
          : { edge: far, cost: farCost };
      });
    const fits = (banks: ReturnType<typeof banksAt>) =>
      banks.every(({ cost }) => cost < 2);
    const outlet =
      [0, -1, 1, -2, 2, 3]
        .map((turn) => (preferred + turn + 6) % 6)
        .find((edge) => fits(banksAt(edge))) ?? preferred;
    const banks = banksAt(outlet);
    if (!occupied(tile) && banks.some(({ cost }) => cost >= 2)) {
      offMap.add(id);
      continue;
    }
    let damBankMask = 0;
    for (const { edge, cost } of banks) {
      const neighborId = key(nextAt(tile, edge));
      const reverse = (edge + 3) % 6;
      const neighbor = byPosition.get(neighborId);
      damBankMask |= 1 << edge;
      if (cost === 1 && neighbor?.terrain !== "river")
        landBanks.add(neighborId);
      const port = connectedEdges(
        tile,
        terrainAt,
        offMapEdges.get(tile.id),
      ).includes(edge);
      const edges =
        port && (cost >= 2 || neighbor?.terrain === "river")
          ? narrowed
          : closed;
      mark(edges, id, edge);
      if (neighbor && freshWater(neighbor)) mark(edges, neighborId, reverse);
    }
    layouts.set(id, { damOutlet: outlet, damBankMask });
  }
  return tiles.map((tile) => {
    const id = key(tile);
    if (offMap.has(id)) {
      const { hydroSiteId: _hydroSiteId, ...openWater } = tile;
      return { ...openWater, siteKind: "general", maxPeakW: 0 } as T;
    }
    if (landBanks.has(id)) {
      const {
        waterMask: _waterMask,
        singleLake: _singleLake,
        bankedWater: _bankedWater,
        passageOnly: _passageOnly,
        seasonalLake: _seasonalLake,
        ...bank
      } = tile;
      return { ...bank, terrain: "plains", siteKind: "general" } as T;
    }
    const layout = layouts.get(id);
    const dry = closed.get(id);
    const narrowWaterMask = (narrowed.get(id) ?? 0) & ~(dry ?? 0);
    if (!layout && dry === undefined && !narrowWaterMask) return tile;
    const originalMask =
      tile.waterMask ??
      connectedEdges(tile, terrainAt, offMapEdges.get(tile.id)).reduce(
        (mask, edge) => mask | (1 << edge),
        0,
      );
    return {
      ...tile,
      ...layout,
      ...(dry !== undefined && { waterMask: originalMask & ~dry }),
      ...(narrowWaterMask && { narrowWaterMask }),
    };
  });
}
