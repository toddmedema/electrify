import type {
  GameType,
  GeneratorShoppingType,
  ModFacilityNameType,
  StorageShoppingType,
} from "../Types";
import { authoredScenario } from "./Scenarios";

/** The build catalogue for scenarios that reach back before modern plants and prices. */

type LegacyContext = Pick<GameType, "scenarioId" | "customScenario" | "date">;
export function usesPeriodTechnology(game: LegacyContext): boolean {
  return !!authoredScenario(game)?.periodTechnology;
}

export function getLegacyBuildBounds(
  game: LegacyContext & {
    campaign?: Pick<NonNullable<GameType["campaign"]>, "peakMW">;
  },
):
  | {
      minW: number;
      defaultW: number;
      maxW: number;
      /** The slider opens at defaultW rather than at the fleet's average plant. */
      opensAtDefault?: true;
    }
  | undefined {
  if (!usesPeriodTechnology(game)) return undefined;
  // The small first plant says nothing about the next order, and late terms outgrow
  // their inherited average.
  if (game.date.year < 1902)
    return {
      minW: 50000,
      defaultW: 50000,
      maxW: 500000,
      opensAtDefault: true,
    };
  if (game.date.year < 1942)
    return { minW: 50000, defaultW: 500000, maxW: 5000000 };
  const minW = 1000000;
  // Match the ordinary slider ceiling; the individual technology/site still owns its cap.
  const maxW = 8000000000;
  const peakMW = game.campaign?.peakMW;
  const targetW =
    peakMW !== undefined && Number.isFinite(peakMW) && peakMW > 0
      ? Math.max(minW, Math.min(maxW, peakMW * 1000000))
      : game.date.year < 1982
        ? 1000000
        : 5000000;
  let magnitudeW = minW;
  while (magnitudeW * 10 < targetW) magnitudeW *= 10;
  const defaultW = Math.min(
    maxW,
    [1, 2, 5, 10].find((leading) => leading * magnitudeW >= targetW)! *
      magnitudeW,
  );
  return { minW, defaultW, maxW, opensAtDefault: true };
}

/**
 * All cost inputs below are fictional utility-scale gameplay proxies in 2023 dollars. Early
 * quotes include implicit operating overhead because distribution is outside this model.
 * They are NOT inferred generator-only costs from Pearl Street's bundled district investment.
 * https://edison.rutgers.edu/images/archive/innovations/EL/PearlStreetHeadnote.pdf
 * Heat-rate anchors: ~138 Btu/Wh early steam (IURC glossary p84); national steam 11.699 in 1955
 * and 10.760 in 1960 (EIA A6). Intermediate steam efficiencies, fixed sizes, ramps,
 * lives and build times are authored assumptions, not additional observed historical anchors.
 * https://pubs.naruc.org/pub/DD7DB67E-1866-DAAC-99FB-36526B06C7C6#page=87
 * https://www.eia.gov/totalenergy/data/annual/txt/ptb1206.html
 */
function eraCost(
  quote: GeneratorShoppingType,
  referenceW: number,
  referenceCost: number,
  fixedShare = 0.15,
): number {
  return (
    referenceCost * (fixedShare + (1 - fixedShare) * (quote.peakW / referenceW))
  );
}

/** Physical project ceilings, shared by catalogue quotes and data-free save validation. */
export function legacyGeneratorMaxPeakW(
  game: LegacyContext,
  name: string,
): number | undefined {
  if (!usesPeriodTechnology(game)) return undefined;
  const year = game.date.year;
  if (name === "Coal" && year < 1942) return year < 1902 ? 500000 : 5000000;
  if (name === "Oil" && year < 1982) return 350000000;
  if (name === "Nuclear") return 100000000;
  if (name === "Natural Gas Peaker" && year < 1982) return 30000000;
  if (name === "Solar" && year < 2010)
    return year < 2000 ? 10000000 : 100000000;
  if (name === "Wind" && year < 2010)
    return year < 1990 ? 50000000 : year < 2000 ? 200000000 : 500000000;
  return undefined;
}

