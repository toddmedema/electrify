import type { ScenarioFacilityType } from "../Types";

// Commissioning cohorts and modelling assumptions are documented in docs/landmark-tiles.md.
// Start dates select an inherited asset. A later calendar tick never grants a free plant.
export function landmarkPlant(locationId: string, year: number) {
  function plant(
    label: string,
    name: string,
    peakW: number,
    vintage: number,
    lifespanYears: number,
    hydroSiteId?: string,
  ) {
    if (year < vintage || year >= vintage + lifespanYears) return;
    const facility: ScenarioFacilityType = {
      assetId:
        locationId === "BurlingtonVT"
          ? "scenario-116-champlain-mcneil"
          : "landmark-" + locationId.toLowerCase(),
      label,
      name,
      peakW,
      initialAgeYears: year - vintage,
      ...(hydroSiteId && { hydroSiteId, fuel: "Hydro" as const }),
    };
    return {
      facility,
      lifespanYears,
      peakW,
      label,
      paused: locationId === "Cleveland" && year >= 2020,
    };
  }
  switch (locationId) {
    case "BurlingtonVT":
      return plant("McNeil", "Biomass", 50e6, 1984, 50);
    case "CAMountains":
      return plant("Loon Lake", "Hydro", 70e6, 1971, 80, "loon-lake-us");
    case "Copenhagen":
      return plant("CopenHill", "Biomass", 55e6, 2017, 30);
    case "Vienna":
      return year >= 2015
        ? plant("Spittelau", "Biomass", 16e6, 2015, 30)
        : plant("Spittelau", "Biomass", 6.4e6, 1971, 44);
    case "Manama":
      return plant("Bahrain World Trade Center", "Wind", 675000, 2008, 20);
    case "Anchorage":
      return plant("Fire Island", "Wind", 17.6e6, 2012, 25);
    case "Cleveland":
      return plant("Great Lakes Science Center", "Wind", 225000, 2006, 25);
    case "London":
      return year >= 2021
        ? plant("Battersea Energy Centre", "Natural Gas Peaker", 4e6, 2021, 40)
        : year <= 1983
          ? plant("Battersea B", "Coal", 146e6, 1953, 31)
          : undefined;
    case "Dublin":
      return year <= 2010
        ? plant(
            "Poolbeg",
            year < 1984 ? "Oil" : "Natural Gas Steam",
            510e6,
            1975,
            36,
          )
        : undefined;
  }
}

// Count the landmark inside the opening budget. Prefer the same technology, then
// the largest anonymous units. Keep storage, named obligations and other dams intact.
export function landmarkFleet(
  fleet: ScenarioFacilityType[],
  locationId: string,
  year: number,
) {
  const site = landmarkPlant(locationId, year);
  if (!site || fleet.some((f) => f.assetId === site.facility.assetId))
    return fleet;
  const dam = site.facility.hydroSiteId;
  let remaining = site.paused ? 0 : site.peakW;
  const candidates = fleet.filter(
    (f) =>
      !f.assetId &&
      !f.label &&
      !f.peakWh &&
      f.peakW &&
      (!f.hydroSiteId || f.hydroSiteId === dam) &&
      ((f.fuel !== "Hydro" && f.name !== "Hydro") ||
        (!!dam && f.hydroSiteId === dam)),
  );
  const priority = (f: ScenarioFacilityType) =>
    dam && f.hydroSiteId === dam
      ? 2
      : Number(f.name === site.facility.name || f.fuel === site.facility.name);
  const replacements = new Map<ScenarioFacilityType, number>();
  for (const f of candidates.sort(
    (a, b) => priority(b) - priority(a) || b.peakW! - a.peakW!,
  )) {
    if (remaining <= 0) break;
    const taken = Math.min(remaining, f.peakW!);
    replacements.set(f, f.peakW! - taken);
    remaining -= taken;
  }
  return [
    ...fleet.flatMap((f) => {
      const rest = replacements.get(f);
      return rest === undefined
        ? [f]
        : rest
          ? [
              {
                ...f,
                peakW: rest,
                assetId: "residual-" + locationId.toLowerCase(),
              },
            ]
          : [];
    }),
    site.facility,
  ];
}
