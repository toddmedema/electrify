import type { ProjectSelection } from "../helpers/ProjectBuild";
import {
  generatorMaxPeakW,
  storageMaxPeakWh,
  storagePowerW,
} from "./FacilityCapacity";
import { availableTerritorySpecialSites } from "./Territories";
import {
  isSoloRegionalGame,
  isUtilityExpansionGame,
} from "../helpers/ExpansionContext";
import {
  multiplayerBuildAvailability,
  multiplayerHydroAvailability,
} from "../helpers/MultiplayerTerritory";
import { FACILITY_FUELS } from "./FacilityFuels";
import { gasHeatRate } from "./GasPlantVintages";
import {
  getHydroAvailability,
  getHydroSite,
  isConventionalHydro,
  validHydroCapacity,
} from "./HydroSites";
import { regionalOffMapHydroSites } from "../helpers/RegionalMap";
import {
  batteryYearsToBuild,
  naturalGasCCYearsToBuild,
  naturalGasYearsToBuild,
} from "../helpers/BuildLeadTime";
import { LCWH } from "../helpers/Financials";
import { facilityLandMarket } from "../helpers/FacilityLand";
import { buildStorySnapshot } from "../helpers/Story";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../helpers/DateTime";
import { hasFuelPrices } from "./FuelPrices";
import { getCostTableDeflator, getInflationIndex, hasEconomy } from "./Economy";
import { DIFFICULTIES } from "../Constants";
import { costBetween } from "../helpers/Math";
import { facilityModifier, modScaledValue } from "../helpers/ScenarioMod";
import { applyLegacyGeneratorEra, applyLegacyStorageEra } from "./LegacyEra";
import {
  GameType,
  FacilityShoppingType,
  GeneratorShoppingType,
  StorageShoppingType,
  TerritoryId,
  TerritoryTileId,
  isStorage,
} from "../Types";
import {
  getAirborneWindCapacityFactor,
  getOffshoreWindCapacityFactor,
  getWindCapacityFactor,
  getSolarCapacityFactor,
} from "../helpers/Energy";
import { basinWeatherId, hasOffshoreWind } from "./Weather";
import { HYDRO_TARGET_CAPACITY_FACTOR, hydroSizing } from "../helpers/Hydro";
import {
  getViableLocationCount,
  getViableLocationsRemaining,
} from "./FacilitySites";
import { resolveStoryAtDate, combineStoryEffects } from "./WorldEvents";
import { scenarioRules } from "../helpers/ScenarioRules";
import { getScenario } from "./Scenarios";
import {
  applyDefaultResilience,
  withResilienceOptions,
} from "../helpers/Hazards";
import {
  requestedFacilitySize,
  validResilienceRecord,
} from "../helpers/BuildValidation";
import { pow } from "../helpers/Pow";
import { exp, log10 } from "../helpers/Libm";
import {
  availableTerritoryTiles,
  hasTerritoryNetwork,
  preferredTerritoryBuildTile,
} from "../helpers/TerritoryTiles";
import {
  getTerrainModifiers,
  isOceanWindTile,
} from "../helpers/TerrainModifiers";

export { airborneWindMaxPeakW } from "./FacilityCapacity";

/**
 * What a dollar in the tables below is worth by the time the game reaches this month. The tables
 * are in 2023 dollars (COST_TABLE_DOLLAR_YEAR); the exponents that remain are technology trends,
 * not price levels. A run that opens before 2023 has them deflated into its starting year's own
 * dollars with recorded CPI-U, because its fuel prices and retail rates are that year's nominal
 * values too. From there the game's own inflation index carries them forward.
 *
 * The custom game screen asks what can be built before any game has loaded the economic data,
 * so an unloaded index is 1 rather than a thrown error - the same reason hasFuelPrices exists.
 */
function getCostInflation(state: GameType): number {
  return (
    getCostTableDeflator(state.startingYear) *
    (hasEconomy()
      ? getInflationIndex(state.date, state.startingYear, state.seed)
      : 1)
  );
}

// Offshore wind is the only technology here whose real costs rose before learning won: projects
// moved into deeper water and farther from shore, taking European capex from about EUR1.5m/MW in
// 2000 to EUR4m/MW in 2010. IRENA's global average then fell from $5,409/kW in 2010 to $2,800/kW
// in 2023. Peak the curve in 2010 and floor its early side so tiny first-generation farms do not
// become a historical bargain. Like onshore wind and solar, learning stops at the edge of the
// outlook rather than halving forever: 2030 lands ~28% below 2023, in line with IRENA and NREL ATB
// moderate fixed-bottom projections of a 25-30% decline by 2030-2035.
const OFFSHORE_LEARNING_END_YEAR = 2030;
function offshoreEraMultiple(year: number): number {
  return year <= 2010
    ? Math.max(1.64, 1.82 * pow(2, (year - 2010) / 9))
    : 1.82 * pow(2, (2010 - Math.min(year, OFFSHORE_LEARNING_END_YEAR)) / 15);
}

// EIA's 2020 capital-cost study is in 2019 dollars and its AEO 2025 study is in 2023
// dollars. IRENA's renewable-cost snapshots are in 2020 and 2024 dollars. Normalize the
// older observations before treating what remains as a technology trend. The ratios are
// annual-average CPI-U from BLS, not the game's inflation: that is applied separately below.
const CPI_2019_TO_2023 = 304.702 / 255.657;
const CPI_2020_TO_2024 = 313.689 / 258.811;
const CPI_2015_TO_2023 = 304.702 / 237.017;
const CPI_2025_TO_2023 = 304.702 / 321.943;
// NREL's 500-1,300 MW supercritical-coal class reports $54/MW-start of capitalized
// cycling/maintenance plus $5.81/MW-start of other startup operations, in 2011 dollars.
const CPI_2011_TO_2023 = 304.702 / 224.939;
const COAL_START_COST_PER_MW_2023 = (54 + 5.81) * CPI_2011_TO_2023;
// The same NREL study's lower-bound median hot start for a gas combined cycle (GT, HRSG and
// steam turbine) is $35/MW-start of capital and maintenance cost, 2011$. It reports no separate
// other-start cost for combined cycles, and EIA folds the plant's routine turbine maintenance into
// variable O&M, so this is the cycling damage alone.
const GAS_CC_START_COST_PER_MW_2023 = 35 * CPI_2011_TO_2023;
const GAS_STEAM_START_COST_PER_MW_2023 = 36 * CPI_2011_TO_2023;

// EIA's directly matched 340 kW commercial Oil reciprocating-engine case, normalized from
// 2015$ to 2023$ with annual-average CPI-U. These stay separate because fixed service is paid for
// standing capacity while use-driven service and consumables follow the MWh actually generated.
export const OIL_FIXED_OPERATING_COST_PER_KW_YEAR = 24 * CPI_2015_TO_2023;
export const OIL_VARIABLE_OPERATING_COST_PER_MWH = 20 * CPI_2015_TO_2023;

// Representative steady-state turndown limits. These are deliberately technology-level inputs,
// not claims that every individual unit has the same operating envelope. The GE Energy/HNEI
// ancillary-services study reports 35-40% for coal and biomass, 12-15% for geothermal, 15-70%
// for heavy-duty simple-cycle gas turbines and 50% for reciprocating engines. NREL production-
// cost studies commonly model coal/nuclear and gas units in the 30-60% range. Midpoints keep the
// gameplay legible while preventing a nominally online thermal plant from idling at trace output.
// A combined cycle sits a little lower than a lone peaking turbine because it can turn down one
// of several turbines, but NREL's cycling-cost study notes that emissions limits often keep a
// combined cycle from following load below 50%, so it stays close.
export const MINIMUM_STABLE_OUTPUT_BY_FACILITY: Readonly<
  Record<string, number>
