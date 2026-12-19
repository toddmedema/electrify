import { HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import { regionalHexes, type HexCoordinate } from "./RegionalGeography";
import {
  type GeographicPoint,
  type RegionalProjection,
  nearestRegionalHex,
  wrapLongitude,
} from "./RegionalProjection";
import {
  physicalSharedWater,
  waterBucketReader,
  type PhysicalWaterAtlas,
} from "./PhysicalSoloWaterAsset";
import { worldLandmass } from "./MultiplayerRegions";

type Point = readonly [long: number, lat: number];
type Shore = readonly Point[][];
type Lake = { id: number; shore: Shore; seasonalLake?: true; charted?: true };
export type Reach = { id: number; kind: number; line: Point[] };
type WaterTerrain = "ocean" | "lake" | "river";
type WaterAtlas = PhysicalWaterAtlas;
const RESTRICTED_RIVER = 16;
export type PhysicalWaterSample = {
  terrain?: WaterTerrain;
  mask: number;
  passageOnly?: true;
  seasonalLake?: true;
};
export type ProjectedWaterRefinement = {
  cell: HexCoordinate;
  terrain?: WaterTerrain;
  passageOnly?: true;
  replaceFaces: boolean;
  mask: number;
};
export type LocalWaterCoverage = {
  sample(point: GeographicPoint): PhysicalWaterSample | undefined;
  reaches: Reach[];
  refinements?: readonly ProjectedWaterRefinement[];
};

interface WaterBucket {
  land: number;
  shores: Shore[];
  smallIslands: Point[];
  seas: Shore[];
  freshwaterExtents: Shore[];
  observedLand: Shore[];
  mouths: { id: number; point: Point }[];
  barriers: { id: number; point: Point }[];
  junctions: { point: Point; reaches: number[] }[];
  lakes: Lake[];
  reaches: Reach[];
}

interface WaterCell extends HexCoordinate, PhysicalWaterSample {
  lake?: number;
  links: Map<number, number>;
  freshLinks?: Map<number, number>;
  junctions?: number[][];
}

const decodedAtlases = new WeakMap<WaterAtlas, Map<string, WaterBucket>>();
const positionKey = ({ q, r }: HexCoordinate) => `${q}:${r}`;

function bucketKey(long: number, lat: number) {
  return `${Math.floor(long)},${Math.floor(lat)}`;
}

function atlasBuckets(source: WaterAtlas) {
  let cachedAtlas = decodedAtlases.get(source);
  if (!cachedAtlas) {
    cachedAtlas = new Map();
    decodedAtlases.set(source, cachedAtlas);
  }
  const decoded = cachedAtlas;
  return function bucketAt(key: string) {
    const packed = source.buckets[key];
    if (!packed) return undefined;
    const cached = decoded.get(key);
    if (cached) return cached;
    const [x, y] = key.split(",").map(Number);
    const { land, next, uint } = waterBucketReader(packed);
    const delta = () => {
      const value = uint();
      return (value & 1) === 0 ? value / 2 : -(value + 1) / 2;
    };
    const path = (): Point[] => {
      let lon = x * source.scale;
      let lat = y * source.scale;
      return Array.from({ length: uint() }, () => {
        lon += delta();
        lat += delta();
        return [lon / source.scale, lat / source.scale];
      });
    };
    const bucket: WaterBucket = {
      land,
      shores: [],
      smallIslands: [],
      seas: [],
      freshwaterExtents: [],
      observedLand: [],
      mouths: [],
      barriers: [],
      junctions: [],
      lakes: [],
      reaches: [],
    };
    for (let record = next(); record; record = next()) {
      if (record.reachCount !== undefined) {
        const reaches = Array.from({ length: record.reachCount }, uint);
        const point = [
          x + delta() / source.scale,
          y + delta() / source.scale,
        ] as const;
        bucket.junctions.push({ point, reaches });
        continue;
      }
      const { kind, id, rings } = record;
      if (rings) {
        const shore = Array.from({ length: rings }, path);
        if (kind === 0) bucket.shores.push(shore);
        else if (kind === 8) bucket.seas.push(shore);
        else if (kind === 11) bucket.freshwaterExtents.push(shore);
        else if (kind === 12) bucket.observedLand.push(shore);
        else
          bucket.lakes.push({
            id,
            shore,
            ...(kind === 9 ? { seasonalLake: true } : {}),
            ...(kind === 14 ? { charted: true } : {}),
          });
      } else if (kind === 6) {
        bucket.smallIslands.push(...path());
      } else if (kind === 13 || kind === 15) {
        const markers = kind === 13 ? bucket.mouths : bucket.barriers;
        for (const point of path()) markers.push({ id, point });
      } else {
        bucket.reaches.push({ id, kind, line: path() });
      }
    }
    decoded.set(key, bucket);
    return bucket;
  };
}

function insideRing(ring: readonly Point[], { long, lat }: GeographicPoint) {
  let inside = false;
  for (let i = 0, last = ring.length - 1; i < ring.length; last = i++) {
    const [ax, ay] = ring[last];
    const [bx, by] = ring[i];
    const previousAbove = ay > lat;
    const currentAbove = by > lat;
    if (
      previousAbove !== currentAbove &&
      long < ax + ((bx - ax) * (lat - ay)) / (by - ay)
    )
      inside = !inside;
  }
  return inside;
}

function insideShore([exterior, ...holes]: Shore, p: GeographicPoint) {
  return insideRing(exterior, p) && !holes.some((hole) => insideRing(hole, p));
}

type BucketsAt = ReturnType<typeof atlasBuckets>;

function lakeAt(point: GeographicPoint, bucketAt: BucketsAt) {
  return bucketAt(bucketKey(point.long, point.lat))?.lakes.find(({ shore }) =>
    insideShore(shore, point),
  );
}

function marineAt(point: GeographicPoint, bucketAt: BucketsAt) {
  const bucket = bucketAt(bucketKey(point.long, point.lat));
  if (
    bucket?.freshwaterExtents.some((shore) => insideShore(shore, point)) ||
    bucket?.observedLand.some((shore) => insideShore(shore, point))
  )
    return false;
  if (bucket?.seas.some((shore) => insideShore(shore, point))) return true;
  if (!bucket || bucket.land === 2)
    return worldLandmass(point.lat, point.long) < 0;
  return (
    bucket.land === 0 &&
    !bucket.shores.some((shore) => insideShore(shore, point))
  );
}

function addEdge(cell: HexCoordinate, edge: number): HexCoordinate {
  const [dq, dr] = HEX_NEIGHBORS[edge];
  return { q: cell.q + dq, r: cell.r + dr };
}

function onPath(a: HexCoordinate, b: HexCoordinate, fraction: number) {
  return {
    q: a.q + (b.q - a.q) * fraction,
    r: a.r + (b.r - a.r) * fraction,
  };
}

// In axial units, twice the Cartesian dot product with a unit direction.
function along({ q, r }: HexCoordinate, edge: number) {
  const [dq, dr] = HEX_NEIGHBORS[edge];
  return (2 * q + r) * dq + (q + 2 * r) * dr;
}

function crossing(
  a: HexCoordinate,
  b: HexCoordinate,
  cell: HexCoordinate,
  edge: number,
  approaches: readonly HexCoordinate[],
): HexCoordinate | undefined {
  const plane = along(cell, edge) + 1;
  const start = along(a, edge) - plane;
  const end = along(b, edge) - plane;
  const epsilon = 1e-10;
  if (Math.abs(end) <= epsilon) return undefined;
  if (Math.abs(start) <= epsilon) {
    // A vertex touching the plane does not cross unless the preceding arm
    // (including the continuation in another bucket) is on the other side.
    if (
      !approaches.some((point) => {
        const side = along(point, edge) - plane;
        return Math.abs(side) > epsilon && Math.sign(side) !== Math.sign(end);
      })
    )
      return undefined;
  } else if (Math.sign(start) === Math.sign(end)) {
    return undefined;
  }
  const point =
    Math.abs(start) <= epsilon ? a : onPath(a, b, -start / (end - start));
  // The two adjacent planes bound the length of this face. Half-open corner
  // ownership keeps a reach crossing the same vertex deterministic.
  const before = (edge + 5) % 6;
  const after = (edge + 1) % 6;
  return along(point, before) - along(cell, before) < 1 &&
    along(point, after) - along(cell, after) <= 1
    ? point
    : undefined;
}

const opposite = (edge: number) => (edge + 3) % 6;

const reachEndKey = (id: number, [long, lat]: Point) =>
  `${id}:${long === 180 ? -180 : long},${lat}`;

function reachEndApproaches(
  reaches: readonly Reach[],
  projection: RegionalProjection,
) {
  const endpoints = new Map<string, HexCoordinate[]>();
  for (const reach of reaches) {
    const last = reach.line.length - 1;
    if (last < 1) continue;
    for (const [end, approach] of [
      [0, 1],
      [last, last - 1],
    ]) {
      const key = reachEndKey(reach.id, reach.line[end]);
      const [long, lat] = reach.line[approach];
      const arms = endpoints.get(key) ?? [];
      arms.push(projection.project({ long, lat }));
      endpoints.set(key, arms);
    }
  }
  return endpoints;
}

function addReach(
  reach: Reach,
  projection: RegionalProjection,
  lookup: (cell: HexCoordinate) => WaterCell | undefined,
  radius: number,
  bucketAt: BucketsAt,
  endpoints: ReadonlyMap<string, readonly HexCoordinate[]>,
  local?: LocalWaterCoverage,
) {
  const points = reach.line.map(([long, lat]) =>
    projection.project({ long, lat }),
  );
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const approaches =
      i > 1
        ? [points[i - 2]]
        : (endpoints.get(reachEndKey(reach.id, reach.line[0])) ?? []);
    if (Math.abs(a.q - b.q) > 2 * radius + 4) continue;
    const qMin = Math.max(-radius, Math.floor(Math.min(a.q, b.q)) - 1);
    const qMax = Math.min(radius, Math.ceil(Math.max(a.q, b.q)) + 1);
    const rMin = Math.max(-radius, Math.floor(Math.min(a.r, b.r)) - 1);
    const rMax = Math.min(radius, Math.ceil(Math.max(a.r, b.r)) + 1);
    for (let q = qMin; q <= qMax; q++) {
      for (let r = rMin; r <= rMax; r++) {
        const cell = lookup({ q, r });
        if (!cell) continue;
        for (let edge = 0; edge < 3; edge++) {
          const neighbor = lookup(addEdge(cell, edge));
          if (!neighbor) continue;
          const hit = crossing(a, b, cell, edge, approaches);
          if (!hit) continue;
          const location = projection.coordinates(hit);
          if (
            local &&
            (bucketAt(bucketKey(location.long, location.lat))?.land ?? 2) < 2
          )
            continue;
          if (
            reach.kind === 5 &&
            (cell.terrain !== "lake" || neighbor.terrain !== "lake")
          )
            continue;
          if (
            cell.lake !== undefined &&
            neighbor.lake !== undefined &&
            cell.lake !== neighbor.lake
          )
            continue;
          if (reach.kind === 4) {
            for (const tile of [cell, neighbor]) {
              if (tile.terrain !== undefined) continue;
              tile.terrain = "ocean";
              tile.passageOnly = true;
            }
          }
          if (
            cell.terrain !== "ocean" ||
            neighbor.terrain !== "ocean" ||
            reach.kind === 4
          ) {
            cell.links.set(
              reach.id,
              (cell.links.get(reach.id) ?? 0) | (1 << edge),
            );
            neighbor.links.set(
              reach.id,
              (neighbor.links.get(reach.id) ?? 0) | (1 << opposite(edge)),
            );
            if (
              reach.kind !== 3 &&
              reach.kind !== 4 &&
              reach.kind !== RESTRICTED_RIVER
            ) {
              const fresh = (cell.freshLinks ??= new Map());
              fresh.set(reach.id, (fresh.get(reach.id) ?? 0) | (1 << edge));
            }
          }
        }
      }
    }
  }
}

