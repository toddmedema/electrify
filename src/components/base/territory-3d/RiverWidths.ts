import type { RegionalProjection } from "../../../data/RegionalProjection";
import { wrapLongitude } from "../../../data/RegionalProjection";
import { HEX_NEIGHBORS } from "../../../helpers/HexNeighbors";
import type { HexCoordinate } from "../../../data/RegionalGeography";
import { GROUND_HEX_CORNERS } from "./Projection";

export type RiverSurvey = ReadonlyMap<string, Uint8Array>;

// Byte ranges reference the original buffer. Decode only degree squares
// crossed by a rendered port, including the two sides of the antimeridian.
export function readRiverSurvey(buffer: ArrayBuffer): RiverSurvey {
  const view = new DataView(buffer);
  const buckets = new Map<string, Uint8Array>();
  for (let offset = 0; offset < view.byteLength;) {
    const key = view.getInt16(offset, true) + "," + view.getInt8(offset + 2);
    const size = view.getUint16(offset + 3, true);
    offset += 5;
    const data = new Uint8Array(buffer, offset, size);
    for (let i = 0; i < size;) {
      const count = data[i++] >> 2;
      i += 2 * count;
      if (count < 2 || i > size) throw new Error("Invalid river width survey");
    }
    buckets.set(key, data);
    offset += size;
  }
  return buckets;
}

// Project the actual face onto the source layer. Nearby parallel channels
// cannot donate a width without crossing this same face.
export function riverClass(
  survey: RiverSurvey,
  projection: RegionalProjection,
  cell: HexCoordinate,
  edge: number,
) {
  const corner = (index: number) => {
    const [x, z] = GROUND_HEX_CORNERS[index];
    const r = (z * 2) / Math.sqrt(3);
    return projection.coordinates({ q: cell.q + x - r / 2, r: cell.r + r });
  };
  const a = corner(edge),
    b = corner((edge + 1) % 6);
  const dx = wrapLongitude(b.long - a.long),
    dy = b.lat - a.lat;
  let result = 1;
  for (
    let x = Math.floor(a.long + Math.min(0, dx));
    x <= Math.floor(a.long + Math.max(0, dx));
    x++
  ) {
    for (
      let y = Math.floor(Math.min(a.lat, b.lat));
      y <= Math.floor(Math.max(a.lat, b.lat));
      y++
    ) {
      const data = survey.get(wrapLongitude(x) + "," + y);
      if (!data) continue;
      for (let i = 0; i < data.length;) {
        const tag = data[i++],
          count = tag >> 2,
          size = tag & 3;
        let u = x + data[i++] / 250 - a.long,
          v = y + data[i++] / 250 - a.lat;
        for (let j = 1; j < count; j++) {
          const p = x + data[i++] / 250 - a.long,
            h = y + data[i++] / 250 - a.lat;
          if ((dx * v - dy * u) * (dx * h - dy * p) <= 0) {
            const side = u * h - v * p;
            if (side * (side + dx * (v - h) + dy * (p - u)) <= 0) {
              if (!size) return 0;
              result = Math.max(result, size);
            }
          }
          u = p;
          v = h;
        }
      }
    }
  }
  return result;
}

type WaterTile = HexCoordinate & { terrain: string; waterMask?: number };
const key = ({ q, r }: HexCoordinate) => q + "," + r;

// Always query the same side of the face, even at degree boundaries.
function crossing(
  survey: RiverSurvey,
  projection: RegionalProjection,
  tile: HexCoordinate,
  edge: number,
) {
  const [dq, dr] = HEX_NEIGHBORS[edge];
  return riverClass(
    survey,
    projection,
    edge < 3 ? tile : { q: tile.q + dq, r: tile.r + dr },
    edge % 3,
  );
}

/** Only bridge one missed face of a broad trunk. Require a measured
 * continuation on both sides and reject any competing narrow branch.
 * Do not propagate interpolated widths into the next gap. */
function continuesBroad(
  survey: RiverSurvey,
  projection: RegionalProjection,
  tile: WaterTile,
  exclude: number,
) {
  const rest = (tile.waterMask ?? 0) & ~(1 << exclude);
  if (!rest) return false;
  for (let i = 0; i < 6; i++)
    if (rest & (1 << i) && crossing(survey, projection, tile, i) !== 0)
      return false;
  return true;
}

export function portWidths(
  tile: WaterTile,
  ports: readonly number[],
  tiles: ReadonlyMap<string, WaterTile>,
  survey?: RiverSurvey,
  projection?: RegionalProjection,
) {
  let widths = 0;
  for (const edge of ports) {
    const [dq, dr] = HEX_NEIGHBORS[edge];
    const other = tiles.get(key({ q: tile.q + dq, r: tile.r + dr }));
    // Flare to the original basin opening at a lake. Its shoreline and
    // waterfront lots depend on that cross section. Preserve marine passages.
    if (
      tile.terrain === "lake" ||
      other?.terrain === "lake" ||
      (tile.terrain !== "river" && other?.terrain !== "river")
    )
      continue;
    let size = 1;
    if (survey && projection) {
      size = crossing(survey, projection, tile, edge);
      if (
        size === 1 &&
        tile.terrain === "river" &&
        other?.terrain === "river" &&
        continuesBroad(survey, projection, tile, edge) &&
        continuesBroad(survey, projection, other, (edge + 3) % 6)
      )
        size = 0;
    }
    widths |= size << (2 * edge);
  }
  return widths;
}

export function riverChannels<T extends WaterTile>(tiles:readonly T[], survey?:RiverSurvey, projection?:RegionalProjection){
 return new Map(tiles.map(t=>[key(t),{...t,bends:undefined as number[]|undefined}]))
}