export function applyLegacyGeneratorEra(
  game: LegacyContext,
  quote: GeneratorShoppingType,
): void {
  if (!usesPeriodTechnology(game)) return;
  const year = game.date.year;
  if (quote.name === "Coal") {
    if (year < 1902) {
      quote.buildCost = eraCost(quote, 100000, 180000 * (304.702 / 9.9));
      quote.annualOperatingCost = quote.peakW * 0.3 * (304.702 / 9.9);
      quote.btuPerWh = 138;
      quote.yearsToBuild = 1;
      quote.spinMinutes = 60;
      quote.minimumStableOutput = 0.2;
      quote.lifespanYears = 20;
    } else if (year < 1942) {
      quote.buildCost = eraCost(quote, 1000000, 12000000);
      quote.annualOperatingCost = quote.peakW * 0.45;
      quote.btuPerWh = year < 1922 ? 35 : 16.5;
      quote.yearsToBuild = year < 1922 ? 2 : 3;
      quote.spinMinutes = 120;
      quote.minimumStableOutput = 0.2;
      quote.lifespanYears = 30;
    } else {
      // Oil and gas, rather than new coal stations, characterize this regional campaign.
      quote.available = false;
    }
    if (year < 1942) {
      quote.variableOperatingCostPerMWh = 0;
      quote.costPerStart = 0;
      quote.tracksStarts = false;
      quote.description =
        "Era steam proxy: high fuel use and operating overhead";
    }
  } else if (quote.name === "Hydro" && year < 1942) {
    const referenceW = year < 1902 ? 750000 : 5000000;
    quote.buildCost = eraCost(quote, referenceW, referenceW * 8);
    quote.annualOperatingCost = quote.peakW * 0.12;
    quote.yearsToBuild = 3;
  } else if (quote.name === "Oil" && year < 1982) {
    quote.available = year >= 1942;
    quote.buildCost = eraCost(quote, 100000000, 350000000);
    quote.annualOperatingCost = quote.peakW * 0.08;
    quote.btuPerWh = year < 1960 ? 11.7 : 10.76;
    quote.spinMinutes = 240;
    quote.minimumStableOutput = 0.2;
    quote.yearsToBuild = 3;
    quote.description =
      "Era oil-fired steam proxy: slow to change and exposed to fuel prices";
  } else if (quote.name === "Nuclear") {
    quote.available = year >= 1960 && year < 1976;
    quote.buildCost = eraCost(quote, 100000000, 850000000);
    quote.yearsToBuild = 6.5;
  } else if (quote.name === "Natural Gas Peaker" && year < 1982) {
    quote.available = year >= 1950;
    quote.buildCost = eraCost(quote, 10000000, 22000000);
    quote.yearsToBuild = 1.5;
  }
  const opens: Partial<Record<ModFacilityNameType, number>> = {
    Geothermal: 1960,
    "Natural Gas CC": 1990,
    Wind: 1982,
    "Offshore Wind": 2022,
    "Airborne Wind": 2028,
    Solar: 1983,
    Biomass: 1982,
  };
  const firstYear = Object.entries(opens).find(
    ([name]) => name === quote.name,
  )?.[1];
  if (firstYear !== undefined && year < firstYear) quote.available = false;
  // Conservative fictional project ceilings, rather than offering today's largest projects in
  // the first commercial year. Solar's 1980s megawatt scale is discussed in DOE's timeline:
  // https://www1.eere.energy.gov/solar/pdfs/solar_timeline.pdf
  quote.maxPeakW = legacyGeneratorMaxPeakW(game, quote.name) ?? quote.maxPeakW;
  if (quote.fuel === "Sun" && year < 1983) quote.available = false;
  if (quote.fuel === "Wind" && year < 1982) quote.available = false;
}

export function applyLegacyStorageEra(
  game: LegacyContext,
  quote: StorageShoppingType,
): void {
  if (!usesPeriodTechnology(game)) return;
  // Regional planning assumptions: San Luis opened in 1968; Helms in 1984. No Li-ion before 2009.
  // https://www.usbr.gov/projects/index.php?id=577
  if (quote.name === "Pumped Hydro" && game.date.year < 1968)
    quote.available = false;
}
