"""Generate one ten-map batch from GeoNames cities500.zip (CC BY 4.0)."""
import argparse
import json
import math
import re
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("archive")
parser.add_argument("places")
parser.add_argument("batch", type=int, choices=range(1, 30))
args = parser.parse_args()
weather = json.loads(Path("public/data/weather/index.json").read_text())["cities"]
atlas = json.loads(Path("public/data/physical-solo-water-v5.json").read_text())
landmarks = {name: (int(q), int(r)) for name, q, r in re.findall(
    r'\["([^"]+)", \["\w+", (-?\d+), (-?\d+)\]\]',
    Path("src/data/LandmarkOffsets.ts").read_text())}
order = ["Delhi", *(key for key in weather if key != "Delhi")]
# US Census Gazetteer 2024, active incorporated places. Prefer these to
# unincorporated communities, but allow the latter on e.g. Hawaiian islands.
incorporated = defaultdict(list)
with zipfile.ZipFile(args.places) as archive:
    for line in archive.open(archive.namelist()[0]):
        fields = line.decode("latin1").split("\t")
        if fields[5] == "A":
            name = fields[3].rsplit(" ", 1)[0].casefold()
            incorporated[name].append(tuple(map(float, fields[-2:])))
bands = defaultdict(list)
with zipfile.ZipFile(args.archive) as archive:
    for line in archive.open("cities500.txt"):
        fields = line.decode().split("\t")
        if fields[7] not in {"PPL", "PPLC", "PPLA", "PPLA2", "PPLA3", "PPLA4"}:
            continue
        # Census of India 2011, Gautam Buddha Nagar district handbook p. 45.
        # The export repeats one estimate for both distinct census towns.
        population = {7279746: 637272, 6954929: 102054}.get(int(fields[0]), int(fields[14]))
        if population >= 500:
            lat, lon = map(float, fields[4:6])
            priority = fields[8] != "US" or any(
                abs(lat-y) + abs(lon-x) < 0.25
                for y, x in incorporated[fields[2].casefold()])
            name = fields[1]
            if fields[8] == "IN" or any(c.isalpha() and "LATIN" not in unicodedata.name(c, "") for c in name):
                name = fields[2]
            bands[math.floor(lat)].append((priority, population, int(fields[0]), name, lat, lon))


def radius(q, r):
    return max(abs(q), abs(r), abs(q + r))


def neighbors(q, r):
    for dq, dr in ((1, 0), (0, 1), (-1, 1), (-1, 0), (0, -1), (1, -1)):
        yield q + dq, r + dr


# Distinct adjacent cities verified during catalogue review. Their centers
# may share a 10 km cell with the hub or an intervening waterway.
adjacent = {"Detroit": {6182962}, "Seattle": {5786882}, "Portland": {5814616},
            "WhiteRiverJunctionVT": {5088597, 5087168}}


# Reviewed central districts and alternate names. Restrict ambiguous names
# to their own metro so they don't hide a distinct town on another map.
districts = {
    "MexicoCity": {"Iztapalapa", "Tlalpan"},
    "Toronto": {"Etobicoke"},
    "RioDeJaneiro": {"Barra da Tijuca"},
    "Brasilia": {"Ceilândia", "Samambaia", "Planaltina", "Gama", "São Sebastião"},
    "London": {"Barking", "Sutton", "Enfield Town", "Harrow"},
    "Rome": {"Acilia-Castel Fusano-Ostia Antica"},
    "Shanghai": {"Minhang", "Baoshan", "Songjiang", "Jiading", "Jinshan"},
    "Shenzhen": {"Bao'an", "Longgang"},
    "Beijing": {"Tongzhou", "Shunyi", "Daxing", "Fangshan", "Changping", "Liangxiang", "Badaling"},
    "Harare": {"Harare Western Suburbs"},
    "Delhi": {"Najafgarh", "Narela", "Kirari Sulemannagar"},
}


def normalized(name):
    return "".join(c for c in unicodedata.normalize("NFD", name.casefold()) if c.isalnum())


