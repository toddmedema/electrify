#!/usr/bin/env python3
"""Sample the regional map's 10 km hexes. See docs/regional-maps.md for the inputs."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
from math import cos, radians, sqrt
from pathlib import Path
import subprocess
from urllib.parse import urlencode
from urllib.request import urlopen
from xml.etree import ElementTree

import numpy as np
import rasterio
from rasterio.transform import rowcol
from rasterio.windows import Window

ROOT = Path(__file__).resolve().parents[1]
RADIUS = 12
KM_PER_DEGREE = 111.195
LAND_COVER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com"
COVER_PREFIX = "v200/2021/map/ESA_WorldCover_10m_2021_v200_"
# Sample inside the hex at one-sixth of its width. The same projection aligns the water atlas.
OFFSETS = np.array([
    (east / 6, north / 6)
    for east in range(-3, 4)
    for north in range(-3, 4)
    if abs(north) <= (6 - abs(east)) / sqrt(3)
])


def hexes(radius):
    return np.array([
        (q, r)
        for q in range(-radius, radius + 1)
        for r in range(max(-radius, -radius - q), min(radius, radius - q) + 1)
    ])


def raster_samples(dataset, longitude, latitude):
    rows, columns = rowcol(dataset.transform, longitude.ravel(), latitude.ravel())
    rows = np.clip(rows.reshape(latitude.shape), 0, dataset.height - 1)
    columns = np.clip(columns.reshape(longitude.shape), 0, dataset.width - 1)
    values = np.zeros(rows.shape, dtype=dataset.dtypes[0])
    # Split at the antimeridian so a local board never reads a world-spanning window.
    for part in (longitude < 0, longitude >= 0):
        if not part.any():
            continue
        y, x = rows[part], columns[part]
        top, left = int(y.min()), int(x.min())
        window = Window(left, top, int(x.max()) - left + 1, int(y.max()) - top + 1)
        data = dataset.read(1, window=window)
        values[part] = data[y - top, x - left]
    return values


def cover_keys():
    keys = set()
    query = {"list-type": "2", "prefix": COVER_PREFIX}
    namespace = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}
    while True:
        with urlopen(f"{LAND_COVER}/?{urlencode(query)}", timeout=30) as response:
            page = ElementTree.parse(response)
        keys.update(item.text for item in page.findall(".//s3:Key", namespace))
        token = page.findtext("s3:NextContinuationToken", namespaces=namespace)
        if not token:
            return keys
        query["continuation-token"] = token


def cover_samples(longitudes, latitudes):
    # Each WorldCover COG covers 3 x 3 degrees. Its coarsest overview is about 600 m.
    tile_lon = np.floor(longitudes / 3).astype(int) * 3
    tile_lat = np.floor(latitudes / 3).astype(int) * 3
    identifiers = (tile_lat + 90) * 360 + (tile_lon + 180)
    keys = cover_keys()
    flattened = identifiers.ravel()
    ordered = np.argsort(flattened)
    groups = np.split(ordered, np.flatnonzero(np.diff(flattened[ordered])) + 1)

    def read_tile(group):
        y, x = divmod(int(flattened[group[0]]), 360)
        y, x = y - 90, x - 180
        name = f"{'N' if y >= 0 else 'S'}{abs(y):02}{'E' if x >= 0 else 'W'}{abs(x):03}"
        key = f"{COVER_PREFIX}{name}_Map.tif"
        if key not in keys:  # WorldCover omits open-ocean tiles.
            return group, 0
        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY=3):
            with rasterio.open(f"{LAND_COVER}/{key}", overview_level=5) as dataset:
                return group, raster_samples(dataset, longitudes.ravel()[group], latitudes.ravel()[group])

    cover = np.zeros(flattened.shape, dtype=np.uint8)
    with ThreadPoolExecutor(max_workers=12) as pool:
        for group, values in pool.map(read_tile, groups):
            cover[group] = values
    return cover.reshape(identifiers.shape)


def ground_climate(climates, trees):
    # Köppen–Geiger legend codes. Observed tree cover distinguishes wooded, dry-summer
    # climates such as Puget Sound from open, dry-summer ground such as the Bay Area.
    if climates in (4, 5):
        return "arid"
    if climates in (3, 6, 7, 8, 9, 10):
        return "lush" if climates in (8, 9, 10) and trees >= 0.38 else "dry"
    if climates in (1, 2) or trees >= 0.42:
        return "lush"
    return "temperate"


def classify_cell(elevation, cover, climate):
    submerged = (elevation < -5) & np.isin(cover, [0, 80])
    if submerged.mean() >= 0.8:
        return "o"
    land = (cover != 80) & ((elevation >= 0) | (cover != 0))
    if np.count_nonzero(land) < 5:
        return "."
    low, high = np.percentile(elevation[land], [10, 90])
    if high - low >= 450:
        return "m"
    if high - low >= 75:
        return "h"
    known_cover = land & (cover != 0)
    local_climates = climate[land & (climate != 0)]
    desert = len(local_climates) and np.isin(local_climates, [4, 5]).mean() >= 0.5
    if not desert and known_cover.any() and np.isin(cover[known_cover], [10, 95]).mean() >= 0.45:
        return "f"
    return "."


def sample_coordinates(cities, cells, tile_km):
    q, r = cells.T
    east = (q + r / 2)[:, None] + OFFSETS[:, 0]
    north = (-r * sqrt(3) / 2)[:, None] + OFFSETS[:, 1]
    longitude, latitude = [], []
    for _, city in cities:
        scale = max(1, KM_PER_DEGREE * cos(radians(city["lat"])))
        longitude.append((city["long"] + east * tile_km / scale + 180) % 360 - 180)
        latitude.append(city["lat"] + north * tile_km / KM_PER_DEGREE)
    return np.array(longitude), np.array(latitude)


def write_atlas(filename, radius, tile_km, regions):
    output = ROOT / "src/data" / filename
    output.write_text(json.dumps({"radius": radius, "tileKm": tile_km, "regions": regions}, separators=(",", ":")) + "\n")
    subprocess.run(
        ["node", "node_modules/prettier/bin/prettier.cjs", "--write", str(output)],
        cwd=ROOT,
        check=True,
    )


def generate_urban(water, cities):
    # Vehicle roads and isolated buildings are too small to change a 10 km tile.
    # Require several independent built-up samples and at least 20% of sampled land.
    radius, tile_km = water["radius"], water["tileKm"]
    longitude, latitude = sample_coordinates(cities, hexes(radius), tile_km)
    print(f"Sampling built-up land for {len(cities)} cities", flush=True)
    cover = cover_samples(longitude, latitude)
    built = np.count_nonzero(cover == 50, axis=-1)
    land = np.count_nonzero((cover != 0) & (cover != 80), axis=-1)
    urban = (built >= 4) & (5 * built >= land)
    regions = {
        id_: "".join("u" if cell else "." for cell in cells).rstrip(".")
        for (id_, _), cells in zip(cities, urban)
    }
    write_atlas("RegionalUrban.json", radius, tile_km, regions)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("relief", nargs="?", help="NOAA ETOPO 2022 60 arc-second surface elevation GeoTIFF")
    parser.add_argument("climate", nargs="?", help="Stanford's Beck et al. 1991–2020 climate zone GeoTIFF")
    parser.add_argument("--urban-only", action="store_true", help="Generate only the urban atlas")
    args = parser.parse_args()
    water = json.loads((ROOT / "src/data/RegionalWater.json").read_text())
    tile_km = water["tileKm"]
    cities = sorted(json.loads((ROOT / "public/data/weather/index.json").read_text())["cities"].items())
    if args.urban_only:
        generate_urban(water, cities)
        return
    if not args.relief or not args.climate:
        parser.error("relief and climate inputs are required outside --urban-only")

    cells = hexes(RADIUS)
    q, r = cells.T
    longitude, latitude = sample_coordinates(cities, cells, tile_km)
    print(f"Sampling WorldCover for {len(cities)} cities", flush=True)
    cover = cover_samples(longitude, latitude)
    print("Sampling relief and climate", flush=True)
    central = np.maximum.reduce([np.abs(q), np.abs(r), np.abs(q + r)]) <= 2
    regions = {}
    with rasterio.open(args.relief) as relief_grid, rasterio.open(args.climate) as climate_grid:
        for index, (id_, city) in enumerate(cities):
            x, y = longitude[index], latitude[index]
            elevation = raster_samples(relief_grid, x, y)
            climate = raster_samples(climate_grid, x, y)
            vegetation = cover[index]
            central_land = vegetation[central]
            land_cover = central_land[~np.isin(central_land, [0, 80])]
            trees = np.isin(land_cover, [10, 95]).mean() if land_cover.size else 0
            zones = [int(code) for code in climate[central].ravel() if code]
            primary_zone = Counter(zones).most_common(1)[0][0] if zones else 0
            terrain = "".join(
                classify_cell(heights, land_use, zone)
                for heights, land_use, zone in zip(elevation, vegetation, climate)
            )
            regions[id_] = [city["lat"], city["long"], ground_climate(primary_zone, trees), terrain.rstrip(".")]
    write_atlas("RegionalTerrain.json", RADIUS, tile_km, regions)


if __name__ == "__main__":
    main()