function waterAt(
  cell: HexCoordinate,
  projection: RegionalProjection,
  bucketAt: BucketsAt,
  local?: LocalWaterCoverage,
): Omit<PhysicalWaterSample, "mask"> & { lake?: number } {
  const localAt = (point: GeographicPoint) =>
    (bucketAt(bucketKey(point.long, point.lat))?.land ?? 2) === 2
      ? local?.sample(point)
      : undefined;
  const seaAt = (point: GeographicPoint) => {
    const sample = localAt(point);
    return sample ? sample.terrain === "ocean" : marineAt(point, bucketAt);
  };
  const point = projection.coordinates(cell);
  const lake = lakeAt(point, bucketAt);
  const localCenter = localAt(point);
  const lakeTerrain = (sample: Pick<Lake, "seasonalLake">) => ({
    terrain: "lake" as const,
    ...(sample.seasonalLake ? { seasonalLake: true as const } : {}),
  });
  if (lake) return { ...lakeTerrain(lake), lake: lake.id };
  if (localCenter?.terrain === "lake") return lakeTerrain(localCenter);
  const inner = HEX_NEIGHBORS.map(([q, r]) =>
    projection.coordinates({ q: cell.q + q * 0.35, r: cell.r + r * 0.35 }),
  );
  const nearbyLakes = new Set<number>();
  for (const position of inner) {
    const nearby = lakeAt(position, bucketAt);
    if (!nearby) continue;
    if (nearbyLakes.has(nearby.id))
      return { ...lakeTerrain(nearby), lake: nearby.id };
    nearbyLakes.add(nearby.id);
  }
  const observedLand = [point, ...inner].filter((position) =>
    bucketAt(bucketKey(position.long, position.lat))?.observedLand.some(
      (shore) => insideShore(shore, position),
    ),
  );
  // A narrow tidal channel may pass through land that an older outline omitted.
  if (observedLand.length >= 4) return {};
  if (
    seaAt(point) ||
    inner.filter(
      (position) => lakeAt(position, bucketAt) === undefined && seaAt(position),
    ).length >= 4
  )
    return {
      terrain: "ocean" as const,
      ...(localCenter?.passageOnly ? { passageOnly: true as const } : {}),
    };
  return {};
}

