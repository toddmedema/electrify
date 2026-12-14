"""Convert pinned GRWL summary centerline zip to a compact WGS84 GeoJSON test input."""
import json
import math
import sys
from pathlib import Path

import shapefile

input_path = Path(sys.argv[1])
output_path = Path(sys.argv[2])


def decimate(coords):
    # Split antimeridian segments rather than unwrapping a continental bounding box.
    kept = []
    last = None
    for point in coords:
        lon, lat = (round(v, 5) for v in point)
        if last is None or abs(lon - last[0]) > 180:
            if len(kept) > 1:
                yield kept
            kept = [(lon, lat)]
        elif math.hypot((lon - kept[-1][0]) * math.cos(math.radians(lat)), lat - kept[-1][1]) >= 0.0025:
            kept.append((lon, lat))
        last = (lon, lat)
    if last is not None and kept[-1] != last:
        kept.append(last)
    if len(kept) > 1:
        yield kept


def features(reader):
    for shape_record in reader.iterShapeRecords():
        properties = shape_record.record.as_dict()
        if properties['lakeFlag'] not in (0, 2, 3):
            continue
        shape = shape_record.shape
        parts = list(shape.parts) + [len(shape.points)]
        for begin, end in zip(parts, parts[1:]):
            for coords in decimate(shape.points[begin:end]):
                yield {
                    'type': 'Feature',
                    'properties': {
                        'flag': int(properties['lakeFlag']),
                        'width': round(properties['width_med_']),
                    },
                    'geometry': {'type': 'LineString', 'coordinates': coords},
                }


with output_path.open('w') as output:
    json.dump({'type': 'FeatureCollection', 'features': list(features(shapefile.Reader(str(input_path))))},
              output, separators=(',', ':'))
