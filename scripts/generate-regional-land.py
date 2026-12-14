"""Reduce World Bank WDI GDP/person downloads to Electrify land-price inputs.

See docs/regional-land-values.md for API URLs and data interpretation.
"""

import argparse
import json
import statistics
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
YEARS = (1960, 1970, 1980, 1990, 2000, 2005, 2010, 2015, 2020, 2023)
BASE_YEAR = YEARS[-1]
COUNTRY_CODES = {
    "Bahamas": "BHS",
    "Brunei": "BRN",
    "DR Congo": "COD",
    "Egypt": "EGY",
    "Hong Kong": "HKG",
    "Iran": "IRN",
    "Ivory Coast": "CIV",
    "Laos": "LAO",
    "Puerto Rico": "PRI",
    "Russia": "RUS",
    "South Korea": "KOR",
    "Syria": "SYR",
    "Taiwan": "TWN",
    "Turkey": "TUR",
    "Venezuela": "VEN",
    "Vietnam": "VNM",
}


def load_series(path, codes):
    values = defaultdict(dict)
    metadata, rows = json.loads(path.read_text())
    if metadata["pages"] != 1:
        raise ValueError(f"{path} contains only one page of World Bank data")
    for row in rows:
        code = row["countryiso3code"]
        codes.setdefault(row["country"]["value"], code)
        if row["value"] is not None and row["value"] > 0:
            values[code][int(row["date"])] = row["value"]
    return values


def market(city):
    if city.get("admin") == "Puerto Rico":
        return "Puerto Rico"
    if city["id"] == "HongKong":
        return "Hong Kong"
    return city["country"]


def nearest_year(values, year):
    return min(values, key=lambda other: (abs(other - year), other > year))


def real_ratios(values):
    if not values:
        return None
    base = values[nearest_year(values, BASE_YEAR)]
    return [round(values[nearest_year(values, year)] / base, 4) for year in YEARS]


def build_inputs(cities, nominal, real, codes):
    markets = {}
    locations = {}
    for city_id, city in sorted(cities.items()):
        country = market(city)
        markets.setdefault(country, city["region"])
        locations[city_id] = {
            "lat": city["lat"],
            "long": city["long"],
            "economy": country,
            "region": city["region"],
        }

    profiles = {}
    for country, region in sorted(markets.items()):
        code = codes[country]
        observations = nominal[code]
        sample_year = nearest_year(observations, BASE_YEAR) if observations else None
        income = observations[sample_year] if sample_year is not None else None
        nominal_source = sample_year
        if country == "Taiwan":
            income = 32444  # DGBAS, 2023 GDP per person in USD.
            nominal_source = "DGBAS 2023"
        trend = real_ratios(real[code])
        profiles[country] = (income, trend, nominal_source, region)

    records = {}
    for country, (income, trend, nominal_source, region) in profiles.items():
        peers = [profile for profile in profiles.values() if profile[3] == region]
        if income is None:
            nominal_source = "regional median"
            income = statistics.median(peer[0] for peer in peers if peer[0] is not None)
        trend_source = "World Bank"
        if trend is None:
            trend_source = "regional median"
            trend = [
                round(
                    statistics.median(
                        peer[1][index] for peer in peers if peer[1] is not None
                    ),
                    4,
                )
                for index in range(len(YEARS))
            ]
        records[country] = {
            "nominalIncome": round(income),
            "realIncome": trend,
            "nominalSource": nominal_source,
            "realSource": trend_source,
        }
    return {"years": YEARS, "economies": records, "locations": locations}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("nominal", type=Path, help="WDI NY.GDP.PCAP.CD JSON response")
    parser.add_argument("real", type=Path, help="WDI NY.GDP.PCAP.KD JSON response")
    args = parser.parse_args()
    codes = COUNTRY_CODES.copy()
    nominal = load_series(args.nominal, codes)
    real = load_series(args.real, codes)
    cities = json.loads((ROOT / "public/data/weather/index.json").read_text())["cities"]
    data = build_inputs(cities, nominal, real, codes)
    destination = ROOT / "src/data/RegionalLandInputs.json"
    destination.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