function splitLakeProbe(
  start: GeographicPoint,
  end: GeographicPoint,
  bucketAt: BucketsAt,
  crossings: number[],
) {
  const dx = wrapLongitude(end.long - start.long);
  const dy = end.lat - start.lat;
  const endLong = start.long + dx;
  // Bucket edges can separate independently clipped shores.
  for (const [from, to] of [
    [start.long, endLong],
    [start.lat, end.lat],
  ]) {
    for (
      let boundary = Math.floor(Math.min(from, to)) + 1;
      boundary < Math.max(from, to);
      boundary++
    )
      crossings.push((boundary - from) / (to - from));
  }

  for (
    let x = Math.floor(Math.min(start.long, endLong));
    x <= Math.floor(Math.max(start.long, endLong));
    x++
  ) {
    for (
      let y = Math.floor(Math.min(start.lat, end.lat));
      y <= Math.floor(Math.max(start.lat, end.lat));
      y++
    ) {
      const bucket = bucketAt(`${wrapLongitude(x)},${y}`);
      // lakeAt returns the first matching lake, so another lake can also
      // change the result on an overlap.
      for (const { shore } of bucket?.lakes ?? []) {
        for (const ring of shore) {
          for (
            let i = 0, previous = ring.length - 1;
            i < ring.length;
            previous = i++
          ) {
            const [x0, y0] = ring[previous];
            const [x1, y1] = ring[i];
            const ax = wrapLongitude(x0 - start.long);
            const ay = y0 - start.lat;
            const sx = x1 - x0;
            const sy = y1 - y0;
            const denominator = dx * sy - dy * sx;
            if (Math.abs(denominator) < 1e-12) continue;
            const alongFace = (ax * sy - ay * sx) / denominator;
            const alongShore = (ax * dy - ay * dx) / denominator;
            if (
              alongFace > 0 &&
              alongFace < 1 &&
              alongShore >= 0 &&
              alongShore <= 1
            )
              crossings.push(alongFace);
          }
        }
      }
    }
  }
}