> = {
  Coal: 0.4,
  Nuclear: 0.5,
  "Natural Gas Peaker": 0.5,
  "Natural Gas Steam": 0.4,
  "Natural Gas CC": 0.45,
  Oil: 0.5,
  Biomass: 0.4,
  Geothermal: 0.15,
  "Enhanced Geothermal": 0.15,
};

/**
 * Preserve economies of scale while making the cited reference plant land on its published
 * overnight cost. The fixed share of the reference project is per technology, because scale
 * economies are: modular solar and wind barely have any (LBNL's utility-scale solar and land-
 * based wind reports put 5-20 MW projects only ~10-40% above 100+ MW ones), large thermal and
 * hydro sites far more. The old flat 25% made a 10 MW solar farm cost 4.5x its reference per W.
 */
// Levelized costs discount capital at the company's own borrowing rate; this stands in only
// where no rate is known yet (a quote made before the game has one).
const DEFAULT_LCOE_DISCOUNT_RATE = 0.07;

export const BUILD_COST_FIXED_SHARE = {
  solar: 0.01,
  wind: 0.02,
  offshoreWind: 0.03,
  airborneWind: 0.05,
  thermal: 0.12, // Coal, nuclear and gas
  hydroGeothermal: 0.15,
  // Biomass and oil keep the older quarter: small biomass plants have notoriously poor scale
  // economies, and the oil reference is already a 3 MW engine plant.
  default: 0.25,
};

function scaledBuildCost(
  costPerW: number,
  referencePeakW: number,
  peakW: number,
  fixedShare = BUILD_COST_FIXED_SHARE.default,
): number {
  return costPerW * (fixedShare * referencePeakW + (1 - fixedShare) * peakW);
}

/**
 * Embodied emissions from building one watt of a technology, in the year it is bought. See
 * docs/construction-emissions.md for the sources behind every figure and for why the exclusions
 * are drawn where they are.
 *
 * Mature technologies hold flat. The three that do not -- solar, batteries and enhanced
 * geothermal -- decay toward a floor rather than by a flat annual percentage, because a constant
 * rate compounds a 50 year run down past what the required mass of steel, concrete and silicon
 * can physically emit. The floor is the part no amount of clean electricity removes: clinker
 * calcination is a chemical reaction, primary aluminium consumes its carbon anode, silicon is
 * won by carbothermic reduction, and a drilling rig burns diesel.
 */
export function constructionKgco2eCurve(
  year: number,
  base: number,
  referenceYear: number,
  declineK: number,
  floor: number,
): number {
  if (declineK <= 0 || year <= referenceYear) return base;
  return floor + (base - floor) * exp(-declineK * (year - referenceYear));
}

/** 2023 reference, re-based to 2025 so the whole dataset shares one vintage. */
function solarConstructionKgco2ePerW(year: number): number {
  return constructionKgco2eCurve(year, 0.6, 2025, 0.055, 0.12);
}

/**
 * Published battery figures fell about 12%/yr from 2017, but only around 60% of that is real
 * manufacturing improvement -- the rest corrected over-conservative early estimates and banked
 * the one-time shift from nickel-cobalt chemistries to LFP. Neither of those repeats, so the
 * forward rate is the 3-4%/yr this curve starts at, not the headline.
 */
function batteryConstructionKgco2ePerWh(year: number): number {
  return constructionKgco2eCurve(year, 0.08, 2025, 0.045, 0.025);
}

/**
 * Metres drilled per megawatt, not metres per well, governs this. Published EGS assessments
 * describe 5 MW plants on 5-6 km wells; a modern horizontal field reaches the same capacity with
 * roughly a quarter of the drilling, and that gap is still closing.
 */
function enhancedGeothermalConstructionKgco2ePerW(year: number): number {
  return constructionKgco2eCurve(year, 1.0, 2025, 0.12, 0.38);
}

/**
 * Fixed non-fuel O&M for standing capacity. Variable O&M is a separate per-MWh field charged on
 * actual output, so an idle or paused plant does not pay it and the keep-online versus restart
 * decision sees it.
 */
function fixedOperatingCost(
  peakW: number,
  fixedDollarsPerKWYear: number,
): number {
  return (fixedDollarsPerKWYear / 1000) * peakW;
}

function windCostPerW2024(year: number): number {
  const cost2020 = 1.355 * CPI_2020_TO_2024;
  if (year < 2020) {
    // Preserve the established long-run historical learning curve, but anchor it to IRENA's
    // inflation-normalized 2020 observation.
    return cost2020 * pow(3, (2020 - year) / 40);
  }
  if (year <= 2024) {
    return costBetween(year, 2020, cost2020, 2024, 1.041);
  }
  // IRENA's five-year outlook reaches $861/kW; stop there instead of allowing an exponential
  // learning curve to make mature wind farms approach zero cost in long games.
  return costBetween(year, 2024, 1.041, 2029, 0.861);
}

function solarCostPerW2024(year: number): number {
  const cost2020 = 0.883 * CPI_2020_TO_2024;
  if (year < 2020) {
    return cost2020 * pow(2, (2020 - year) / 8);
  }
  if (year <= 2024) {
    return costBetween(year, 2020, cost2020, 2024, 0.691);
  }
  // IRENA's five-year outlook reaches $388/kW.
  return costBetween(year, 2024, 0.691, 2029, 0.388);
}

function hydroCostPerW2024(year: number): number {
  return costBetween(year, 2020, 1.87 * CPI_2020_TO_2024, 2024, 2.267);
}

function geothermalCostPerW2024(year: number): number {
  return costBetween(year, 2020, 4.468 * CPI_2020_TO_2024, 2024, 4.015);
}

// Before 2020, installed cost doubles every 4.5 years back in time: about $2/Wh in 2010, in line
// with BNEF's ~$1,100-1,400/kWh pack prices then (real) plus balance of system. Clamping to the
// 2020 cost handed the 2000s scenarios modern storage at a quarter of its price.
const BATTERY_PRE_2020_DOUBLING_YEARS = 4.5;

function batteryCostPerWh2024(year: number): number {
  const cost2020 = 0.345 * CPI_2020_TO_2024;
  if (year < 2020) {
    // exp rather than a power: V8's exp is platform-independent (fdlibm)
    return (
      cost2020 *
      exp(((2020 - year) / BATTERY_PRE_2020_DOUBLING_YEARS) * Math.LN2)
    );
  }
  return costBetween(year, 2020, cost2020, 2024, 0.192);
}

// The curves above are anchored on IRENA's (and NREL's) 2024-dollar observations. Every table
// here is priced in 2023 dollars, the EIA AEO2025 vintage the thermal plants use, so they are
// brought back one year with CPI-U before getCostInflation re-dates the whole table.
const CPI_2024_TO_2023 = 304.702 / 313.689;
const windCostPerW = (year: number) =>
  windCostPerW2024(year) * CPI_2024_TO_2023;
const solarCostPerW = (year: number) =>
  solarCostPerW2024(year) * CPI_2024_TO_2023;
const hydroCostPerW = (year: number) =>
  hydroCostPerW2024(year) * CPI_2024_TO_2023;
const geothermalCostPerW = (year: number) =>
  geothermalCostPerW2024(year) * CPI_2024_TO_2023;
const batteryCostPerWh = (year: number) =>
  batteryCostPerWh2024(year) * CPI_2024_TO_2023;

/**
 * Early-commercial Airborne Wind estimate, held flat outside the evidence window.
 * The $7/W pilot anchor and inferred $4.1/W early-series floor are documented in issue #124.
 */
export function airborneWindCostPerW(year: number): number {
  return costBetween(year, 2028, 7, 2035, 4.1);
}

interface FacilityQuoteOptions {
  inherited?: boolean;
  pinnedHydroSiteId?: string;
}

