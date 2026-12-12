import { regionalLandPricePerAcre } from "./RegionalLandValues";
import catalogue from "../../public/data/weather/index.json";

const { LA, Lagos, Chicago } = catalogue.cities;

it("uses its surveyed metro levels and distinct open land", () => {
  expect(regionalLandPricePerAcre(LA, 2023, true)).toBe(1_000_000);
  expect(regionalLandPricePerAcre(LA, 2023, false)).toBe(6_000);
});

it("uses a country proxy for unsurveyed cities", () => {
  expect(regionalLandPricePerAcre(Chicago, 2023, true)).toBe(260_000);
  expect(regionalLandPricePerAcre(Lagos, 2023, true)).toBeLessThan(
    regionalLandPricePerAcre(Chicago, 2023, true),
  );
});

it("prices historical real land and lets the economy handle future inflation", () => {
  const early = regionalLandPricePerAcre(LA, 1980, true);
  const modern = regionalLandPricePerAcre(LA, 2023, true);
  expect(early).toBeGreaterThan(650_000);
  expect(early).toBeLessThan(750_000);
  expect(regionalLandPricePerAcre(LA, 2050, true)).toBe(modern);
});

it("has positive estimates in the catalogue and avoids misidentifying mod locations", () => {
  for (const city of Object.values(catalogue.cities)) {
    const open = regionalLandPricePerAcre(city, 1980, false);
    expect(open).toBeGreaterThan(0);
    expect(regionalLandPricePerAcre(city, 1980, true)).toBeGreaterThan(open);
  }
  expect(regionalLandPricePerAcre({ ...LA, lat: 1, long: 1 }, 2023, true)).toBe(
    260_000,
  );
});