function sharedLakeFace(
  a: WaterCell,
  b: WaterCell,
  edge: number,
  projection: RegionalProjection,
  bucketAt: BucketsAt,
) {
  if (a.lake === undefined || a.lake !== b.lake) return false;
  const point = onPath(a, b, 0.5);
  const [dq, dr] = HEX_NEIGHBORS[(edge + 1) % 6];
  const [eq, er] = HEX_NEIGHBORS[(edge + 5) % 6];
  const onFace = (offset: number, side: number) =>
    projection.coordinates({
      q: point.q + (dq - eq) * offset + (b.q - a.q) * side,
      r: point.r + (dr - er) * offset + (b.r - a.r) * side,
    });

  // Split at changes along either interior probe. The centerline can
  // miss a narrow wet interval just across a bucket edge.
  const step = 1e-8;
  const crossings = [0, 1];
  for (const side of [-step, step])
    splitLakeProbe(
      onFace(-1 / 6, side),
      onFace(1 / 6, side),
      bucketAt,
      crossings,
    );
  crossings.sort((first, second) => first - second);
  return crossings.some((last, i) => {
    const first = crossings[i - 1];
    if (i === 0 || last - first <= 1e-9) return false;
    const offset = ((first + last) / 2 - 0.5) / 3;
    return (
      lakeAt(onFace(offset, -step), bucketAt)?.id === a.lake &&
      lakeAt(onFace(offset, step), bucketAt)?.id === a.lake
    );
  });
}