export function GENERATORS(
  state: GameType,
  peakW: number,
  windSpeedsKph: number[],
  irradiancesWM2: number[],
  offshoreWindSpeedsKph: number[] = [],
  airborneWindSpeedsKph: number[] = [],
  territoryId?: TerritoryId,
  tileId?: TerritoryTileId,
  { inherited, pinnedHydroSiteId }: FacilityQuoteOptions = {},
) {
  const magnitude = log10(peakW) - 6; // 0 = 1MW, 4 = 10GW (+1 for each 10x)
  const year = state.date.year;
  const storySnapshot = buildStorySnapshot(
    state.monthlyHistory || [],
    state.facilities || [],
    state.date.minute,
  );
  const storyContext = {
    rules: scenarioRules(
      getScenario(state.scenarioId, state.customScenario),
      state,
    ),
    seed: state.seed,
    scenarioId: state.scenarioId,
    difficulty: state.difficulty,
    location: state.location,
    snapshot: storySnapshot,
    occurrences: state.worldEvents?.occurrences || [],
  };
  const currentStoryEffects = state.storyEffectsDisabled
    ? {}
    : resolveStoryAtDate({ ...storyContext, date: state.date }).effects;
  const carbonFeeCache = new Map<number, number>();
  const carbonFeeAtYear = (yearsFromQuote: number) => {
    const monthOffset = Math.round(yearsFromQuote * 12);
    const cached = carbonFeeCache.get(monthOffset);
    if (cached !== undefined) {
      return cached;
    }
    const date = getDateFromMinute(
      state.date.minute + monthOffset * MINUTES_PER_MONTH,
      state.startingYear,
    );
    const fee = state.storyEffectsDisabled
      ? state.feePerKgCO2e
      : (combineStoryEffects(
          resolveStoryAtDate({ ...storyContext, date }).active.filter(
            (event) =>
              event.forecastable !== false ||
              date.minute <= state.date.minute ||
              state.worldEvents?.occurrences.some(
                (recorded) => recorded.key === event.key,
              ),
          ),
        ).carbonFeePerKgCO2e ?? state.feePerKgCO2e);
    carbonFeeCache.set(monthOffset, fee);
    return fee;
  };

  let hydroAvailability = state.multiplayer?.territorial
    ? multiplayerHydroAvailability(state, peakW, tileId)
    : getHydroAvailability(state, peakW, territoryId, tileId);
  // Only standing-capacity expansion passes its already-owned site. Fresh builds retain the
  // inventory rules above; this does not release or change any real site reservation.
  if (pinnedHydroSiteId) {
    const site = getHydroSite(pinnedHydroSiteId);
    if (site && validHydroCapacity(peakW))
      hydroAvailability = {
        status: peakW <= site.maxPeakW ? "available" : "too-large",
        remaining: [site],
        eligible: peakW <= site.maxPeakW ? [site] : [],
        selected: peakW <= site.maxPeakW ? site : undefined,
        pinnedToTile: true,
        tileSite: site,
        largest: site,
      };
  }
  const hydroLocationsRemaining = hydroAvailability.remaining.length;
  const frontierGeothermal =
    state.utilityExpansion && isUtilityExpansionGame(state)
      ? availableTerritorySpecialSites(
          state,
          "geothermal",
          territoryId,
          state.date.minute,
        ).length
      : undefined;
  const geothermalLocations =
    frontierGeothermal ?? getViableLocationCount(state.location, "Geothermal");
  const geothermalLocationsRemaining =
    frontierGeothermal ??
    getViableLocationsRemaining(state.location, state.facilities, "Geothermal");
  const enhancedGeothermalCostPerW = Math.max(
    3,
    5.5 * pow(3 / 5.5, (year - 2028) / 7),
  );

  // Calculate intermittent generator capacity factors (here instead of passed in, since may eventually have different capacity factors
  // for different generator techs for the same resource, e.g. onshore vs offshore wind or fixed vs tracking solar)
  const windCapacityFactor = getWindCapacityFactor(windSpeedsKph);
  const offshoreWindCapacityFactor = getOffshoreWindCapacityFactor(
    offshoreWindSpeedsKph,
  );
  const airborneWindCapacityFactor = getAirborneWindCapacityFactor(
    airborneWindSpeedsKph,
  );
  const solarCapacityFactor = getSolarCapacityFactor(irradiancesWM2);

  const steamMaxPeakW = generatorMaxPeakW(state, "Natural Gas Steam");
  // Project scale follows historical unit sizes, so early small utilities can buy gas steam.
  const steamReferenceW =
    year < 1942 ? 25000000 : year < 1960 ? 100000000 : 300000000;

  let generators = [
    // FUELED
    {
      name: "Coal",
      fuel: FACILITY_FUELS.Coal,
      description:
        "Runs on demand, with slow ramping and high direct emissions",
      available: true, // Coal was first type of electric plant
      buildCost: scaledBuildCost(
        costBetween(year, 2019, 3.676 * CPI_2019_TO_2023, 2023, 4.103),
        650000000,
        peakW,
        BUILD_COST_FIXED_SHARE.thermal,
      ),
      // EIA AEO2025 reference: 650MW ultra-supercritical coal, $4,103/kW in 2023$.
      // The inflation-normalized AEO2020 equivalent was $4,381/kW, a 6% real decline.
      // https://www.eia.gov/analysis/studies/powerplants/capitalcost/
      peakW,
      maxPeakW: generatorMaxPeakW(state, "Coal"),
      // ~6GW, start in the late 90's - https://www.power-technology.com/features/feature-giga-projects-the-worlds-biggest-thermal-power-plants/
      btuPerWh: 8.638,
      // AEO2025 net nominal heat rate, Btu/kWh expressed as Btu/Wh.
      spinMinutes: 360,
      // 6 hours - https://spectrum.ieee.org/green-tech/wind/taming-wind-power-with-better-forecasts
      // 4-8 hours - https://www.reuters.com/article/coal-power-generation/column-to-...wer-plants-must-become-more-flexible-kemp-idUSL5N0J42YG20131119
      annualOperatingCost: fixedOperatingCost(peakW, 61.6),
      variableOperatingCostPerMWh: 6.4,
      minimumStableOutput: MINIMUM_STABLE_OUTPUT_BY_FACILITY.Coal,
      tracksStarts: true,
      // NREL's conservative hot-start case, normalized from 2011$ to 2023$ with annual-average
      // CPI-U and scaled by nameplate MW. Fuel input and EFOR effects are deliberately excluded.
      costPerStart: COAL_START_COST_PER_MW_2023 * (peakW / 1000000),
      // Large coal units start about 10-50 times a year (NREL Power Plant Cycling Costs; Western
      // Wind and Solar Integration Study Phase 2), not daily like a peaker.
      assumedStartsPerYear: 20,
      yearsToBuild: 4 + magnitude / 3,
      // AEO2025 reference lead time is 60 months and operating life is 40 years.
      constructionKgco2ePerW: 0.32,
      capacityFactor: 0.68,
      // 66% = Max value from https://www.eia.gov/electricity/monthly/epm_table_grapher.php?t=epmt_6_07_a
      // ~70% duty cycle - https://sunmetrix.com/what-is-capacity-factor-and-how-does-solar-energy-compare/
      lifespanYears: 40,
    },
    {
      name: "Nuclear",
      fuel: FACILITY_FUELS.Nuclear,
      description:
        "Low direct emissions and steady output, but very slow to change",
      available: year > 1956, // First full scale plant was Calder Hall in 1956
      buildCost: scaledBuildCost(
        costBetween(year, 2019, 6.041 * CPI_2019_TO_2023, 2023, 7.861),
        2156000000,
        peakW,
        BUILD_COST_FIXED_SHARE.thermal,
      ),
      // EIA AEO2025 reference: two brownfield AP1000s, $7,861/kW in 2023$,
      // 9% above the inflation-normalized AEO2020 estimate.
      peakW,
      maxPeakW: generatorMaxPeakW(state, "Nuclear"),
      // ~8GW, built in the 80's - https://en.wikipedia.org/wiki/List_of_largest_power_stations#Nuclear
      btuPerWh: 10.608,
      spinMinutes: 600,
      annualOperatingCost: fixedOperatingCost(peakW, 156.2),
      variableOperatingCostPerMWh: 2.52,
      minimumStableOutput: MINIMUM_STABLE_OUTPUT_BY_FACILITY.Nuclear,
      tracksStarts: true,
      yearsToBuild: 6 + magnitude / 3,
      // AEO2025 reference lead time is 84 months and operating life is 40 years.
      constructionKgco2ePerW: 0.3,
      capacityFactor: 0.93,
      // 93% = Max value from https://en.wikipedia.org/wiki/Capacity_factor#United_States
      // ~89% duty cycle - https://sunmetrix.com/what-is-capacity-factor-and-how-does-solar-energy-compare/
      lifespanYears: 40,
    },
    {
      name: "Natural Gas Peaker",
      fuel: FACILITY_FUELS["Natural Gas Peaker"],
      gasCycle: "simple",
      description:
        "A combustion turbine that starts in minutes to cover demand peaks and shortfalls",
      available: year > 1940, // First full scale plant was 4MW in Switzerland in 1940
      buildCost: scaledBuildCost(
        costBetween(year, 2019, 0.713 * CPI_2019_TO_2023, 2023, 0.836),
        419000000,
        peakW,
        BUILD_COST_FIXED_SHARE.thermal,
      ),
      // EIA AEO2025 Case 4, a 419 MW H-class simple-cycle turbine: $836/kW in 2023$, nearly
      // flat in real terms from AEO2020's 237 MW F-class frame turbine ($713/kW in 2019$).
      // https://www.eia.gov/analysis/studies/powerplants/capitalcost/
      peakW,
      // About five of EIA's reference turbines at one site. The larger gas stations are combined
      // cycles, which are their own facility below.
      maxPeakW: generatorMaxPeakW(state, "Natural Gas Peaker"),
      btuPerWh: gasHeatRate(year, "simple"),
      spinMinutes: 10,
      annualOperatingCost: fixedOperatingCost(peakW, 6.87),
      variableOperatingCostPerMWh: 1.24,
      minimumStableOutput:
        MINIMUM_STABLE_OUTPUT_BY_FACILITY["Natural Gas Peaker"],
      tracksStarts: true,
      // EIA AEO2025 Case 4 reports this separately from both fixed and variable O&M:
      // $23,100 per equivalent start for its 419 MW H-class simple-cycle reference plant.
      costPerStart: 23100 * (peakW / 419000000),
      yearsToBuild: naturalGasYearsToBuild(peakW),
      constructionKgco2ePerW: 0.06,
      // U.S. natural-gas combustion turbines averaged 12.1% from 2016 to 2025 (EIA Electric
      // Power Monthly Table 6.07.A, 9.6-14.1% in each year).
      // https://www.eia.gov/electricity/monthly/epm_table_grapher.php?t=epmt_6_07_a
      capacityFactor: 0.12,
      lifespanYears: 40,
    },
    ...(steamMaxPeakW > 0
      ? [
          {
            name: "Natural Gas Steam",
            fuel: FACILITY_FUELS["Natural Gas Steam"],
            gasCycle: "steam",
            description:
              "A gas-fired boiler raises steam for a turbine. It takes hours to warm up and works best when run steadily",
            available: true,
            // Historical EPA project costs and NREL oil/gas steam O&M, in 2023 dollars.
            buildCost: scaledBuildCost(
              1.1,
              steamReferenceW,
              peakW,
              BUILD_COST_FIXED_SHARE.thermal,
            ),
            peakW,
            maxPeakW: steamMaxPeakW,
            btuPerWh: gasHeatRate(year, "steam"),
            spinMinutes: 240,
            annualOperatingCost: fixedOperatingCost(peakW, 35.89),
            variableOperatingCostPerMWh: 6.04,
            minimumStableOutput:
              MINIMUM_STABLE_OUTPUT_BY_FACILITY["Natural Gas Steam"],
            tracksStarts: true,
            costPerStart: GAS_STEAM_START_COST_PER_MW_2023 * (peakW / 1000000),
            assumedStartsPerYear: 20,
            yearsToBuild: 4,
            constructionKgco2ePerW: 0.1,
            capacityFactor: 0.7,
            lifespanYears: 40,
          },
        ]
      : []),
    {
      name: "Natural Gas CC",
      fuel: FACILITY_FUELS["Natural Gas CC"],
      gasCycle: "combined",
      description:
        "Reuses the gas turbine's exhaust to raise steam for a second turbine, saving fuel per MWh and taking longer to start",
      // Combined cycles existed from the 1960s, but the modern baseload design dates from the
      // first F-class turbine entering combined-cycle service at Virginia Power's Chesterfield
      // station in 1990; the 1990s "dash for gas" followed.
      available: year >= 1990,
      buildCost: scaledBuildCost(
        costBetween(year, 2019, 0.958 * CPI_2019_TO_2023, 2023, 0.868),
        1227000000,
        peakW,
        BUILD_COST_FIXED_SHARE.thermal,
      ),
      // EIA AEO2025 Case 5, a 1,227 MW 2x2x1 H-class combined cycle: $868/kW in 2023$. AEO2020's
      // 1,083 MW 2x2x1 case was $958/kW in 2019$ ($1,142 in 2023$), a 24% real decline. Per watt
      // a reference combined cycle costs about as much as a reference peaker; the peaker's
      // advantage is that it stays cheap when built small.
      peakW,
      // ~6GW, the largest gas stations of the late 1980s onward - https://www.power-technology.com/features/feature-giga-projects-the-worlds-biggest-thermal-power-plants/
      maxPeakW: generatorMaxPeakW(state, "Natural Gas CC"),
      // AEO2025 Case 5 net HHV heat rate, 6,266 Btu/kWh: 31% less fuel per MWh than the peaker.
      btuPerWh: 6.266,
      // A hot start of an H-class combined cycle reaches full load in well under an hour, a
      // warm or cold start takes hours while the steam side heats. 90 minutes blends them.
      spinMinutes: 90,
      annualOperatingCost: fixedOperatingCost(peakW, 12.12),
      // Case 5's variable O&M includes the turbines' hours-based major maintenance.
      variableOperatingCostPerMWh: 3.41,
      minimumStableOutput: MINIMUM_STABLE_OUTPUT_BY_FACILITY["Natural Gas CC"],
      tracksStarts: true,
      costPerStart: GAS_CC_START_COST_PER_MW_2023 * (peakW / 1000000),
      // A gameplay assumption between baseload coal (20) and a daily peaker (365): a combined
      // cycle that shuts down most weekends and some nights.
      assumedStartsPerYear: 100,
      yearsToBuild: naturalGasCCYearsToBuild(peakW),
      // AEO2025 Case 5: 42-month total lead time and a 40-year operating life.
      constructionKgco2ePerW: 0.09,
      // U.S. natural-gas combined cycles averaged 56.6% from 2016 to 2025 (EIA Electric Power
      // Monthly Table 6.07.A, 51.2-60.5% in each year).
      capacityFactor: 0.57,
      lifespanYears: 40,
    },
    {
      name: "Oil",
      fuel: FACILITY_FUELS.Oil,
      description: "Starts quickly, but fuel is costly and has high emissions",
      available: true,
      buildCost: scaledBuildCost(
        costBetween(year, 2019, 1.8 * CPI_2019_TO_2023, 2023, 1.248),
        3000000,
        peakW,
      ),
      // EIA-860's capacity-weighted 2023 cost for newly installed internal-combustion generators
      // was $1,248/kW. The prime-mover benchmark is used because EIA no longer defines a new
      // utility-scale petroleum reference plant.
      // https://www.eia.gov/electricity/generatorcosts/
      peakW,
      maxPeakW: generatorMaxPeakW(state, "Oil"),
      // ~6GW, build in 2007 - https://www.power-technology.com/features/feature-giga-projects-the-worlds-biggest-thermal-power-plants/
      btuPerWh: 11,
      // https://www.eia.gov/electricity/annual/html/epa_08_01.html
      spinMinutes: 10,
      // EIA, Distributed Generation and Combined Heat & Power System Characteristics and Costs
      // in the Buildings Sector, Tables 4-38 through 4-41. The 2015-dollar source values are
      // $24/kW-year fixed and $20/MWh variable before the CPI normalization above.
      // https://www.eia.gov/analysis/studies/buildings/distrigen/pdf/dg_chp.pdf
      annualOperatingCost:
        (peakW / 1000) * OIL_FIXED_OPERATING_COST_PER_KW_YEAR,
      minimumStableOutput: MINIMUM_STABLE_OUTPUT_BY_FACILITY.Oil,
      variableOperatingCostPerMWh: OIL_VARIABLE_OPERATING_COST_PER_MWH,
      yearsToBuild: 1 + magnitude / 3,
      // https://www.eia.gov/outlooks/aeo/assumptions/pdf/table_8.2.pdf
      constructionKgco2ePerW: 0.15,
      capacityFactor: 0.2,
      // https://www.eia.gov/todayinenergy/detail.php?id=31232
      lifespanYears: 30,
    },
    {
      name: "Biomass",
      fuel: FACILITY_FUELS.Biomass,
      description:
        "Runs on demand by burning plant material, with high direct CO2 emissions",
      available: true,
      // EIA's 50 MW fluidized-bed reference plant costs $4,843/kW in 2025 dollars. Converted
      // to the table's 2023 base with CPI-U (304.702 / 321.943 = 0.94645), then split into the
      // same one-quarter fixed / three-quarter variable shape used by the other thermal plants,
      // so small biomass plants retain the real technology's poor economies of scale.
      // https://www.eia.gov/outlooks/aeo/assumptions/pdf/EMM_Assumptions.pdf
      // https://www.bls.gov/regions/mid-atlantic/data/ConsumerPriceIndexAnnualandSemiAnnual_Table.htm
      buildCost: scaledBuildCost(4.843 * CPI_2025_TO_2023, 50000000, peakW),
      peakW,
      // DOE's project-screening guidance describes 10-50 MW as the economic range; larger
      // fleets can still be assembled as several plants with separate feedstock logistics.
      // https://www.energy.gov/indianenergy/transcript-may-2019-tribal-energy-webinar-series-initial-scoping-energy-projects-back
      maxPeakW: generatorMaxPeakW(state, "Biomass"),
      btuPerWh: 13.3,
      spinMinutes: 240,
      // EIA gives $154.26/kW-year fixed plus $5.93/MWh variable O&M in 2025 dollars, which are
      // $146.0 and $5.61 in 2023 dollars. Variable O&M is annualized at the observed 60.2%
      // capacity factor.
      annualOperatingCost: fixedOperatingCost(peakW, 154.26 * CPI_2025_TO_2023),
      variableOperatingCostPerMWh: 5.93 * CPI_2025_TO_2023,
      minimumStableOutput: MINIMUM_STABLE_OUTPUT_BY_FACILITY.Biomass,
      tracksStarts: true,
      yearsToBuild: 5,
      // 2022 U.S. "other biomass" fleet average; wood was 57.9% in the same table.
      // https://www.eia.gov/electricity/annual/table.php?t=epa_04_08_b.html
      constructionKgco2ePerW: 0.45,
      capacityFactor: 0.602,
      lifespanYears: 30,
    },
    // RENEWABLE
    {
      name: "Wind",
      fuel: FACILITY_FUELS.Wind,
      description:
        "Output changes with the wind, which is often strong in spring and fall.",
      available: year > 1941, // First megawatt-size turbine was in Vermont in 1941
      buildCost: scaledBuildCost(
        windCostPerW(year),
        200000000,
        peakW,
        BUILD_COST_FIXED_SHARE.wind,
      ),
      // IRENA global installed cost fell from inflation-normalized $1,642/kW in 2020 to
      // $1,041/kW in 2024. Its outlook reaches $861/kW in 2029.
      // https://www.irena.org/Publications/2025/Jun/Renewable-Power-Generation-Costs-in-2024
      peakW,
      maxPeakW: generatorMaxPeakW(state, "Wind"),
      // ~1.5GW, except one outlier - https://en.wikipedia.org/wiki/List_of_largest_power_stations
      btuPerWh: 0,
      annualOperatingCost: fixedOperatingCost(peakW, 33.06),
      // The location's weather record determines the capacity factor below.
      yearsToBuild: 1 + magnitude / 3,
      // EIA AEO2025 reference lead time is 21 months for a 200MW plant.
      spinMinutes: 1,
      constructionKgco2ePerW: 0.42,
      capacityFactor: windCapacityFactor,
      // Older fleets lose output faster than modern projects. Rounded from the 0.53% and 0.17%
      // annual declines measured across 917 U.S. wind plants.
      annualOutputDegradation: windAnnualOutputDegradation(year),
      // 37% = Max value from https://en.wikipedia.org/wiki/Capacity_factor#United_States
      // ~25% duty cycle - https://sunmetrix.com/what-is-capacity-factor-and-how-does-solar-energy-compare/
      lifespanYears: 25,
      // http://insideenergy.org/2016/09/09/where-do-wind-turbines-go-to-die/
    },
    {
      name: "Offshore Wind",
      fuel: FACILITY_FUELS["Offshore Wind"],
      description: "Steadier and stronger than onshore, at a price",
      available: year > 1991 && hasOffshoreWind(state.location),
      // Vindeby, Denmark, was the first offshore wind farm, at 4.95MW in 1991:
      // https://en.wikipedia.org/wiki/Vindeby_Offshore_Wind_Farm
      buildCost:
        BUILD_COST_FIXED_SHARE.offshoreWind * 3.689 * 900000000 +
        (1 - BUILD_COST_FIXED_SHARE.offshoreWind) *
          3.689 *
          peakW *
          offshoreEraMultiple(year),
      // EIA/Sargent & Lundy's 2023 fixed-bottom reference is $3,689/kW for 900MW. A 3% fixed
      // share keeps the early 5-30 MW farms (Vindeby, Middelgrunden: about $1.2-2.5k/kW) near
      // their real per-watt cost; the era multiple carries the variable part.
      // https://www.eia.gov/analysis/studies/powerplants/capitalcost/pdf/capital_cost_AEO2025.pdf
      peakW,
      maxPeakW: generatorMaxPeakW(state, "Offshore Wind"),
      // Largest projects roughly doubled every 3.5 years from Vindeby through Hornsea, then
      // levelled near 1.5GW; Dogger Bank's 3.6GW is three separately phased farms.
      // https://en.wikipedia.org/wiki/List_of_offshore_wind_farms
      btuPerWh: 0,
      annualOperatingCost: 0.154 * peakW,
      yearsToBuild: 3 + magnitude / 3,
      spinMinutes: 1,
      constructionKgco2ePerW: 0.65,
      capacityFactor: offshoreWindCapacityFactor,
      lifespanYears: 25,
    },
    {
      name: "Airborne Wind",
      fuel: FACILITY_FUELS["Airborne Wind"],
      description:
        "Uses steadier high-altitude wind; new technology with frequent maintenance",
      // NAWEP's current schedule reaches commissioning in 2028 and mature operation in 2030.
      available: year >= 2030,
      buildCost: scaledBuildCost(
        airborneWindCostPerW(year),
        1200000,
        peakW,
        BUILD_COST_FIXED_SHARE.airborneWind,
      ),
      // The 1.2MW NAWEP array is the source anchor. Doubling every two years and the 500MW
      // ceiling are deliberately conservative gameplay assumptions until fleet data exists.
      peakW,
      maxPeakW: generatorMaxPeakW(state, "Airborne Wind"),
      btuPerWh: 0,
      // NAWEP's series-production model uses EUR45.5/kW-year, converted at $1.13/EUR.
      annualOperatingCost: 0.0514 * peakW,
      yearsToBuild: 2 + magnitude / 3,
      spinMinutes: 1,
      constructionKgco2ePerW: 0.2,
      capacityFactor: airborneWindCapacityFactor,
      lifespanYears: 25,
    },
    {
      name: "Solar",
      fuel: FACILITY_FUELS.Solar,
      description:
        "Produces only in daylight and usually peaks near sunny midday",
      available: year > 1982, // First megawatt-sized installations around 1982 https://www1.eere.energy.gov/solar/pdfs/solar_timeline.pdf
      buildCost: scaledBuildCost(
        solarCostPerW(year),
        150000000,
        peakW,
        BUILD_COST_FIXED_SHARE.solar,
      ),
      // IRENA global installed cost fell from inflation-normalized $1,070/kW in 2020 to
      // $691/kW in 2024. Its outlook reaches $388/kW in 2029.
      peakW,
      maxPeakW: generatorMaxPeakW(state, "Solar"),
      // 2000: 100MW - https://www1.eere.energy.gov/solar/pdfs/solar_timeline.pdf
      // 2019: ~2GW - https://en.wikipedia.org/wiki/List_of_largest_power_stations
      btuPerWh: 0,
      annualOperatingCost: fixedOperatingCost(peakW, 20.23),
      // Latitude, daylight and the location's cloud record determine the capacity factor below.
      yearsToBuild: 2.27 + magnitude / 3,
      // EIA AEO2025 reference lead time is 36 months for a 150MW plant.
      spinMinutes: 1,
      constructionKgco2ePerW: solarConstructionKgco2ePerW(year),
      capacityFactor: solarCapacityFactor,
      // A rounded central case: NREL's 2024 ATB spans 0.7%/yr baseline to 0.5%/yr moderate
      // improvement (and 0.2%/yr advanced).
      annualOutputDegradation: 0.005,
      // 26% = Max value from https://en.wikipedia.org/wiki/Capacity_factor#United_States
      // ~10-25% duty cycle - https://sunmetrix.com/what-is-capacity-factor-and-how-does-solar-energy-compare/
      lifespanYears: 35,
    },
    {
      name: "Hydro",
      fuel: FACILITY_FUELS.Hydro,
      description:
        "Low direct emissions and controllable output, but limited by water and suitable sites",
      available: year > 1882 && hydroAvailability.status === "available",
      ...(tileId !== undefined &&
        !state.multiplayer?.territorial &&
        !hasTerritoryNetwork(state) &&
        hydroAvailability.tileSite && {
          hydroSiteId: hydroAvailability.tileSite.id,
        }),
      buildCost: scaledBuildCost(
        hydroCostPerW(year),
        100000000,
        peakW,
        BUILD_COST_FIXED_SHARE.hydroGeothermal,
      ),
      // IRENA's inflation-normalized global installed cost was effectively flat from 2020 to
      // 2024 at $2,267/kW. Site scarcity is now an explicit cap rather than a second price.
      peakW,
      viableLocationsRemaining: hydroLocationsRemaining,
      maxPeakW: generatorMaxPeakW(
        state,
        "Hydro",
        (hydroAvailability.pinnedToTile
          ? hydroAvailability.tileSite?.maxPeakW
          : hydroAvailability.largest?.maxPeakW) ?? 0,
      ),
      btuPerWh: 0,
      spinMinutes: 1,
      annualOperatingCost: fixedOperatingCost(peakW, 33.54),
      yearsToBuild: 5 + magnitude / 2,
      constructionKgco2ePerW: 2,
      capacityFactor: HYDRO_TARGET_CAPACITY_FACTOR,
      lifespanYears: 50,
      ...hydroSizing(
        peakW,
        state.location.watershedId || state.location.id,
        basinWeatherId(state.location),
      ),
    },
    {
      name: "Geothermal",
      fuel: FACILITY_FUELS.Geothermal,
      description:
        "Steady low-carbon output, but only at suitable underground heat sources",
      available: (geothermalLocations || 0) > 0,
      buildCost: scaledBuildCost(
        geothermalCostPerW(year),
        50000000,
        peakW,
        BUILD_COST_FIXED_SHARE.hydroGeothermal,
      ),
      // IRENA global installed cost fell from inflation-normalized $5,415/kW in 2020 to
      // $4,015/kW in 2024, although its small project sample makes this series volatile.
      peakW,
      viableLocationsRemaining: geothermalLocationsRemaining,
      maxPeakW: generatorMaxPeakW(state, "Geothermal"),
      // ~800MW, except for one outlier - https://en.wikipedia.org/wiki/List_of_largest_power_stations#Geothermal
      btuPerWh: 0,
      annualOperatingCost: fixedOperatingCost(peakW, 150.6),
      minimumStableOutput: MINIMUM_STABLE_OUTPUT_BY_FACILITY.Geothermal,
      tracksStarts: true,
      yearsToBuild: 3,
      // EIA AEO2025 reference lead time is 36 months and operating life is 40 years.
      spinMinutes: 1,
      constructionKgco2ePerW: 0.95,
      capacityFactor: 0.88,
      lifespanYears: 40,
    },
    {
      name: "Enhanced Geothermal",
      fuel: FACILITY_FUELS["Enhanced Geothermal"],
      description:
        "Steady low-carbon output in more locations than conventional geothermal",
      available: year >= 2030,
      buildCost: scaledBuildCost(
        Math.max(enhancedGeothermalCostPerW, 1.15 * geothermalCostPerW(year)),
        50000000,
        peakW,
        BUILD_COST_FIXED_SHARE.hydroGeothermal,
      ),
      // Fervo's $5.5/W Phase II estimate in 2028 declines toward its $3/W long-term target,
      // but never below 115% of conventional hydrothermal: NREL ATB 2024 keeps EGS above flash
      // and binary plants in every scenario, because stimulation and deeper wells add cost. The
      // $3/W figure is an aspiration, and EGS has no site limit to ration it.
      peakW,
      maxPeakW: generatorMaxPeakW(state, "Enhanced Geothermal"),
      btuPerWh: 0,
      annualOperatingCost: 0.16 * peakW,
      minimumStableOutput:
        MINIMUM_STABLE_OUTPUT_BY_FACILITY["Enhanced Geothermal"],
      tracksStarts: true,
      yearsToBuild: 3 + magnitude / 4,
      spinMinutes: 1,
      constructionKgco2ePerW: enhancedGeothermalConstructionKgco2ePerW(year),
      capacityFactor: 0.83,
      lifespanYears: 30,
    },
    // lcWh is priced below, once difficulty and inflation have scaled the costs
  ] as GeneratorShoppingType[];

  // update with calculations that occur across all entries, like difficulty multipliers
  const difficulty = DIFFICULTIES[state.difficulty];
  const inflation = getCostInflation(state);
  const requestedMarket = inherited
    ? undefined
    : facilityLandMarket(state, inflation, tileId);
  generators = generators.filter((g: GeneratorShoppingType) => {
    const selectedTileId =
      tileId ??
      (state.multiplayer?.territorial
        ? multiplayerBuildAvailability(state, g).tileId
        : hasTerritoryNetwork(state) && (state.utilityExpansion || !inherited)
          ? preferredTerritoryBuildTile(
              availableTerritoryTiles(state, g, territoryId ?? "champlain"),
            )?.id
          : undefined);
    const terrain = getTerrainModifiers(state, g.fuel, selectedTileId);
    if (g.fuel === "Wind" && terrain.onshoreWindSpeed !== 1) {
      g.capacityFactor = getWindCapacityFactor(
        windSpeedsKph.map((windKph) => windKph * terrain.onshoreWindSpeed),
      );
    }
    if (g.fuel === "Offshore Wind" && isOceanWindTile(state, selectedTileId)) {
      g.available = year > 1991;
      g.capacityFactor = getOffshoreWindCapacityFactor(
        offshoreWindSpeedsKph.length ? offshoreWindSpeedsKph : windSpeedsKph,
      );
    }
    applyLegacyGeneratorEra(state, g);
    const mod = facilityModifier(state, g.name);
    g.buildCost = modScaledValue(
      g.buildCost,
      mod?.buildCost,
      `facilities.${g.name}.buildCost`,
    );
    g.annualOperatingCost = modScaledValue(
      g.annualOperatingCost,
      mod?.annualOperatingCost,
      `facilities.${g.name}.annualOperatingCost`,
    );
    g.yearsToBuild = modScaledValue(
      g.yearsToBuild,
      mod?.yearsToBuild,
      `facilities.${g.name}.yearsToBuild`,
    );
    g.buildCost *= difficulty.buildCost * inflation;
    g.buildCost *= terrain.buildCost;
    g.buildCost *=
      currentStoryEffects.buildCostMultipliersByFuel?.[g.fuel] || 1;
    if (requestedMarket) {
      const market =
        selectedTileId === tileId
          ? requestedMarket
          : facilityLandMarket(state, inflation, selectedTileId);
      g.landCost = market(g);
      g.buildCost += g.landCost;
    }
    g.annualOperatingCost *= difficulty.expensesOM * inflation;
    if (g.variableOperatingCostPerMWh !== undefined) {
      g.variableOperatingCostPerMWh *= difficulty.expensesOM * inflation;
    }
    if (g.costPerStart !== undefined) {
      g.costPerStart *= difficulty.expensesOM * inflation;
    }
    g.yearsToBuild *= difficulty.buildTime * terrain.buildTime;
    if (
      ![g.buildCost, g.annualOperatingCost, g.yearsToBuild].every(
        Number.isFinite,
      )
    )
      throw new Error(`Nonfinite facility quote for ${g.name}.`);
    // Priced on the scaled cost so the option's share is exact; cold-climate gas is winterized by
    // default. The build dialog can then toggle it with withResilienceOption.
    Object.assign(g, applyDefaultResilience(g, state));
    // The custom game screen asks what can be built in a year before any game has loaded the
    // price data a levelized cost needs. Nothing there reads lcWh, and a cost per Wh with no
    // fuel prices behind it is genuinely unknown rather than zero
    g.lcWh = hasFuelPrices()
      ? LCWH(
          g,
          state.date,
          currentStoryEffects.carbonFeePerKgCO2e ?? state.feePerKgCO2e,
          state.seed,
          state.location,
          carbonFeeAtYear,
          Number.isFinite(state.interestRate)
            ? state.interestRate
            : DEFAULT_LCOE_DISCOUNT_RATE,
        )
      : Infinity;
    // Keep site-limited generators visible so the catalogue can explain missing sites, and
    // researched offshore technology in map games so an inland tile can explain its siting.
    return (
      g.available ||
      (hasTerritoryNetwork(state) &&
        g.fuel === "Offshore Wind" &&
        year > 1991) ||
      (g.name === "Hydro" && year > 1882) ||
      g.name === "Geothermal"
    );
  });

  return generators;
}

