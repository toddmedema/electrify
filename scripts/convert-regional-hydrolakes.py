"""Convert HydroLAKES v1 shapefile polygons at and above a chosen mapped scale."""
import json
import sys

import shapefile
from shapely.geometry import mapping, shape


reader = shapefile.Reader(sys.argv[1], encoding='latin-1')
minimum_area = float(sys.argv[3])
def round_coordinates(coords):
    if coords and isinstance(coords[0], (int, float)):
        return [round(value, 5) for value in coords]
    return [round_coordinates(item) for item in coords]


fields = ['Hylak_id', 'Lake_name', 'Lake_area']
with open(sys.argv[2], 'w') as output:
    output.write('{"type":"FeatureCollection","features":[')
    first = True
    for record in reader.iterRecords(fields=fields):
        if record['Lake_area'] < minimum_area:
            continue
        original = shape(reader.shape(record.oid).__geo_interface__)
        simplified = original.simplify(0.0025, preserve_topology=True)
        geometry = mapping(simplified)
        if geometry["type"] not in ("Polygon", "MultiPolygon"):
            continue
        geometry["coordinates"] = round_coordinates(geometry["coordinates"])
        feature = {
            'type': 'Feature',
            'properties': record.as_dict(),
            'geometry': geometry,
        }
        if not first:
            output.write(',')
        first = False
        json.dump(feature, output, separators=(',', ':'))
    output.write(']}\n')
