"""Pack GRWL V01.01 reaches for rendering. See docs/regional-maps.md."""
from collections import defaultdict
import io
import json
import math
from pathlib import Path
import struct
import sys

import shapefile
from shapely.affinity import scale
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
widths = []
buckets = defaultdict(bytearray)
with shapefile.Reader(sys.argv[1]) as reader:
    for feature in reader.iterShapeRecords():
        width = feature.record.width_med_
        if feature.record.lakeFlag not in (0, 1, 2):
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
            widths.append(width)
            if width < 50:
                continue  # Minimum stroke. Still a river for routing.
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


def footprint(lat, lon, q, r):
    # Clockwise from north, as in Projection.ts. Intersecting the whole
    # reach keeps distinct visits to a hex separate, including hairpins.
    scale = 10 / 111.195
    east = scale / math.cos(math.radians(lat))
    hexagon = Polygon([(lon + (q + r/2 + x/2) * east,
                        lat - (3*r + z) * scale / math.sqrt(12)) for x, z in corners])
    return hexagon, [LineString(hexagon.exterior.coords[i:i+2]) for i in range(6)]


def pairs(lat, lon, q, r):
    hexagon, faces = footprint(lat, lon, q, r)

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


def reach_ends():
    # GRWL reaches can stop just short of a tile boundary. Accept only
    # mutual nearest open endpoints of comparable size at a degree seam.
    # Treat ends within 150 m as already joined. Beyond that, require
    # one end within 50 m of the seam and a gap under a quarter tile.
    points = [Point(line.coords[i]) for line in lines for i in (0, -1)]
    ends = STRtree(points)
    nearest = {}
    junctions = set()
    forks = set()
    for i, point in enumerate(points):
        x, y = point.coords[0]
        east = 111.195 * math.cos(math.radians(y))
        nearby = []
        for j in ends.query(box(x-2.5/east, y-.023, x+2.5/east, y+.023)):
            if i//2 == j//2:
                continue
            a, b = points[j].coords[0]
            distance = math.hypot((a-x)*east, (b-y)*111.195)
            if distance <= 2.5:
                nearby.append((distance, j))
        if nearby:
            distance, j = min(nearby)
            if distance <= .15:
                junctions.add(i)
                if len({k//2 for d, k in nearby if d <= .15}) >= 2:
                    forks.add(i)
                continue
            a, b = points[j].coords[0]
            on_seam = min(abs(round(x)-a)*east, abs(round(y)-b)*111.195,
                          abs(round(x)-x)*east, abs(round(y)-y)*111.195) < .05
            if on_seam and .5 <= widths[i//2] / max(1, widths[j//2]) <= 2:
                nearest[i] = j
    return {i: j for i, j in nearest.items() if nearest.get(j) == i}, junctions, forks


def gaps(lat, lon, codes, masks):
    # Keep visits in source order. A river can pass through the same
    # projected cell twice or share it with an unrelated bend.
    east = 11.1195 * math.cos(math.radians(lat))

    def trace(index):
        path = []
        # Densify sparse segments before rounding to avoid jumping a cell.
        for x, y in lines[index].segmentize(.02).coords:
            r = (lat-y) * 11.1195 / math.sqrt(.75)
            q = (x-lon) * east - r/2
            u, v, w = round(q), round(r), round(-r-q)
            if abs(u-q) > max(abs(v-r), abs(w+r+q)):
                u = -v-w
            elif abs(v-r) > abs(w+r+q):
                v = -u-w
            if not path or path[-1] != (u, v):
                path.append((u, v))
        return path

    def face(a, b):
        step = b[0]-a[0], b[1]-a[1]
        return 1 << steps.index(step) if step in steps else 0

    def confluence(index, side, path):
        # Near a confluence the last arm may cross a tiny corner of
        # a third tile or double back. Keep the actual junction cell.
        # Require the preceding mapped neighbor on the same reach.
        target = path[-1]
        if masks.get(target, 0).bit_count() not in (1, 2):
            return
        if 2*index+side not in junctions:
            # A supplemental tributary may end on the interior of a
            # trunk. Check the endpoint against the unsimplified line.
            if index < len(widths):
                return
            point = Point(lines[index].coords[-side])
            # Coarser supplemental coordinates can miss the trunk by
            # part of a source pixel. Allow 200 m in local kilometres.
            def distance(k):
                return scale(lines[k], xfact=east*10, yfact=111.195,
                             origin=point).distance(point)
            if not any(k != index and distance(k) <= .2
                       for k in tree.query(point.buffer(.02))):
                return
        for i in range(len(path)-2, max(0, len(path)-5), -1):
            arm = path[i]
            mask = masks.get(arm, 0)
            if (mask.bit_count() == 1 and face(arm, target)
                    and not masks[target] & face(target, arm)
                    and mask != face(arm, target)
                    and any(mask == face(arm, prior)
                            for prior in path[max(0, i-3):i])):
                return arm, target

    def follow_corner(line, a, b):
        # Rounding can skip a sliver of a mapped bend. Follow the
        # surveyed face through that arm instead of leaving a spur.
        def crosses(x, y):
            edge = face(x, y)
            return edge and line.crosses(footprint(lat, lon, *x)[1][edge.bit_length()-1])

        if not crosses(a, b):
            for tip, trunk in ((a, b), (b, a)):
                if masks[tip].bit_count() != 1:
                    continue
                dq, dr = steps[masks[tip].bit_length()-1]
                bend = tip[0]+dq, tip[1]+dr
                if (masks.get(bend) == face(bend, tip)
                        and not masks[trunk] & face(trunk, bend)
                        and crosses(bend, trunk)):
                    return bend, trunk
        return a, b

    def adjacent(index, path):
        # Short reaches between confluences can occupy just two cells.
        # Require the traced crossing itself. At a branch, also confirm
        # both continuations, allowing one short corner detour per side.
        # Budget two skipped corner visits between both sides. An
        # out-and-back through the same corner counts as two.
        def detour(cell, outside, end):
            if not outside:
                return 0 if end in junctions else 3
            for offset, neighbor in enumerate(outside):
                if masks[cell] & face(cell, neighbor):
                    return min(2, offset)
            return 3

        for i, (a, b) in enumerate(zip(path, path[1:])):
            ma, mb = masks.get(a, 0), masks.get(b, 0)
            degrees = sorted((ma.bit_count(), mb.bit_count()))
            edge = face(a, b)
            if (not edge or ma & edge or mb & face(b, a)
                    or degrees not in ([1, 1], [1, 2])):
                continue
            before = path[max(0, i-4):i][::-1]
            after = path[i+2:i+6]
            if b in before or a in after:
                continue
            skipped = detour(a, before, 2*index) + detour(b, after, 2*index+1)
            if degrees[1] == 1 or skipped <= 2:
                yield tuple(sorted(follow_corner(lines[index], a, b)))

    result = set()
    crossings = set()
    junction_cells = set()
    window = box(lon-20/east, lat-1.8, lon+20/east, lat+1.8)
    for index in sorted(tree.query(window)):
        path = trace(index)
        crossings.update(adjacent(index, path))
        for side in range(2):
            if 2*index+side in forks:
                junction_cells.add(path[0])
            path.reverse()
            join = confluence(index, side, path)
            if join and join[::-1] not in result:
                result.add(join)
            if index >= len(widths):
                continue
            mate = seams.get(2*index+side)
            extension = []
            if mate is not None:
                extension = trace(mate//2)[::-1 if mate % 2 else 1]
            chain = path + extension
            for i in range(1, len(path)):
                start = chain[i]
                mask = masks.get(start, 0)
                if not mask or mask != face(start, chain[i-1]):
                    continue
                # Generalize shallow meanders, but never invent a cell.
                # Limit the search to three steps plus two out-and-back
                # detours. Each intermediate must be dry and visited.
                route = [start]
                for j in range(i+1, min(i+8, len(chain))):
                    cell = chain[j]
                    if cell in route or cell not in codes or codes[cell] & 3 in (1, 2):
                        break
                    if not face(route[-1], cell):
                        continue
                    if cell not in masks:
                        if len(route) <= 2:
                            route.append(cell)
                        continue
                    if cell == chain[i-1]:
                        break
                    # Only accept a target with a continuing mapped face,
                    # or a true confluence at the end of the reach.
                    if j+1 < len(chain):
                        if not masks[cell] & face(cell, chain[j+1]):
                            continue
                    elif mate is not None or 2*index+side not in junctions:
                        continue
                    if (len(route) > 1 or j >= len(path) or
                            (j == i+1 and j+1 < len(chain) and masks[cell].bit_count() <= 2)):
                        # Contract shallow detours between adjacent ends.
                        bridge = (start, cell) if face(start, cell) else tuple(route + [cell])
                        if bridge[::-1] not in result:
                            result.add(bridge)
                    break

    def redundant(route):
        # A proposed edge across an existing bend cannot compete for
        # an endpoint. The renderer already omits triangle shortcuts.
        if len(route) != 2:
            return False
        a, b = route
        return any(masks[a] & (1 << e) and masks[b] & face(b, (a[0]+q, a[1]+r))
                   for e, (q, r) in enumerate(steps))

    # A single tip cannot receive two competing routes unless three
    # surveyed arms actually meet inside that cell.
    routes = sorted(result)
    candidates = {p for p in crossings if p not in result and p[::-1] not in result}
    incident = defaultdict(int)
    for route in routes + list(candidates):
        if redundant(route):
            continue
        incident[route[0]] += 1
        incident[route[-1]] += 1
    for pair in sorted(candidates):
        if not redundant(pair) and all(incident[t] == 1 or t in junction_cells for t in pair):
            routes.append(pair)
    return routes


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
    return result, gaps(lat, lon, codes, masks)


seams, junctions, forks = reach_ends()
supplement = json.loads((ROOT / "scripts/physical-water-supplement.geojson").read_text())
lines.extend(LineString(f["geometry"]["coordinates"]) for f in supplement["features"]
             if f["geometry"]["type"] == "LineString")
tree = STRtree(lines)
with io.BytesIO() as out:
    for (x, y), data in sorted(buckets.items()):
        out.write(struct.pack("<hbH", x, y, len(data)))
        out.write(data)

    # -182 stores ordered gap routes including the two river ends.
    # -181 is outside the width-bucket longitude range. Each sparse
    # course record holds the projection center (microdegrees) and
    # the pairs of crossed faces (two set bits per traversal).
    for row in regions.values():
        paths, bridges = routes(*row)
        if bridges:
            out.write(struct.pack("<hiiH", -182, round(row[0]*1e6),
                                  round(row[1]*1e6), len(bridges)))
            for route in bridges:
                out.write(bytes([len(route)]))
                for q, r in route:
                    out.write(struct.pack("<bb", q, r))
        if paths:
            out.write(struct.pack("<hiiH", -181, round(row[0]*1e6),
                                  round(row[1]*1e6), len(paths)))
            for (q, r), masks in paths.items():
                out.write(struct.pack("<bbB", q, r, len(masks)))
                out.write(bytes(masks))

    (ROOT / "src/components/base/territory-3d/RiverWidths.bin").write_bytes(out.getvalue())