def select(key):
    close = adjacent.get(key, set())
    lat, lon, grid, *_ = atlas["regions"][key]
    home = weather[key]["name"].split(",")[0]
    size = atlas["radius"]
    cells = [(q, r) for q in range(-size, size + 1)
             for r in range(-size, size + 1) if radius(q, r) <= size]
    land = {cell for cell, code in zip(cells, grid.ljust(len(cells), "."))
            if ".123456789ABCDEFGHIJKLMNOPQRSTUV".index(code) % 4 == 0}
    # A seller separated by open water must include its own grid link.
    crossable = {cell for cell, code in zip(cells, grid.ljust(len(cells), "."))
                 if ".123456789ABCDEFGHIJKLMNOPQRSTUV".index(code) % 4 in (0, 3)
                 and radius(*cell) <= 18}
    reached = {(0, 0)}
    queue = [(0, 0)]
    for cell in queue:
        for step in neighbors(*cell):
            if step in crossable and step not in reached:
                reached.add(step)
                queue.append(step)
    candidates = []
    for band in range(math.floor(lat) - 2, math.floor(lat) + 3):
        for priority, pop, uid, name, y, x in bands[band]:
            # Match regionalProjection's 111.195 km per degree and 10 km spacing.
            r = (lat - y) * 11.1195 * 2 / math.sqrt(3)
            q = ((x - lon + 180) % 360 - 180) * 11.1195 * math.cos(math.radians(lat)) - r / 2
            if uid in close or 1.2 <= radius(q, r) <= 18.5:
                candidates.append((uid in close, priority, pop, uid, name, y, x, q, r))

    # Preserve space for connected land and labels. Reserve slots in each
    # distance band so a dense core doesn't crowd out the rest of the region.
    result = []
    names = {normalized(home), *(normalized(name) for name in districts.get(key, ()))}
    slots = [8, 7, 6]
    for local, _, pop, uid, name, y, x, q, r in sorted(candidates, reverse=True):
        # GeoNames also classifies some districts of the central city as towns.
        if uid in {6138671, 5280822, 7260806, 5405288, 4703496, 4684724}:
            continue
        if name in {"The Bronx", "Brooklyn", "Queens", "Staten Island", "North Stamford"}:
            continue
        if normalized(name) in names:
            continue
        # Noida adjoins Ghaziabad. Leave one spare hex elsewhere.
        spacing = 1 if local or uid == 7279746 else 2
        suitable = reached if local else land
        nearby = []
        for i in range(round(q) - 1, round(q) + 2):
            for j in range(round(r) - 1, round(r) + 2):
                if (i, j) not in suitable or (i, j) == landmarks.get(home):
                    continue
                if not (1 if local else 2) <= radius(i, j) <= 18:
                    continue
                dq, dr = i - q, j - r
                dist = dq * dq + dq * dr + dr * dr
                if dist > 1.44:
                    continue
                if all(radius(i - a, j - b) >= spacing for *_, a, b, _ in result):
                    nearby.append((dist, i, j))
        if not nearby:
            continue
        _, i, j = min(nearby)
        band = (radius(i, j) - 1) // 6
        if not slots[band]:
            continue
        slots[band] -= 1
        names.add(normalized(name))
        result.append([uid, name, y, x, pop, i, j, int((i, j) not in reached)])
    return [weather[key]["lat"], weather[key]["long"], result]


path = Path("public/data/neighbor-cities-v1.json")
data = json.loads(path.read_text()) if path.exists() else {}
start = (args.batch - 1) * 10
for key in order[start:start + 10]:
    data[key] = select(key)
    rows = data[key][2]
    assert len({(row[5], row[6]) for row in rows}) == len(rows)
    assert len({row[0] for row in rows}) == len(rows)
    print(key, len(rows), ", ".join(row[1] for row in rows))
path.write_text("{\n" + ",\n".join(
    f'  "{key}": {json.dumps(data[key], ensure_ascii=False)}'
    for key in order if key in data) + "\n}\n")
