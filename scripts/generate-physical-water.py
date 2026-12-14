#!/usr/bin/env python3
"""Pack offline water geometry for the regional boards. See docs/regional-maps.md."""
import argparse
from base64 import b64encode
from collections import defaultdict
import gzip
from hashlib import sha256
from itertools import chain
import json
import math
from pathlib import Path

from shapely import box, make_valid, union_all
from shapely.geometry import LineString, Point, shape
from shapely.strtree import STRtree

DETAIL_KM = 205
SCALE = 500  # two thousandths of a degree per encoded step
LAND, LAKE, RIVER, TIDAL, MARINE_PASSAGE, LAND_POINT, JUNCTION, SEA = 0, 1, 2, 3, 4, 6, 7, 8
SEASONAL_LAKE, SURVEYED_MOUTH, FRESHWATER_EXTENT, OBSERVED_LAND, MOUTH_POINT, CHARTED_LAKE, LAND_BARRIER = 9, 10, 11, 12, 13, 14, 15
RESTRICTED_RIVER = 16
CASPIAN_HYDROLAKES_ID = 1
POLYGON_WATER_KINDS = {
    "freshwater": LAKE,
    "marine": SEA,
    "chartedLake": CHARTED_LAKE,
    "seasonal": SEASONAL_LAKE,
    "brackish": SEASONAL_LAKE,  # Neither can supply fresh-water or offshore sites.
    "freshwaterExtent": FRESHWATER_EXTENT,
}
ROOT = Path(__file__).resolve().parent.parent


def read_features(directory, filename):
    return json.loads((directory / filename).read_text())["features"]


def parts(geometry, kind):
    if geometry.geom_type == kind:
        return [geometry] if not geometry.is_empty else []
    return list(chain.from_iterable(parts(item, kind) for item in getattr(geometry, "geoms", ())))


def detail_keys(cities):
    centers = json.loads((ROOT / "src/data/RegionalMapCenters.json").read_text())
    mapped = (entry["center"] for id, entry in centers.items() if id in cities)
    keys = set()
    for city in chain(cities.values(), mapped):
        lat = city["lat"]
        north = DETAIL_KM / 111.195
        east = north / max(0.05, math.cos(math.radians(abs(lat) + north)))
        keys.update(
            ((x + 180) % 360 - 180, y)
            for x in range(math.floor(city["long"] - east), math.ceil(city["long"] + east))
            for y in range(max(-90, math.floor(lat - north)), min(90, math.ceil(lat + north)))
        )
    return keys


def append_uint(data, value):
    while value >= 128:
        data.append((value & 127) | 128)
        value >>= 7
    data.append(value)


def append_path(data, points, x, y, polygon):
    last = (x * SCALE, y * SCALE)
    coords = []
    for lon, lat, *_ in points:
        point = (round(lon * SCALE), round(lat * SCALE))
        if not coords or coords[-1] != point:
            coords.append(point)
    if polygon and coords[0] == coords[-1]:
        coords.pop()
    if len(coords) < (3 if polygon else 2):
        return False
    append_uint(data, len(coords))
    for point in coords:
        for delta in (point[0] - last[0], point[1] - last[1]):
            append_uint(data, 2 * delta if delta >= 0 else -2 * delta - 1)
        last = point
    return True


def append_shape(data, kind, identity, geom, x, y):
    paths = bytearray()
    polygon = kind in (LAND, LAKE, SEA, SEASONAL_LAKE, FRESHWATER_EXTENT, OBSERVED_LAND, CHARTED_LAKE)
    if polygon:
        if not append_path(paths, geom.exterior.coords, x, y, True):
            return
        holes = sum(append_path(paths, ring.coords, x, y, True) for ring in geom.interiors)
    elif kind in (LAND_POINT, MOUTH_POINT, LAND_BARRIER):
        append_uint(paths, 1)
        for delta in (round((geom.x - x) * SCALE), round((geom.y - y) * SCALE)):
            append_uint(paths, 2 * delta if delta >= 0 else -2 * delta - 1)
    elif not append_path(paths, geom.coords, x, y, False):
        return
    append_uint(data, kind)
    if kind != LAND:
        append_uint(data, identity)
    if polygon:
        append_uint(data, holes)
    data.extend(paths)