function representativePoint(shore: Shore, projection: RegionalProjection) {
  const vertices = shore[0].map(([long, lat]) =>
    projection.project({ long, lat }),
  );
  const origin = vertices[0];
  let area = 0;
  let q = 0;
  let r = 0;
  for (let i = 1; i + 1 < vertices.length; i++) {
    const a = { q: vertices[i].q - origin.q, r: vertices[i].r - origin.r };
    const b = {
      q: vertices[i + 1].q - origin.q,
      r: vertices[i + 1].r - origin.r,
    };
    const cross = a.q * b.r - a.r * b.q;
    area += cross;
    q += (a.q + b.q) * cross;
    r += (a.r + b.r) * cross;
  }
  if (area === 0) return undefined;
  return {
    area: Math.abs(area),
    cell: nearestRegionalHex({
      q: origin.q + q / (3 * area),
      r: origin.r + r / (3 * area),
    }),
  };
}

export function coarsePhysicalWater(
  projection: RegionalProjection,
  cell: HexCoordinate,
  source: WaterAtlas = physicalSharedWater(),
) {
  return waterAt(cell, projection, atlasBuckets(source)).terrain;
}

function localReachGroups(
  { links, junctions }: WaterCell,
  preferredReachCount: number,
) {
  const compare = ([a, am]: [number, number], [b, bm]: [number, number]) => {
    const channels = (id: number, mask: number) =>
      id <= preferredReachCount && faceCount(mask) >= 2 ? 1 : 0;
    // A surveyed main stem with two observed faces takes precedence when other
    // source channels resolve to the same coarse hex.
    return (
      channels(b, bm) - channels(a, am) ||
      faceCount(bm) - faceCount(am) ||
      a - b
    );
  };
  if (!junctions) {
    return [...links].sort(compare).map(([id]) => new Set([id]));
  }

  // Equivalence is local to this cell. A junction elsewhere cannot connect a crossing here.
  const connected = new Map<number, number>();
  const groupOf = (id: number): number => {
    const parent = connected.get(id);
    if (parent === undefined) return id;
    const group = groupOf(parent);
    connected.set(id, group);
    return group;
  };
  for (const junction of junctions) {
    const groups = junction.map(groupOf);
    const first = Math.min(...groups);
    for (const group of groups)
      if (group !== first) connected.set(group, first);
  }

  const masks = new Map<number, number>();
  for (const [id, mask] of links) {
    const group = groupOf(id);
    masks.set(group, (masks.get(group) ?? 0) | mask);
  }
  const groups = new Map<number, Set<number>>();
  for (const id of links.keys()) {
    const group = groupOf(id);
    let members = groups.get(group);
    if (!members) groups.set(group, (members = new Set()));
    members.add(id);
  }
  return [...masks].sort(compare).map(([id]) => groups.get(id)!);
}

