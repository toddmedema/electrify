"""Pack GRWL V01.01 reaches for rendering. See docs/regional-maps.md."""
from collections import defaultdict
import io
import json
import math
from pathlib import Path
import struct
import sys

import shapefile
from shapely import LineString, box, Point, Polygon, STRtree

ROOT = Path(__file__).resolve().parents[1]
atlas = json.loads((ROOT / "public/data/physical-solo-water-v5.json").read_text())
regions = atlas["regions"]
coverage = set()
for lat, lon, *_ in regions.values():
    north = 205 / 111.195
    east = north / math.cos(math.radians(abs(lat) + north))
    for y in range(math.floor(lat - north), math.ceil(lat + north)):
        for x in range(math.floor(lon - east), math.ceil(lon + east)):
            coverage.add(((x + 180) % 360 - 180, y))

# Local coordinates in 1/250 degree steps fit in bytes. Store only
# classes above the minimum stroke. Pack class and point count into a single byte.
lines = []
buckets = defaultdict(bytearray)
with shapefile.Reader(sys.argv[1]) as reader:
    for feature in reader.iterShapeRecords():
        width = feature.record.width_med_
        if feature.record.lakeFlag not in (0, 1, 2) or width < 50:
            continue
        size = 2 if width < 150 else 3 if width < 400 else 0
        shape = feature.shape
        ends = list(shape.parts) + [len(shape.points)]
        for start, end in zip(ends, ends[1:]):
            line = LineString(shape.points[start:end])
            west, south, east, north = line.bounds
            if east - west > 180:
                continue
            lines.append(line)
            for x in range(math.floor(west), math.floor(east) + 1):
                for y in range(math.floor(south), math.floor(north) + 1):
                    if (x, y) not in coverage:
                        continue
                    clipped = line.intersection(box(x, y, x + 1, y + 1))
                    for part in getattr(clipped, "geoms", [clipped]):
                        if part.geom_type != "LineString":
                            continue
                        points = [(round((a-x)*250), round((b-y)*250))
                                  for a, b in part.simplify(0.001 if width >= 400 else 0.008).coords]
                        for offset in range(0, len(points) - 1, 62):
                            chunk = points[offset:offset + 63]
                            data = buckets[x, y]
                            data.append(len(chunk) * 4 + size)
                            for point in chunk:
                                data.extend(point)

radius = atlas["radius"]
cells = [(q, r) for q in range(-radius, radius + 1)
         for r in range(max(-radius, -radius-q), min(radius, radius-q)+1)]
steps = [(1, -1), (1, 0), (0, 1), (-1, 1), (-1, 0), (0, -1)]
corners = [(0, -2), (1, -1), (1, 1), (0, 2), (-1, 1), (-1, -1)]


def pairs(lat, lon, q, r):
    # Clockwise from north, as in Projection.ts. Intersecting the whole
    # reach keeps distinct visits to a hex separate, including hairpins.
    scale = 10 / 111.195
    east = scale / math.cos(math.radians(lat))
    hexagon = Polygon([(lon + (q + r/2 + x/2) * east,
                        lat - (3*r + z) * scale / math.sqrt(12)) for x, z in corners])
    faces = [LineString(hexagon.exterior.coords[i:i+2]) for i in range(6)]

    def face(xy):
        point = Point(xy)
        distances = [edge.distance(point) for edge in faces]
        hits = [i for i, distance in enumerate(distances) if distance < 1e-9]
        return hits[0] if len(hits) == 1 else None

    result = set()
    for index in tree.query(hexagon):
        clipped = tree.geometries[index].intersection(hexagon)
        for part in getattr(clipped, "geoms", [clipped]):
            if part.is_empty or part.geom_type != "LineString":
                continue
            a, b = face(part.coords[0]), face(part.coords[-1])
            if a is not None and b is not None and a != b:
                result.add((1 << a) | (1 << b))
    return sorted(result)


def routes(lat, lon, grid, *_):
    codes = dict(zip(cells, map(".123456789ABCDEFGHIJKLMNOPQRSTUV".index, grid)))
    rivers = {cell for cell, code in codes.items() if code & 3 == 3}
    masks = {}
    for q, r in sorted(rivers):
        mask = 0
        for edge, (dq, dr) in enumerate(steps):
            neighbor = (q + dq, r + dr)
            code = codes.get(neighbor, 0) if edge >= 3 else codes[q, r]
            if code & (4 << (edge % 3)):
                mask |= 1 << edge
        masks[q, r] = mask

    # Store only through paths at apparent sources, their receiving tiles
    # and four-way crossings. Ignore extraneous reaches on nearby dry land.
    candidates = set()
    for cell, mask in masks.items():
        if mask.bit_count() == 4:
            candidates.add(cell)
        if mask.bit_count() != 1:
            continue
        q, r = cell
        for edge, (dq, dr) in enumerate(steps):
            neighbor = q + dq, r + dr
            if neighbor in rivers and not mask & (1 << edge):
                candidates.update([cell, neighbor])
    result = {}
    for q, r in sorted(candidates):
        paths = pairs(lat, lon, q, r)
        if paths and (len(paths) > 1 or paths[0] != masks[q, r]):
            result[q, r] = paths
    return result


tree = STRtree(lines)
with io.BytesIO() as out:
    for (x, y), data in sorted(buckets.items()):
        out.write(struct.pack("<hbH", x, y, len(data)))
        out.write(data)

    # -181 is outside the width-bucket longitude range. Each sparse
    # course record holds the projection center (microdegrees) and
    # the pairs of crossed faces (two set bits per traversal).
    for row in regions.values():
        paths = routes(*row)
        if paths:
            out.write(struct.pack("<hiiH", -181, round(row[0]*1e6),
                                  round(row[1]*1e6), len(paths)))
            for (q, r), masks in paths.items():
                out.write(struct.pack("<bbB", q, r, len(masks)))
                out.write(bytes(masks))

    (ROOT / "src/components/base/territory-3d/RiverWidths.bin").write_bytes(out.getvalue())