def collect_lines(directory, filename, source_ids, shared, rank_limit, preferred, offset):
    def priority(feature):
        p = feature["properties"]
        return (p.get("scalerank") or 0, -p.get("width", 0))

    def add_grwl(properties):
        width = properties["width"]
        return (properties["flag"] == 0 and width >= 60
                or properties["flag"] == 2 and width >= 55)

    features = read_features(directory, filename)
    grwl = filename.startswith("GRWL")
    for index, feature in enumerate(sorted(features, key=priority)):
        p = feature["properties"]
        rank = (0 if p.get("width", 0) >= 400 else 8) if grwl else (p.get("scalerank") or 0)
        named = p.get("name") or p.get("name_en")
        if rank > rank_limit or "Intermittent" in p.get("featurecla", ""):
            continue
        if p.get("featurecla") == "Lake Centerline" and not named:
            continue
        if grwl and not add_grwl(p):
            continue
        if not grwl and rank >= 10 and not named:
            continue
        kind = TIDAL if grwl and p["flag"] == 2 else RIVER
        # Use GRWL on wide channels and estuaries. Ranked named reaches provide
        # tributaries and narrow rivers that are below Landsat resolution.
        if not feature["geometry"]:
            continue
        for line in parts(shape(feature["geometry"]), "LineString"):
            if line.bounds[2] - line.bounds[0] > 180:
                continue
            endpoints = frozenset((tuple(line.coords[0]), tuple(line.coords[-1])))
            priority = preferred.get(endpoints)
            identity = source_ids.setdefault(
                # The ranked Natural Earth file reuses dissolve IDs on distant
                # segments. A surveyed preference applies only to the exact reach.
                (filename, p.get("dissolve") or index, None if grwl else priority),
                priority if priority is not None else len(source_ids) + 1 + offset,
            )
            coarse = not grwl and rank <= (1 if shared else 4)
            yield kind, identity, line, coarse


def line_buckets(line, detail, coarse):
    west, south, east, north = line.bounds
    return [
        (x, y)
        for x in range(math.floor(west), math.floor(east) + 1)
        for y in range(math.floor(south), math.floor(north) + 1)
        if coarse or (x, y) in detail
    ]


def quantize(point):
    return tuple(round(coordinate * SCALE) for coordinate in point)


def split_at_nodes(line, nodes):
    points = list(line.coords)
    breaks = [0, *(i for i, point in enumerate(points[1:-1], 1) if quantize(point) in nodes), len(points) - 1]
    return [LineString(points[start:end + 1]) for start, end in zip(breaks, breaks[1:])]


