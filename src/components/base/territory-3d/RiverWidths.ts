import type { RegionalProjection } from "../../../data/RegionalProjection";
import { wrapLongitude } from "../../../data/RegionalProjection";
import { HEX_NEIGHBORS } from "../../../helpers/HexNeighbors";
import type { HexCoordinate } from "../../../data/RegionalGeography";
import { GROUND_HEX_CORNERS } from "./Projection";

type Link = { id: string; mask: number };
type Traversals = Record<string, number[]>;
export interface RiverSurvey {
  buckets: ReadonlyMap<string, Uint8Array>;
  links: ReadonlyMap<string, Link[][]>;
  courses: ReadonlyMap<string, Traversals>;
}

// Byte ranges reference the original buffer. Decode only degree squares
// crossed by a rendered port, including the two sides of the antimeridian.
export function readRiverSurvey(buffer: ArrayBuffer): RiverSurvey {
  const view = new DataView(buffer);
  const links = new Map<string, Link[][]>();
  const courses = new Map<string, Traversals>();
  const buckets = new Map<string, Uint8Array>();
  for (let offset = 0; offset < view.byteLength;) {
    const longitude = view.getInt16(offset, true);
    if (longitude === -181 || longitude === -182) {
      // Catalog projection center in microdegrees, then q, r and the
      // ordered survey's face pairs for each candidate tile.
      const center =
        view.getInt32(offset + 2, true) + "," + view.getInt32(offset + 6, true);
      const paths: Traversals = {};
      const count = view.getUint16(offset + 10, true);
      offset += 12;
      if (longitude === -182) {
        const routes: Link[][] = [];
        for (let i = 0; i < count; i++) {
          const length = view.getUint8(offset++);
          if (length < 2 || length > 4) throw new Error("Invalid river route");
          const route: Link[] = [];
          let last: HexCoordinate | undefined;
          for (let j = 0; j < length; j++) {
            const q = view.getInt8(offset++),
              r = view.getInt8(offset++);
            const link = { id: q + "," + r, mask: 0 };
            if (last) {
              const { q: x, r: y } = last;
              const edge = HEX_NEIGHBORS.findIndex(
                ([dq, dr]) => x + dq === q && y + dr === r,
              );
              if (edge < 0 || route.some((t) => t.id === link.id))
                throw new Error("Invalid river route");
              route[j - 1].mask |= 1 << edge;
              link.mask = 1 << ((edge + 3) % 6);
            }
            route.push(link);
            last = { q, r };
          }
          routes.push(route);
        }
        links.set(center, routes);
        continue;
      }
      for (let i = 0; i < count; i++) {
        const id = view.getInt8(offset++) + "," + view.getInt8(offset++);
        const n = view.getUint8(offset++);
        const pairs = [];
        for (let j = 0; j < n; j++) {
          const pair = view.getUint8(offset++);
          const rest = pair & (pair - 1);
          if (pair > 63 || !rest || rest & (rest - 1))
            throw new Error("Invalid river crossing");
          pairs.push(pair);
        }
        paths[id] = pairs;
      }
      courses.set(center, paths);
      continue;
    }
    const key = longitude + "," + view.getInt8(offset + 2);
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
  if (!buckets.size) throw new Error("Empty river survey");
  return { buckets, courses, links };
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
      const data = survey.buckets.get(wrapLongitude(x) + "," + y);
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

export type RiverChannel = WaterTile & {
  siteKind?: string;
  bends?: number[];
  city?: unknown;
  landmark?: unknown;
  damBankMask?: number;
};

const neighbor = (
  channels: Map<string, RiverChannel>,
  t: WaterTile,
  e: number,
) => {
  const [dq, dr] = HEX_NEIGHBORS[e];
  return channels.get(t.q + dq + "," + (t.r + dr));
};
const editable = (
  t?: RiverChannel,
): t is RiverChannel & { waterMask: number } =>
  t?.terrain === "river" && !!t.waterMask && t.siteKind !== "hydro";

// The survey can visit a tile twice. Treat two disjoint adjacent pairs
// as separate bends, never as a four-way junction.
function separate(mask: number, pairs: number[]) {
  if (
    pairs.length !== 2 ||
    (pairs[0] | pairs[1]) !== mask ||
    pairs[0] & pairs[1]
  )
    return;
  const bends = HEX_NEIGHBORS.flatMap((_, e) =>
    pairs.includes((1 << e) | (1 << ((e + 1) % 6))) ? [e] : [],
  );
  return bends.length === 2 ? bends : undefined;
}

// Three neighboring river cells can outline a tiny triangle rather than
// one winding channel. Keep the route through all three. Prefer removing
// a shortcut between two junctions. Never move a dam mouth.
function simplifyLoops(
  channels: Map<string, RiverChannel>,
  paths: Traversals,
  extra: Map<string, number>,
) {
  const branching = (mask: number) => {
    const rest = mask & (mask - 1);
    return !!(rest & (rest - 1));
  };
  for (const [id, cell] of channels) {
    if (cell.terrain !== "river" || !cell.waterMask) continue;
    // Only the westernmost cell visits a triangle, in either orientation.
    for (const e of [0, 1]) {
      const a = channels.get(id)!;
      if ((a.waterMask! & (3 << e)) !== 3 << e) continue;
      const b = neighbor(channels, a, e),
        c = neighbor(channels, a, e + 1);
      if (
        b?.terrain !== "river" ||
        c?.terrain !== "river" ||
        (a.bends && !a.bends.includes(e)) ||
        (b.bends && !b.bends.includes(e + 2)) ||
        (c.bends && !c.bends.includes(e + 4)) ||
        !(b.waterMask! & (1 << (e + 2)))
      )
        continue;
      const sides: [RiverChannel, RiverChannel, number][] = [
        [a, b, e],
        [b, c, e + 2],
        [a, c, e + 1],
      ];
      const allowed = sides.filter(
        ([x, y]) => editable(x) && editable(y) && !x.bends && !y.bends,
      );
      if (!allowed.length) continue;
      // Avoid new dead ends. Use survey evidence to break remaining ties.
      // For equal branching discard an added link before an original one.
      const score = ([x, y, i]: (typeof sides)[number]) => {
        const supported = (t: RiverChannel, e: number) =>
          paths[key(t)]?.some((pair) => pair & (1 << e));
        return [
          Number(branching(x.waterMask!)) + Number(branching(y.waterMask!)),
          -Number(!!supported(x, i)) - Number(!!supported(y, (i + 3) % 6)),
          Number(!!((extra.get(key(x)) ?? 0) & (1 << i))),
        ];
      };
      const [x, y, edge] = allowed.sort((u, v) => {
        const a = score(u),
          b = score(v);
        return b[0] - a[0] || b[2] - a[2] || b[1] - a[1];
      })[0];
      const close = (t: RiverChannel, i: number) =>
        channels.set(key(t), { ...t, waterMask: t.waterMask! & ~(1 << i) });
      close(x, edge);
      close(y, (edge + 3) % 6);
    }
  }
}

// Apply a traced gap atomically. A board may crop the path, reserve a
// parcel, or already have a competing channel. Never move a dam or its banks.
function joinGaps(
  tiles: readonly RiverChannel[],
  channels: Map<string, RiverChannel>,
  routes: Link[][],
) {
  const board = new Map(tiles.map((t) => [key(t), t]));
  // Never shortcut an existing meander. Treat split cells as connected
  // here so that an ambiguous shortcut is rejected conservatively.
  function connected(from: string, to: string) {
    const visit = new Set([channels.get(from)!]);
    for (const t of visit) {
      if (key(t) === to) return true;
      for (const e of HEX_NEIGHBORS.keys()) {
        if (!((t.waterMask ?? 0) & (1 << e))) continue;
        const next = neighbor(channels, t, e);
        if (next?.terrain === "river") visit.add(next);
      }
    }
    return false;
  }
  for (const route of routes) {
    let source = false;
    const additions: RiverChannel[] = [];
    for (const [i, { id, mask }] of route.entries()) {
      const t = channels.get(id) ?? board.get(id);
      if (!t) break;
      if (i === 0 || i === route.length - 1) {
        const old = t.waterMask;
        if (
          t.terrain !== "river" ||
          !old ||
          t.bends ||
          old & mask ||
          (t.damBankMask ?? 0) & mask
        )
          break;
        const rest = old & (old - 1);
        if (!rest) source = true;
        else if (t.siteKind === "hydro" || rest & (rest - 1)) break;
      } else if (
        (t.terrain !== "forest" && t.terrain !== "plains") ||
        t.city ||
        t.landmark ||
        (t.siteKind && t.siteKind !== "general")
      )
        break;
      additions.push({
        ...t,
        terrain: "river",
        waterMask: (t.waterMask ?? 0) | mask,
      });
    }
    if (
      source &&
      additions.length === route.length &&
      !connected(route[0].id, route[route.length - 1].id)
    )
      for (const t of additions) channels.set(key(t), t);
  }
}

/** Use surveyed courses only on the grid they were traced against.
 * Never change the physical board, dam sites or saved drainage. */
export function riverChannels(
  tiles: readonly RiverChannel[],
  survey?: RiverSurvey,
  projection?: RegionalProjection,
) {
  const channels = new Map<string, RiverChannel>();
  // Neighboring loops can share an edge. Give both seats and every
  // camera a stable order, independent of which tiles were visible first.
  for (const t of tiles
    .filter((t) => t.waterMask !== undefined)
    .sort((a, b) => a.q - b.q || a.r - b.r))
    channels.set(key(t), t);
  if (!projection) return channels;
  const center = projection.coordinates({ q: 0, r: 0 });
  const region =
    Math.round(center.lat * 1e6) + "," + Math.round(center.long * 1e6);
  const atlas = projection.tileKm === 10 ? survey : undefined;
  const paths: Traversals = atlas?.courses.get(region) ?? {};

  const extra = new Map<string, number>();
  const add = (t: RiverChannel, bit: number) =>
    extra.set(key(t), (extra.get(key(t)) ?? 0) | bit);
  for (const t of channels.values()) {
    if (!editable(t) || t.waterMask & (t.waterMask - 1)) continue;
    for (const pair of paths[key(t)] ?? []) {
      if (!(pair & t.waterMask)) continue;
      const bit = pair ^ t.waterMask,
        e = Math.log2(bit);
      const other = neighbor(channels, t, e);
      if (!editable(other)) continue;
      add(t, bit);
      add(other, 1 << ((e + 3) % 6));
    }
  }
  // Evaluate both ends against the simultaneous proposals. A path
  // continuing solely into absent faces belongs to a different reach.
  for (const [id, bits] of extra) {
    const t = channels.get(id)!;
    const mask = t.waterMask! | bits;
    for (const e of HEX_NEIGHBORS.keys()) {
      if (!(bits & (1 << e))) continue;
      const through = paths[key(t)]?.filter((pair) => pair & (1 << e));
      if (through?.length && !through.some((pair) => (mask & pair) === pair)) {
        const other = neighbor(channels, t, e)!;
        extra.set(id, extra.get(id)! & ~(1 << e));
        extra.set(key(other), extra.get(key(other))! & ~(1 << ((e + 3) % 6)));
      }
    }
  }
  for (const [id, t] of channels) {
    if (!editable(t)) continue;
    const mask = t.waterMask | (extra.get(id) ?? 0);
    const bends = separate(mask, paths[id] ?? []);
    if (bends || mask !== t.waterMask)
      channels.set(id, { ...t, waterMask: mask, bends });
  }
  simplifyLoops(channels, paths, extra);
  const routes = atlas?.links.get(region);
  if (routes) joinGaps(tiles, channels, routes);
  return channels;
}

export function regionalCourse(
  channel: RiverChannel,
  ports: readonly number[],
) {
  if (channel.terrain !== "river") return;
  if (ports.length === 1) return "source" as const;
  if (ports.length === 4) return channel.bends;
  if (ports.length === 2) {
    const corner = ports.find((e) => ports.includes((e + 1) % 6));
    if (corner !== undefined) return [corner];
  }
  return;
}