/** Rounded vintage cohorts from LBNL's U.S. wind-plant performance study. */
export function windAnnualOutputDegradation(commissioningYear: number): number {
  return commissioningYear < 2008 ? 0.005 : 0.002;
}

// Conservative commercial rollout after the announced 2029 Irish project; see economics docs.
export const IRON_AIR_AVAILABLE_YEAR = 2030;

export function STORAGE(
  state: GameType,
  peakWh: number,
  tileId?: TerritoryTileId,
  territoryId?: TerritoryId,
  { inherited }: FacilityQuoteOptions = {},
) {
  // 0 = 1MW, 4 = 10GW (+1 for each 10x)
  const magnitude = log10(peakWh) - 6;
  const year = state.date.year;
  const pumpedHydroLocations = getViableLocationCount(
    state.location,
    "Pumped Hydro",
  );
  const pumpedHydroLocationsRemaining = getViableLocationsRemaining(
    state.location,
    state.facilities,
    "Pumped Hydro",
  );

  let storage: StorageShoppingType[] = [
    {
      name: "Battery",
      description:
        "Quick to build and nearly instant to respond, with limited stored energy",
      available: year > 2008, // Project Barbados, 2MW - https://en.wikipedia.org/wiki/List_of_energy_storage_projects
      buildCost: 10000 + batteryCostPerWh(year) * peakWh,
      // NREL's 2020 four-hour benchmark was $345/kWh (2020$); IRENA's global fully installed
      // cost reached $192/kWh in 2024, a 54% real decline after CPI normalization.
      peakW: storagePowerW("Battery", peakWh),
      // Four-hour duration is now the representative utility-scale configuration in both NREL
      // ATB and EIA AEO2025, replacing the old Powerpack-derived 1.25-hour assumption.
      peakWh,
      maxPeakWh: storageMaxPeakWh("Battery", year),
      // Tesla 129MWh is largest in world in 2018 - https://hornsdalepowerreserve.com.au/
      // ~2021 largest will be 1.2GWh - https://cleantechnica.com/2020/02/27/humongous-tesla-battery-plant-approved-in-california-is-10x-bigger-than-worlds-biggest-battery-plant/
      // Largest was 50MWh in 2016 - https://en.wikipedia.org/wiki/Battery_storage_power_station#Lithium-ion
      // ~2MWh in 2014, 1MWh before that
      // So roughly doubling in max capacity every 4 years after 2018, but a big step function in 2021
      constructionKgco2ePerWh: batteryConstructionKgco2ePerWh(year),
      lifespanYears: 20,
      // EIA AEO2025 assumes 7,300 equivalent cycles over 20 years.
      roundTripEfficiency: 0.85,
      // https://www.nrel.gov/docs/fy19osti/73222.pdf
      hourlyLoss: 0.0001,
      annualOperatingCost: 0.01 * peakWh,
      // EIA's $10/kWh-year includes augmentation for about 1.5% annual degradation.
      yearsToBuild: batteryYearsToBuild(peakWh),
      // EIA reference total lead time is 18 months for 600MWh.
      spinMinutes: 1,
    },
    {
      name: "Iron-Air Battery",
      description:
        "Supplies power for 100 hours using reversible rusting. Low storage cost, but loses more than half the charging energy",
      available: year >= IRON_AIR_AVAILABLE_YEAR,
      // Form's projected 2030 system costs, in 2022 dollars, normalized to 2023 dollars.
      // $2,150/kW includes repowering; $17.50/kW-year is fixed O&M. No tax credit.
      buildCost: (2150 / 100000) * (304.702 / 292.655) * peakWh,
      peakW: storagePowerW("Iron-Air Battery", peakWh),
      peakWh,
      maxPeakWh: storageMaxPeakWh("Iron-Air Battery", year),
      // Provisional installed-system proxy, not a measured Form Energy LCA.
      constructionKgco2ePerWh: 0.08,
      lifespanYears: 20,
      roundTripEfficiency: 0.425,
      // About 7% per 30 days, within Form's published 1–10%/month range.
      hourlyLoss: 0.0001,
      annualOperatingCost: (17.5 / 100000) * (304.702 / 292.655) * peakWh,
      // Two years and a 100 MW / 10 GWh project cap are planning assumptions.
      yearsToBuild: 2,
      spinMinutes: 10,
    },
    {
      name: "Pumped Hydro",
      description:
        "Stores large amounts of energy by pumping water between two reservoirs. Needs a suitable site and years to build, but no river inflow",
      available: year > 1930 && (pumpedHydroLocations || 0) > 0, // New Milford plant, 33MW - https://blogs.scientificamerican.com/plugged-in/throwback-thursday-the-first-u-s-energy-storage-plant/
      buildCost: 2000000 + 0.3319 * peakWh,
      // NREL's 2024 ATB closed-loop sites span $2,205-$4,434/kW. At this facility's ten-hour
      // duration, the midpoint is $332/kWh; costs are held flat because the technology is mature.
      peakW: storagePowerW("Pumped Hydro", peakWh),
      viableLocationsRemaining: pumpedHydroLocationsRemaining,
      // Around 1/5th to 1/20th for larger projects - https://en.wikipedia.org/wiki/List_of_pumped-storage_hydroelectric_power_stations
      peakWh,
      maxPeakWh: storageMaxPeakWh("Pumped Hydro", year),
      // 24GWh, build in 1970's - http://large.stanford.edu/courses/2014/ph240/galvan-lopez2/
      // Resource availability above keeps this out of regions without suitable hydro potential.
      constructionKgco2ePerWh: 0.06,
      lifespanYears: 75,
      // https://en.wikipedia.org/wiki/Pumped-storage_hydroelectricity#Economic_efficiency
      roundTripEfficiency: 0.8,
      // https://en.wikipedia.org/wiki/Pumped-storage_hydroelectricity#Economic_efficiency
      // Evaporation and seepage only: about 0.012%/day, within the 0-0.02%/day that published
      // storage comparisons give (Luo et al. 2015, Applied Energy 137:511, Table 5). The former
      // 0.1%/h lost half an upper reservoir in a month, penalizing the multi-day holding pumped
      // hydro exists for.
      hourlyLoss: 0.000005,
      annualOperatingCost: 0.0019 * peakWh,
      // NREL 2024 ATB fixed O&M is $19/kW-year, or $1.90/kWh-year at ten hours.
      yearsToBuild: 6 + magnitude,
      // 6-10 years to build - https://cleantechnica.com/2020/01/03/120-gigawatts-of-energy-storage-by-2050-we-got-this/
      spinMinutes: 10,
    },
  ];

  // update with calculations that occur across all entries, like difficulty multipliers
  const difficulty = DIFFICULTIES[state.difficulty];
  const inflation = getCostInflation(state);
  const requestedMarket = inherited
    ? undefined
    : facilityLandMarket(state, inflation, tileId);
  storage = storage.filter((g: StorageShoppingType) => {
    applyLegacyStorageEra(state, g);
    const mod = facilityModifier(state, g.name);
    g.buildCost = modScaledValue(
      g.buildCost,
      mod?.buildCost,
      `facilities.${g.name}.buildCost`,
    );
    g.annualOperatingCost = modScaledValue(
      g.annualOperatingCost,
      mod?.annualOperatingCost,
      `facilities.${g.name}.annualOperatingCost`,
    );
    g.yearsToBuild = modScaledValue(
      g.yearsToBuild,
      mod?.yearsToBuild,
      `facilities.${g.name}.yearsToBuild`,
    );
    g.buildCost *= difficulty.buildCost * inflation;
    const selectedTileId =
      tileId ??
      (state.multiplayer?.territorial
        ? multiplayerBuildAvailability(state, g).tileId
        : hasTerritoryNetwork(state) && (territoryId || !inherited)
          ? preferredTerritoryBuildTile(
              availableTerritoryTiles(state, g, territoryId ?? "champlain"),
            )?.id
          : undefined);
    const terrain = getTerrainModifiers(state, undefined, selectedTileId);
    g.buildCost *= terrain.buildCost;
    if (requestedMarket) {
      const market =
        selectedTileId === tileId
          ? requestedMarket
          : facilityLandMarket(state, inflation, selectedTileId);
      g.landCost = market(g);
      g.buildCost += g.landCost;
    }
    g.annualOperatingCost *= difficulty.expensesOM * inflation;
    g.yearsToBuild *= difficulty.buildTime * terrain.buildTime;
    if (
      ![g.buildCost, g.annualOperatingCost, g.yearsToBuild].every(
        Number.isFinite,
      )
    )
      throw new Error(`Nonfinite facility quote for ${g.name}.`);
    return g.available;
  });

  return storage;
}