def put_lines(lines, by_bucket, detail):
    active = [
        (kind, identity, line, keys)
        for kind, identity, line, coarse in lines
        if (keys := line_buckets(line, detail, coarse))
    ]
    # Only an original reach endpoint can identify a junction. Clipped
    # one-degree bucket boundaries and geometric mid-line crossings cannot.
    endpoints = {
        quantize(point)
        for kind, _, line, _ in active
        if kind != MARINE_PASSAGE
        for point in (line.coords[0], line.coords[-1])
    }
    node_ids = defaultdict(set)
    for kind, identity, line, _ in active:
        if kind == MARINE_PASSAGE:
            continue
        for point in line.coords:
            key = quantize(point)
            if key in endpoints:
                node_ids[key].add(identity)
    junctions = {key: sorted(ids) for key, ids in node_ids.items() if len(ids) > 1}
    for kind, identity, line, keys in active:
        if kind == SURVEYED_MOUTH:
            # Only surveyed endpoints qualify, never the edges of clipped fragments.
            for endpoint in (line.coords[0], line.coords[-1]):
                x, y = (value // SCALE for value in quantize(endpoint))
                by_bucket[x, y].append((MOUTH_POINT, identity, Point(endpoint)))
        if kind == MARINE_PASSAGE:
            fragments = [line]
        else:
            tolerance = 0.009 if kind == TIDAL else 0.014
            fragments = [part.simplify(tolerance) for part in split_at_nodes(line, junctions)]
        for x, y in keys:
            square = box(x, y, x + 1, y + 1)
            for fragment in fragments:
                by_bucket[x, y].extend(
                    (kind, identity, item)
                    for item in parts(fragment.intersection(square), "LineString")
                    if kind == MARINE_PASSAGE or item.length >= 0.008
                )
    return junctions


def append_junction(data, point, identities, x, y):
    append_uint(data, JUNCTION)
    append_uint(data, len(identities))
    for identity in identities:
        append_uint(data, identity)
    for delta in (point[0] - x * SCALE, point[1] - y * SCALE):
        append_uint(data, 2 * delta if delta >= 0 else -2 * delta - 1)


def generate(directory, cities, shared, supplement):
    # Solo samples carry catalogue detail at runtime. Shared boards use a small
    # global outline plus higher precision where a narrow passage spans cities.
    detail = ({(-123, 37), (-123, 38), (-122, 37), (-122, 38)}
              if shared else detail_keys(cities))
    supplemental = json.loads(supplement.read_text())
    land = [
        p
        for feature in read_features(directory, "ne_10m_land.geojson")
        for p in parts(shape(feature["geometry"]), "Polygon")
    ]
    # Simplify the shoreline itself. A later simplification would move the
    # artificial clip edge independently on each side of a bucket boundary.
    land = [
        part.simplify(0.015)
        for polygon in land
        for part in parts(make_valid(polygon), "Polygon")
    ]
    land_index = STRtree(land)
    by_bucket = defaultdict(list)
    lakes = read_features(directory, "HydroLAKES_10km2_simplified.geojson")
    lake_polygons = [
        (f["properties"]["Hylak_id"], f["properties"]["Lake_area"], shape(f["geometry"]))
        for f in lakes if f["geometry"]
    ]
    lake_types = {
        int(entry["id"]): POLYGON_WATER_KINDS[entry["water"]]
        for entry in supplemental.get("hydroLakeTypes", [])
    }
    if missing := lake_types.keys() - {identity for identity, _, _ in lake_polygons}:
        raise ValueError(f"Unknown typed HydroLAKES IDs: {sorted(missing)}")
    hydro_index = STRtree([geom for _, _, geom in lake_polygons])
    for offset, filename in enumerate(("ne_10m_lakes.geojson", "ne_10m_lakes_europe.geojson",
                                       "ne_10m_lakes_north_america.geojson"), 1):
        for index, f in enumerate(read_features(directory, filename)):
            if not f["geometry"]:
                continue
            g = shape(f["geometry"]).buffer(0)
            approx_area = g.area * 111.195 ** 2 * math.cos(math.radians(g.centroid.y))
            if approx_area < 10 or hydro_index.query(g, "intersects").size:
                continue
            lake_polygons.append((offset * 1000000 + index, approx_area, g))

    for identity, area, geometry in lake_polygons:
        if area < 10:
            continue
        kind = SEA if identity == CASPIAN_HYDROLAKES_ID else lake_types.get(identity, LAKE)
        for polygon in parts(geometry, "Polygon"):
            west, south, east, north = polygon.bounds
            if east - west > 180:
                continue
            polygon = polygon.buffer(0).simplify(0.014 if area < 500 else 0.02).buffer(0)
            coarse_polygon = polygon.simplify(0.14, preserve_topology=False).buffer(0)
            for x in range(math.floor(west), math.floor(east) + 1):
                for y in range(math.floor(south), math.floor(north) + 1):
                    if (x, y) not in detail and area < (2500 if shared else 500):
                        continue
                    by_bucket[x, y].extend(
                        (kind, identity, item)
                        for item in parts((polygon if (x, y) in detail else coarse_polygon).intersection(box(x, y, x + 1, y + 1), grid_size=0.00001), "Polygon")
                    )

    preferred = {
        frozenset((tuple(reach["first"]), tuple(reach["last"]))): index + 1
        for index, reach in enumerate(supplemental.get("grwlPrecedence", ()))
    }
    preferred_supplements = [f for f in supplemental["features"] if f["properties"].get("preferred")]
    natural_earth_preferred = {
        frozenset((tuple(reach["first"]), tuple(reach["last"]))): len(preferred) + index + 1
        for index, reach in enumerate(supplemental.get("naturalEarthPrecedence", ()))
    }
    native_preferred = {
        "GRWL_summaryStats.geojson": preferred,
        "ne_10m_rivers_lake_centerlines_scale_rank.geojson": natural_earth_preferred,
    }
    native_count = len(preferred) + len(natural_earth_preferred)
    offset = native_count + len(preferred_supplements)
    source_ids, lines = {}, []
    for filename, rank_limit in (
        ("ne_10m_rivers_lake_centerlines_scale_rank.geojson", 10),
        ("ne_10m_rivers_europe.geojson", 11),
        ("ne_10m_rivers_north_america.geojson", 12),
        ("GRWL_summaryStats.geojson", 8),
    ):
        lines.extend(collect_lines(directory, filename, source_ids, shared, rank_limit,
                                   native_preferred.get(filename, {}), offset))

    marine_barriers = {}
    for index, f in enumerate(supplemental["features"]):
        identity = len(source_ids) + index + offset + 1
        if f in preferred_supplements:
            identity = native_count + preferred_supplements.index(f) + 1
        properties = f["properties"]
        if shared and properties.get("catalogueDetailOnly"):
            continue
        geom = shape(f["geometry"])
        if geom.geom_type in ("Polygon", "MultiPolygon"):
            kind = (OBSERVED_LAND if properties.get("kind") == "land"
                    else POLYGON_WATER_KINDS[properties["water"]])
            for polygon in parts(make_valid(geom), "Polygon"):
                west, south, east, north = polygon.bounds
                for x in range(math.floor(west), math.floor(east) + 1):
                    for y in range(math.floor(south), math.floor(north) + 1):
                        by_bucket[x, y].extend(
                            (kind, identity, clipped)
                            for clipped in parts(
                                polygon.intersection(box(x, y, x + 1, y + 1)),
                                "Polygon",
                            )
                        )
            continue
        if geom.geom_type == "Point":
            barrier = properties.get("kind") == "landBarrier"
            by_bucket[math.floor(geom.x), math.floor(geom.y)].append(
                (LAND_BARRIER, 0, geom) if barrier else (LAND_POINT, identity, geom)
            )
            continue
        if properties.get("marine"):
            kind = MARINE_PASSAGE
            if barrier := properties.get("separatedBy"):
                # These surveyed approach lines start on opposite sides of the barrier.
                marker = Point(geom.coords[0])
                barrier_id = marine_barriers.setdefault(barrier, len(marine_barriers) + 1)
                by_bucket[math.floor(marker.x), math.floor(marker.y)].append(
                    (LAND_BARRIER, barrier_id, marker)
                )
        elif properties.get("surveyedMarineMouth"):
            kind = SURVEYED_MOUTH
        elif properties.get("tidal"):
            kind = TIDAL
        elif properties.get("resourceRestricted"):
            kind = RESTRICTED_RIVER
        else:
            kind = RIVER
        lines.append((kind, identity, geom, True))
    junctions_by_bucket = defaultdict(list)
    for point, ids in sorted(put_lines(lines, by_bucket, detail).items()):
        x, y = (value // SCALE for value in point)
        junctions_by_bucket[x, y].append((point, ids))

    buckets = {}
    for x, y in sorted(detail | by_bucket.keys() | junctions_by_bucket.keys()):
        key = f"{x},{y}"
        data = bytearray()
        if (x, y) in detail:
            square = box(x, y, x + 1, y + 1)
            polygons = land_index.query(square, "intersects")
            if any(land[i].covers(square) for i in polygons):
                data.append(1)
            else:
                data.append(0)
                cut = union_all([land[i].intersection(square) for i in polygons])
                for item in parts(cut, "Polygon"):
                    if item.area >= 0.00017:
                        append_shape(data, LAND, 0, item, x, y)
        else:
            data.append(2)
        for kind, identity, geometry in by_bucket[x, y]:
            append_shape(data, kind, identity, geometry, x, y)
        for point, identities in junctions_by_bucket[x, y]:
            append_junction(data, point, identities, x, y)
        buckets[key] = b64encode(data).decode()
    return {"version": 1, "scale": SCALE, "preferredReachCount": offset, "buckets": buckets}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--catalogue", type=Path, default=ROOT / "public/data/weather/index.json")
    parser.add_argument("--supplement", type=Path, default=ROOT / "scripts/physical-water-supplement.geojson")
    parser.add_argument("--shared", action="store_true")
    args = parser.parse_args()
    if args.output is None and not args.shared:
        parser.error("--output is required for the detailed input")
    output_path = args.output or ROOT / "public/data/physical-shared-water-v6.json"
    cities = json.loads(args.catalogue.read_text())["cities"]
    result = generate(args.directory, cities, args.shared, args.supplement)
    output = (json.dumps(result, indent=2) + "\n").encode()
    output_path.write_bytes(output)
    print(f"{len(result['buckets'])} buckets, {len(output)} bytes, {len(gzip.compress(output, 9))} gzip bytes")
    print(f"SHA-256 {sha256(output).hexdigest()}")


if __name__ == "__main__":
    main()
