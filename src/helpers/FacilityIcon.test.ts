import { facilityIconSrc } from "./FacilityIcon";
import type { FacilityOperatingType } from "../Types";

const plant = (fields: Partial<FacilityOperatingType>) =>
  fields as FacilityOperatingType;

it("draws a named plant with its technology's icon", () => {
  expect(facilityIconSrc(plant({ name: "McNeil", fuel: "Biomass" }))).toBe(
    "/images/biomass.svg",
  );
  expect(
    facilityIconSrc(plant({ name: "Chernobyl Unit 1", fuel: "Uranium" })),
  ).toBe("/images/nuclear.svg");
  expect(
    facilityIconSrc(
      plant({
        name: "Poolbeg",
        fuel: "Natural Gas",
        gasCycle: "steam",
      }),
    ),
  ).toBe("/images/natural gas steam.svg");
});

it("keeps a legacy gas plant without a recorded cycle on its own icon", () => {
  expect(
    facilityIconSrc(plant({ name: "Natural Gas CC", fuel: "Natural Gas" })),
  ).toBe("/images/natural gas cc.svg");
  expect(
    facilityIconSrc(plant({ name: "Natural Gas Steam", fuel: "Natural Gas" })),
  ).toBe("/images/natural gas steam.svg");
});