/** Resolve current catalog economics from identity/size/options, never a caller's price. */
export function getBuildFacilityQuote(
  game: GameType,
  requested: Partial<FacilityShoppingType>,
  territoryId?: TerritoryId,
  tileId?: TerritoryTileId,
  pinnedHydroSiteId?: string,
): FacilityShoppingType | undefined {
  const size = requestedFacilitySize(requested);
  if (size === undefined || !requested.name) return undefined;
  // Reject impossible sizes before the catalog scales prices and embodied emissions.
  // Hydro also checks the selected site's actual ceiling when resolving the quote.
  const limit =
    requested.peakWh === undefined
      ? generatorMaxPeakW(game, requested.name, Number.MAX_SAFE_INTEGER)
      : storageMaxPeakWh(requested.name, game.date.year);
  if (size > limit) return undefined;
  const requestedHydroSiteId = requested.hydroSiteId;
  if (
    requestedHydroSiteId !== undefined &&
    (typeof requestedHydroSiteId !== "string" ||
      requested.name !== "Hydro" ||
      !isConventionalHydro(requested) ||
      (!isSoloRegionalGame(game) &&
        !(game.multiplayer && tileId !== undefined)))
  )
    return undefined;
  const offMapSite =
    requestedHydroSiteId !== undefined && tileId === undefined
      ? regionalOffMapHydroSites(game).find(
          ({ id }) => id === requestedHydroSiteId,
        )
      : undefined;
  if (
    requestedHydroSiteId !== undefined &&
    tileId === undefined &&
    (!offMapSite || size > offMapSite.maxPeakW)
  )
    return undefined;
  const options: FacilityShoppingType[] =
    requested.peakWh === undefined
      ? GENERATORS(
          game,
          requested.peakW ?? 0,
          game.timeline.map((tick) => tick.windKph),
          game.timeline.map((tick) => tick.solarIrradianceWM2),
          game.timeline.flatMap((tick) =>
            tick.windOffshoreKph === undefined ? [] : [tick.windOffshoreKph],
          ),
          game.timeline.map((tick) => tick.windAirborneKph),
          territoryId,
          tileId,
          { pinnedHydroSiteId },
        )
      : STORAGE(game, requested.peakWh, tileId, territoryId);
  let quote = options.find(
    (candidate) =>
      candidate.available &&
      candidate.name === requested.name &&
      candidate.gasCycle === requested.gasCycle,
  );
  if (!quote) return undefined;
  if (offMapSite && !isStorage(quote))
    quote = {
      ...quote,
      hydroSiteId: offMapSite.id,
      maxPeakW: Math.min(quote.maxPeakW, offMapSite.maxPeakW),
    };
  if (
    (requestedHydroSiteId !== undefined &&
      quote.hydroSiteId !== requestedHydroSiteId) ||
    quote.yearsToBuild < 0 ||
    (isStorage(quote)
      ? quote.peakWh > quote.maxPeakWh
      : quote.peakW > quote.maxPeakW) ||
    !validResilienceRecord(quote.fuel, requested.resilience)
  )
    return undefined;
  if (!isStorage(quote) && requested.resilience)
    quote = withResilienceOptions(quote, game, requested.resilience);
  return quote;
}

/** Resolve a construction order at the chosen site and retain its exact technology and size. */
export function getMatchingBuildFacilityQuote(
  game: GameType,
  facility: ProjectSelection,
  territoryId: TerritoryId,
  tileId?: TerritoryTileId,
): FacilityShoppingType | undefined {
  const quote = getBuildFacilityQuote(game, facility, territoryId, tileId);
  return quote?.fuel === facility.fuel && quote?.peakW === facility.peakW
    ? quote
    : undefined;
}