function carryConfluenceAcrossSharedFace(
  cells: readonly WaterCell[],
  lookup: (cell: HexCoordinate) => WaterCell | undefined,
) {
  const additions = new Map<WaterCell, number[][]>();
  for (const junction of cells) {
    if (!junction.junctions) continue;
    const groups = localReachGroups(junction, 0).filter(
      (group) => group.size > 1,
    );
    for (const [edge] of HEX_NEIGHBORS.entries()) {
      const nearby = lookup(addEdge(junction, edge));
      if (!nearby) continue;
      for (const group of groups) {
        const incoming = [...group].filter(
          (id) =>
            ((junction.links.get(id) ?? 0) & (1 << edge)) !== 0 &&
            ((nearby.links.get(id) ?? 0) & (1 << opposite(edge))) !== 0,
        );
        if (incoming.length < 2) continue;
        const computed = additions.get(nearby);
        if (computed) computed.push(incoming);
        else additions.set(nearby, [incoming]);
      }
    }
  }
  // Only surveyed junctions count as evidence. A carried group cannot carry
  // itself through a second face and merge unrelated reaches elsewhere.
  for (const [cell, groups] of additions)
    (cell.junctions ??= []).push(...groups);
}

function faceCount(mask: number) {
  return mask.toString(2).replaceAll("0", "").length;
}

interface RiverGroup {
  cell: WaterCell;
  rank: number;
  order: number;
  reaches: Set<number>;
  adjacent: RiverGroup[];
  outlets: number;
}

function selectRiverGroups(
  cells: readonly WaterCell[],
  lookup: (cell: HexCoordinate) => WaterCell | undefined,
  preferredReachCount: number,
) {
  const groups: RiverGroup[] = [];
  const byCell = new Map<WaterCell, RiverGroup[]>();
  for (const cell of cells) {
    if (!cell.terrain && cell.links.size > 0) cell.terrain = "river";
    if (cell.terrain !== "river") continue;
    const local = localReachGroups(cell, preferredReachCount).map(
      (reaches, rank) => {
        const group = {
          cell,
          reaches,
          rank,
          order: groups.length,
          adjacent: [],
          outlets: 0,
        };
        groups.push(group);
        return group;
      },
    );
    byCell.set(cell, local);
  }

  // Connect groups only when both endpoints observed the same source crossing.
  for (const group of groups) {
    const { cell, reaches } = group;
    for (let edge = 0; edge < HEX_NEIGHBORS.length; edge++) {
      const neighbor = lookup(addEdge(cell, edge));
      if (!neighbor?.terrain) continue;
      for (const reach of reaches) {
        if (
          !((cell.links.get(reach) ?? 0) & (1 << edge)) ||
          !((neighbor.links.get(reach) ?? 0) & (1 << opposite(edge)))
        )
          continue;
        if (neighbor.terrain !== "river") {
          group.outlets++;
          break;
        }
        const connected = byCell
          .get(neighbor)
          ?.find((candidate) => candidate.reaches.has(reach));
        if (connected && !group.adjacent.includes(connected))
          group.adjacent.push(connected);
      }
    }
  }

  const seen = new Set<RiverGroup>();
  const components = [];
  for (const root of groups) {
    if (seen.has(root)) continue;
    const members = [root];
    seen.add(root);
    let preferred = 0;
    let outlets = 0;
    for (const group of members) {
      if (
        group.adjacent.length >= 2 &&
        [...group.reaches].some((id) => id <= preferredReachCount)
      )
        preferred++;
      outlets += group.outlets;
      for (const next of group.adjacent) {
        if (seen.has(next)) continue;
        seen.add(next);
        members.push(next);
      }
    }
    const extent = new Set(members.map(({ cell }) => cell)).size;
    components.push({ members, preferred, extent, outlets, order: root.order });
  }
  components.sort(
    (a, b) =>
      b.preferred - a.preferred ||
      b.extent - a.extent ||
      b.outlets - a.outlets ||
      a.order - b.order,
  );

  // A coherent component reserves its route across cells. A conflicting group
  // in an already used cell cannot connect two distant parts of the component.
  const compare = (a: RiverGroup, b: RiverGroup) =>
    a.rank - b.rank ||
    b.adjacent.length + b.outlets - a.adjacent.length - a.outlets ||
    a.order - b.order;
  const selected = new Map<WaterCell, Set<number>>();
  for (const { members } of components) {
    for (const root of members.sort(compare)) {
      if (selected.has(root.cell)) continue;
      const queue = [root];
      selected.set(root.cell, root.reaches);
      for (const group of queue) {
        for (const next of group.adjacent.sort(compare)) {
          if (selected.has(next.cell)) continue;
          selected.set(next.cell, next.reaches);
          queue.push(next);
        }
      }
    }
  }
  return selected;
}

