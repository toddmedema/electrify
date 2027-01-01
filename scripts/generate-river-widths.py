"""Pack GRWL V01.01 reaches for rendering. See docs/regional-maps.md."""
from collections import defaultdict
import json
import math
from pathlib import Path
import struct
import sys

import shapefile
from shapely import LineString, box

ROOT = Path(__file__).resolve().parents[1]
regions = json.loads((ROOT / "public/data/physical-solo-water-v5.json").read_text())["regions"]
coverage = set()
for lat, lon, *_ in regions.values():
    north = 205 / 111.195
    east = north / math.cos(math.radians(abs(lat) + north))
    for y in range(math.floor(lat - north), math.ceil(lat + north)):
        for x in range(math.floor(lon - east), math.ceil(lon + east)):
            coverage.add(((x + 180) % 360 - 180, y))

# Local coordinates in 1/250 degree steps fit in bytes. Store only
# classes above the minimum stroke. Pack class and point count into a single byte.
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

with (ROOT / "src/components/base/territory-3d/RiverWidths.bin").open("wb") as out:
    for (x, y), data in sorted(buckets.items()):
        out.write(struct.pack("<hbH", x, y, len(data)))
        out.write(data)
