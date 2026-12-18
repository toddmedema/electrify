import { HEX_NEIGHBORS } from "../../helpers/HexNeighbors";

/** Shared board projection for the scene and its HTML and SVG overlays. */
export const HEX_WIDTH = 128;
export const HEX_HEIGHT = HEX_WIDTH * 0.72;
export { HEX_NEIGHBORS, waterPorts } from "../../helpers/HexNeighbors";
export interface HexPosition {
  id: string;
  q: number;
  r: number;
}
export interface MapPoint {
  x: number;
  y: number;
}
export const hexCenter = ({
  q,
  r,
}: Pick<HexPosition, "q" | "r">): MapPoint => ({
  x: HEX_WIDTH * q + (HEX_WIDTH / 2) * r,
  y: ((3 * HEX_HEIGHT) / 4) * r,
});
export const groundAnchor = (tile: HexPosition): MapPoint => {
  const center = hexCenter(tile);
  return { x: center.x, y: center.y + (115 * HEX_HEIGHT) / 500 };
};
export const foregroundOrigin = (tile: HexPosition): MapPoint => {
  const ground = groundAnchor(tile);
  return {
    x: ground.x - HEX_WIDTH / 2,
    y: ground.y - (365 * HEX_WIDTH) / 500,
  };
};
export const hexFacePath = [
  `M0 ${-HEX_HEIGHT / 2}`,
  `L${HEX_WIDTH / 2} ${-HEX_HEIGHT / 4}`,
  `V${HEX_HEIGHT / 4}`,
  `L0 ${HEX_HEIGHT / 2}`,
  `L${-HEX_WIDTH / 2} ${HEX_HEIGHT / 4}`,
  `V${-HEX_HEIGHT / 4}Z`,
].join(" ");

// The feather is an erode-then-blur ramp measured in world units. Eroding by the
// same radius the blur spreads pulls the whole 50% crossing inside the footprint,
// so the void around the board - including the notches between tiles - stays clean
// instead of catching the blur tails of two neighboring edges at a concave corner.
const FOOTPRINT_FEATHER_SIGMA = 9;

/**
 * The board's exact tile footprint as an SVG mask image, in the same world units
 * as the tile art, so overlays can be clipped to the tiles instead of the
 * rectangle around them. Each tile contributes one hex face subpath; the erode and
 * blur shape the edge and the alpha transfer keeps the fade on the tiles, leaving
 * nothing on the void around the board.
 */
export function tileFootprintMask(
  tiles: readonly Pick<HexPosition, "q" | "r">[],
  box: { left: number; top: number; right: number; bottom: number },
): string {
  const faces = tiles
    .map((tile) => {
      const { x, y } = hexCenter(tile);
      return `M${x} ${y - HEX_HEIGHT / 2}L${x + HEX_WIDTH / 2} ${y - HEX_HEIGHT / 4}V${y + HEX_HEIGHT / 4}L${x} ${y + HEX_HEIGHT / 2}L${x - HEX_WIDTH / 2} ${y + HEX_HEIGHT / 4}V${y - HEX_HEIGHT / 4}Z`;
    })
    .join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.left} ${box.top} ${box.right - box.left} ${box.bottom - box.top}">` +
    `<filter id="fe"><feMorphology operator="erode" radius="${FOOTPRINT_FEATHER_SIGMA}"/>` +
    `<feGaussianBlur stdDeviation="${FOOTPRINT_FEATHER_SIGMA}"/>` +
    `<feComponentTransfer><feFuncA type="linear" slope="2" intercept="-1"/></feComponentTransfer></filter>` +
    `<path filter="url(#fe)" fill="#fff" d="${faces}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
const key = ({ q, r }: Pick<HexPosition, "q" | "r">) => `${q},${r}`;

/** The board hex whose center sits closest to a map point, for a center-anchored hover. */
export function hexNearestTo(
  point: MapPoint,
  tiles: readonly Pick<HexPosition, "q" | "r">[],
): Pick<HexPosition, "q" | "r"> | undefined {
  let best: Pick<HexPosition, "q" | "r"> | undefined;
  let bestDistance = Infinity;
  for (const tile of tiles) {
    const center = hexCenter(tile);
    const dx = center.x - point.x;
    const dy = center.y - point.y;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = tile;
    }
  }
  return best;
}

/**
 * One board hex stepped toward a screen-space direction. The step only lands on
 * coordinates the board actually has, and refuses to point across a gap wider than
 * the hex's own bearing, so the hover stops at board edges and holes.
 */
export function hexStepToward(
  from: Pick<HexPosition, "q" | "r">,
  board: ReadonlySet<string>,
  direction: MapPoint,
): Pick<HexPosition, "q" | "r"> | undefined {
  let best: Pick<HexPosition, "q" | "r"> | undefined;
  // cos(60°): a direction pointing across a board gap, not along a hex bearing, stays put.
  let bestAlignment = 0.5;
  for (const [dq, dr] of HEX_NEIGHBORS) {
    const q = from.q + dq;
    const r = from.r + dr;
    if (!board.has(key({ q, r }))) continue;
    const vector = hexCenter({ q: dq, r: dr });
    const alignment =
      (vector.x * direction.x + vector.y * direction.y) /
      Math.hypot(vector.x, vector.y);
    if (alignment > bestAlignment) {
      bestAlignment = alignment;
      best = { q, r };
    }
  }
  return best;
}

export interface HexWire<Id extends string = string> {
  id: string;
  from: Id;
  to: Id;
  kind: "overhead" | "submerged";
}
/** One visual link per adjacency: suspended conductors on land, buried cables across open water. */
export function hexWires<T extends HexPosition>(
  tiles: readonly T[],
  developed: (tile: T) => boolean,
  connected: (a: T, b: T) => boolean = () => true,
  submerged: (tile: T) => boolean = () => false,
): HexWire<T["id"]>[] {
  const indexed = new Map(
    tiles.filter(developed).map((tile) => [key(tile), tile]),
  );
  return [...indexed.values()]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((tile) =>
      HEX_NEIGHBORS.flatMap(([dq, dr]) => {
        const other = indexed.get(key({ q: tile.q + dq, r: tile.r + dr }));
        if (!other || tile.id >= other.id || !connected(tile, other)) return [];
        return [
          {
            id: `${tile.id}|${other.id}`,
            from: tile.id,
            to: other.id,
            kind:
              submerged(tile) || submerged(other) ? "submerged" : "overhead",
          },
        ];
      }),
    );
}