/** One physical lattice, including one ring for visible exits at the board edge. */
export function physicalWater(
  projection: RegionalProjection,
  radius: number,
  source: WaterAtlas = physicalSharedWater(),
  local?: LocalWaterCoverage,
): (cell: HexCoordinate) => PhysicalWaterSample | undefined {
  const bucketAt = atlasBuckets(source);
  const extent = radius + 1;
  const cells = regionalHexes(extent).map((cell): WaterCell => ({
    ...cell,
    ...waterAt(cell, projection, bucketAt, local),
    mask: 0,
    links: new Map(),
  }));
  const byPosition = new Map(cells.map((cell) => [positionKey(cell), cell]));
  const lookup = (cell: HexCoordinate) => byPosition.get(positionKey(cell));
  const reachKeys = new Set<string>();
  for (const cell of cells) {
    const center = projection.coordinates(cell);
    for (const neighbor of [
      cell,
      ...HEX_NEIGHBORS.map((_, edge) => addEdge(cell, edge)),
    ]) {
      const point = projection.coordinates(neighbor);
      const westEast = ((point.long - center.long + 540) % 360) - 180;
      for (
        let x = Math.floor(Math.min(center.long, center.long + westEast));
        x <= Math.floor(Math.max(center.long, center.long + westEast));
        x++
      ) {
        for (
          let y = Math.floor(Math.min(center.lat, point.lat));
          y <= Math.floor(Math.max(center.lat, point.lat));
          y++
        ) {
          reachKeys.add(`${((x + 540) % 360) - 180},${y}`);
        }
      }
    }
  }
  const localBuckets = [...reachKeys].sort().flatMap((key) => {
    const bucket = bucketAt(key);
    return bucket ? [bucket] : [];
  });
  for (const bucket of localBuckets) {
    for (const [long, lat] of bucket.smallIslands) {
      const tile = lookup(
        nearestRegionalHex(projection.project({ long, lat })),
      );
      if (tile?.terrain === "ocean") delete tile.terrain;
    }
    for (const shore of bucket.shores) {
      const point = representativePoint(shore, projection);
      if (!point || point.area < 0.04 || point.area > 0.35) continue;
      const tile = lookup(point.cell);
      if (tile?.terrain === "ocean") delete tile.terrain;
    }
    for (const lake of bucket.lakes) {
      const point = representativePoint(lake.shore, projection);
      // A locally measured small lake can sit between all seven sample points.
      if (!point || point.area < (lake.charted ? 0.04 : 0.11)) continue;
      const tile = lookup(point.cell);
      if (tile && tile.terrain === undefined) {
        tile.terrain = "lake";
        tile.lake = lake.id;
        if (lake.seasonalLake) tile.seasonalLake = true;
      }
    }
  }
  const atlasReaches = localBuckets.flatMap((bucket) => bucket.reaches);
  const atlasEndpoints = reachEndApproaches(atlasReaches, projection);
  for (const reach of atlasReaches)
    addReach(reach, projection, lookup, extent, bucketAt, atlasEndpoints);
  const localReaches = local?.reaches ?? [];
  const localEndpoints = reachEndApproaches(localReaches, projection);
  for (const reach of localReaches)
    addReach(
      reach,
      projection,
      lookup,
      extent,
      bucketAt,
      localEndpoints,
      local,
    );

  const barrierArms = new Map<WaterCell, Set<number>>();
  for (const bucket of localBuckets) {
    for (const {
      id,
      point: [long, lat],
    } of bucket.barriers) {
      const tile = lookup(
        nearestRegionalHex(projection.project({ long, lat })),
      );
      if (!tile) continue;
      let arms = barrierArms.get(tile);
      if (!arms) barrierArms.set(tile, (arms = new Set()));
      // A permanent land marker, or two opposed arms that collapse into one
      // coarse cell, keeps that cell dry and interrupts any water faces.
      if (id === 0 || arms.has(id)) {
        delete tile.terrain;
        delete tile.lake;
        delete tile.seasonalLake;
        delete tile.passageOnly;
        tile.links.clear();
      }
      arms.add(id);
    }
  }
  for (const bucket of localBuckets) {
    for (const {
      id,
      point: [long, lat],
    } of bucket.mouths) {
      const location = { long, lat };
      const tile = lookup(nearestRegionalHex(projection.project(location)));
      if (
        tile &&
        tile.terrain === undefined &&
        tile.links.has(id) &&
        bucket.land !== 2 &&
        marineAt(location, bucketAt)
      ) {
        tile.terrain = "ocean";
        tile.passageOnly = true;
      }
    }
    for (const {
      point: [long, lat],
      reaches,
    } of bucket.junctions) {
      const tile = lookup(
        nearestRegionalHex(projection.project({ long, lat })),
      );
      if (tile) (tile.junctions ??= []).push(reaches);
    }
  }

  carryConfluenceAcrossSharedFace(cells, lookup);
  const mainReaches = selectRiverGroups(
    cells,
    lookup,
    source.preferredReachCount ?? 0,
  );
  const freshwater = new Set<WaterCell>();
  for (const cell of cells) {
    for (let edge = 0; edge < 3; edge++) {
      const other = lookup(addEdge(cell, edge));
      if (!other?.terrain || !cell.terrain) continue;
      const reciprocal = opposite(edge);
      const first = mainReaches.get(cell);
      const second = mainReaches.get(other);
      let connected = sharedLakeFace(cell, other, edge, projection, bucketAt);
      for (const [id, mask] of cell.links) {
        if (
          (first !== undefined && !first.has(id)) ||
          (second !== undefined && !second.has(id)) ||
          (mask & (1 << edge)) === 0 ||
          ((other.links.get(id) ?? 0) & (1 << reciprocal)) === 0
        )
          continue;
        connected = true;
        if ((cell.freshLinks?.get(id) ?? 0) & (1 << edge)) {
          freshwater.add(cell);
          freshwater.add(other);
          break;
        }
      }
      if (connected) {
        cell.mask |= 1 << edge;
        other.mask |= 1 << reciprocal;
      }
    }
  }
  // The winning reach can lose both edges to other reaches at coarse crossings.
  // Remove the disconnected stroke rather than imply water connecting to a neighbor.
  for (const cell of cells) {
    if (cell.terrain !== "river") continue;
    if (cell.mask === 0) {
      delete cell.terrain;
      continue;
    }
    const center = projection.coordinates(cell);
    const detailed =
      (bucketAt(bucketKey(center.long, center.lat))?.land ?? 2) < 2;
    const localCenter = detailed ? undefined : local?.sample(center);
    if (
      !freshwater.has(cell) ||
      (localCenter?.terrain === "river" && localCenter.passageOnly)
    )
      cell.passageOnly = true;
  }
  // Curated catalogue edits outrank the general survey only in their
  // projected cells. Clear the original faces at both ends before applying
  // the ordered, reciprocal catalogue faces on the authoritative board.
  const refinements = local?.refinements ?? [];
  const touched = new Set<WaterCell>();
  for (const { cell, terrain, passageOnly, replaceFaces } of refinements) {
    const tile = lookup(cell);
    if (!tile || (terrain === undefined && tile.terrain !== "river")) continue;
    touched.add(tile);
    if (replaceFaces || tile.terrain !== terrain) {
      for (let edge = 0; edge < 6; edge++) {
        const neighbor = lookup(addEdge(tile, edge));
        const face = 1 << opposite(edge);
        if (neighbor && neighbor.mask & face) {
          neighbor.mask &= ~face;
          touched.add(neighbor);
        }
      }
      tile.mask = 0;
    }
    tile.terrain = terrain;
    tile.passageOnly = passageOnly;
    if (terrain !== "lake") delete tile.seasonalLake;
  }
  for (const { cell, mask } of refinements) {
    const tile = lookup(cell);
    if (!tile?.terrain) continue;
    for (let edge = 0; edge < 6; edge++) {
      if (!(mask & (1 << edge))) continue;
      const neighbor = lookup(addEdge(tile, edge));
      if (!neighbor?.terrain) continue;
      tile.mask |= 1 << edge;
      neighbor.mask |= 1 << opposite(edge);
    }
  }
  // Removing a reciprocal face can strand a river outside the patched cells.
  for (const tile of touched) {
    if (tile.terrain === "river" && tile.mask === 0) {
      delete tile.terrain;
      delete tile.passageOnly;
    }
  }
  return lookup;
}
