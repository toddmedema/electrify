import { facilityAcreage } from "./FacilityAcreage";

it("scales plant acreage with nameplate power and uses the project year's solar density", () => {
  const solar = { name: "Solar", peakW: 10e6 };
  expect(facilityAcreage(solar, 2011)).toBe(80);
  expect(facilityAcreage(solar, 2026)).toBe(65);
  expect(facilityAcreage({ ...solar, peakW: 100e6 }, 2026)).toBe(650);
});

it("uses a minimum parcel for small projects and energy capacity for storage", () => {
  expect(facilityAcreage({ name: "Natural Gas CC", peakW: 1e6 }, 2026)).toBe(
    0.5,
  );
  expect(
    facilityAcreage({ name: "Battery", peakW: 150e6, peakWh: 600e6 }, 2026),
  ).toBe(12);
  expect(
    facilityAcreage(
      { name: "Iron air battery", peakW: 10e6, peakWh: 1e9 },
      2030,
    ),
  ).toBe(4);
});

it("recognizes spelling variants and leaves unknown technologies unpriced", () => {
  expect(
    facilityAcreage({ name: "Natural Gas Combined-Cycle", peakW: 100e6 }, 2026),
  ).toBe(5);
  expect(
    facilityAcreage({ name: "constructor", peakW: 1e6 }, 2026),
  ).toBeUndefined();
});
