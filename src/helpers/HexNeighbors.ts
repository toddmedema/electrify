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
