import type { TerrainType } from "../Types";

// Five visible rings beyond the outermost opening property.
export const STARTING_TERRITORY_BUFFER = 5;

export const HEX_NEIGHBORS = [
  [1, -1],
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
] as const;

/** Rivers can enter a pond without making it part of a larger body of still water. */
export function isSingleLakeTile(
  { q, r, terrain }: { q: number; r: number; terrain: TerrainType },
  terrainAt: (cell: { q: number; r: number }) => TerrainType | undefined,
): boolean {
  return (
    terrain === "lake" &&
    HEX_NEIGHBORS.every(([dq, dr]) => {
      const neighbor = terrainAt({ q: q + dq, r: r + dr });
      return neighbor !== "lake" && neighbor !== "ocean";
    })
  );
}

export function closestHexEdge(edges: readonly number[], preferred: number) {
  const distance = (edge: number) => {
    const difference = Math.abs(edge - preferred);
    return Math.min(difference, HEX_NEIGHBORS.length - difference);
  };
  return edges.reduce<number | undefined>(
    (best, edge) =>
      best === undefined || distance(edge) < distance(best) ? edge : best,
    undefined,
  );
}

/** Fade up to two rings from the player's property, with a cap for distant land. */
export function territoryFade(owned: readonly { q: number; r: number }[]) {
  const key = (q: number, r: number) => `${q},${r}`;
  const nearest = new Map<string, 0 | 1 | 2>();
  for (const { q, r } of owned)
    for (let dq = -2; dq <= 2; dq++)
      for (let dr = Math.max(-2, -dq - 2); dr <= Math.min(2, -dq + 2); dr++) {
        const coordinate = key(q + dq, r + dr);
        const distance = Math.max(
          Math.abs(dq),
          Math.abs(dr),
          Math.abs(dq + dr),
        ) as 0 | 1 | 2;
        if (distance < (nearest.get(coordinate) ?? 3))
          nearest.set(coordinate, distance);
      }
  return ({ q, r }: { q: number; r: number }): 0 | 1 | 2 | 3 =>
    nearest.get(key(q, r)) ?? 3;
}

/** Shore openings use the same edge on both tiles. At a map edge a river
 * continues across an exposed edge. */
export function waterPorts(
  tile: { q: number; r: number; terrain: string; waterMask?: number },
  terrainAt: ReadonlyMap<string, string>,
  offMapRiverEdge?: number | null,
): number[] {
  const neighbors = HEX_NEIGHBORS.map(([dq, dr]) =>
    terrainAt.get(`${tile.q + dq},${tile.r + dr}`),
  );
  const edges = (matches: (terrain: string | undefined) => boolean) =>
    neighbors.flatMap((terrain, index) => (matches(terrain) ? [index] : []));
  if (tile.waterMask !== undefined) {
    const { waterMask } = tile;
    return neighbors.flatMap((terrain, edge) => {
      if ((waterMask & (1 << edge)) === 0) return [];
      if (tile.terrain === "lake")
        return terrain === "river" || terrain === "ocean" ? [edge] : [];
      return terrain === undefined ||
        terrain === "river" ||
        terrain === "lake" ||
        terrain === "ocean"
        ? [edge]
        : [];
    });
  }
  const rivers = edges((terrain) => terrain === "river");
  if (tile.terrain === "lake") return rivers;

  const lakes = edges((terrain) => terrain === "lake");
  const coast = edges((terrain) => terrain === "ocean");
  const opposite = ((rivers[0] ?? 3) + 3) % HEX_NEIGHBORS.length;
  const mouth = closestHexEdge(coast, opposite);
  const ports = [...rivers, ...lakes, ...(mouth === undefined ? [] : [mouth])];
  if (offMapRiverEdge != null) ports.push(offMapRiverEdge);
  else if (
    offMapRiverEdge === undefined &&
    ports.length === 1 &&
    !lakes.length &&
    mouth === undefined
  ) {
    const exit = closestHexEdge(
      edges((terrain) => terrain === undefined),
      opposite,
    );
    if (exit !== undefined) ports.push(exit);
  }
  return ports.sort((a, b) => a - b);
}
