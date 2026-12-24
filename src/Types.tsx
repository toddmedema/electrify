import type {
  CompiledRuleObjective,
  CompiledScenarioRules,
} from "./data/ScenarioRules";
import type {
  ObjectiveProgress,
  ObjectiveResult,
} from "./data/ScenarioObjectives";
import type { FieldValue, Timestamp } from "firebase/firestore";
import type * as React from "react";
import type { Action } from "@reduxjs/toolkit";
import type { IntertieArchetypeIdType } from "./data/IntertieArchetypes";
import type { SavedCommitmentMetadata } from "./helpers/Commitment";

export type AudioLoadingType =
  "UNLOADED" | "LOADING" | "ERROR" | "UNSUPPORTED" | "LOADED";

export type MonthType =
  | "Jan"
  | "Feb"
  | "Mar"
  | "Apr"
  | "May"
  | "Jun"
  | "Jul"
  | "Aug"
  | "Sep"
  | "Oct"
  | "Nov"
  | "Dec";
export type DifficultyType = "Intern" | "Employee" | "Manager" | "VP" | "CEO";
export type SpeedType = "PAUSED" | "SLOW" | "NORMAL" | "FAST" | "ULTRA";

/** Independent permissions for optional market and peer trading. */
export const BUYING_RULES = [
  "NONE",
  "SHORTAGES",
  "SHORTAGES_AND_STORAGE",
] as const;
export type BuyingRuleType = (typeof BUYING_RULES)[number];
export const SELLING_RULES = ["NONE", "SURPLUS", "PROFITABLE"] as const;
export type SellingRuleType = (typeof SELLING_RULES)[number];

/** Authored facts about a neighbouring wholesale electricity market. */
export interface AdjacentMarketDefinitionType {
  id: string;
  name: string;
  description: string;
  archetype: IntertieArchetypeIdType;
  /** Set when the neighbour's seasons differ from the player's, e.g. across the equator */
  seasonHemisphere?: "NORTH" | "SOUTH";
  basePricePerMWh: number;
  availableSupplyW: number;
  availableDemandW: number;
  /** Carbon intensity varies by year; see importEmissionsKgco2ePerMWh */
  emissionsBasis: string;
  emissionsSource: string;
}

/** A buildable physical connection to one adjacent market. */
export interface TransmissionCorridorDefinitionType {
  id: string;
  adjacentMarketId: string;
  name: string;
  routeType: "EXISTING" | "NEW";
  capacityW: number;
  buildCost: number;
  annualOperatingCost: number;
  yearsToBuild: number;
  heatDerateStartsC: number;
  heatDeratePerC: number;
  solarDerateFraction: number;
}

export interface TransmissionProjectType extends TransmissionCorridorDefinitionType {
  constructionKgco2eTotal: number;
}

export interface TransmissionLineOperatingType {
  paused?: boolean;
  id: number;
  corridorId: string;
  name: string;
  capacityW: number;
  buildCost: number;
  annualOperatingCost: number;
  yearsToBuildLeft: number;
  minuteCreated: number;
  financed: boolean;
  loanAmountLeft: number;
  loanMonthlyPayment: number;
  interestRate: number;
  // Inflation index when ordered; annual O&M escalates from it. Absent (1) at the run's start.
  costIndexAtBuild?: number;
  /**
   * Net power over this line in the current tick: positive importing, negative selling.
   * Derived display state, refreshed by live dispatch, month-boundary pre-rolls, and the
   * current-tick dispatch of a player-action reforecast. Future forecasts use cloned lines.
   * Set to 0 when ordered.
   */
  currentFlowW: number;
  /**
   * Embodied emissions from building the corridor, accrued over its construction period. Derived
   * from the corridor's cost per watt at purchase rather than stored per corridor, since the
   * authored data carries no route length.
   */
  constructionKgco2eTotal?: number;
  constructionKgco2eEmitted?: number;
}

export interface PowerAgreementMonth {
  month: number;
  availableMWh: number;
  usefulMWh: number;
  /** Version 3 meters retain actual interval prices for monthly energy settlement. */
  availableValue?: number;
  usefulValue?: number;
  payment: number;
}

export interface PowerAgreementAccount {
  agreementId: string;
  termsVersion: 3;
  accountingStartMinute: number;
  accountedThroughMinute: number;
  months: PowerAgreementMonth[];
}

export interface PowerAgreementSettlement {
  agreementId: string;
  availableMWh: number;
  usefulMWh: number;
  /** Version 3 meters retain actual interval prices for monthly energy settlement. */
  availableValue?: number;
  usefulValue?: number;
  payment: number;
}

interface PowerAgreementReceiptDates {
  blockId: string;
  cycle: number;
  acceptedMinute: number;
  startMinute: number;
  endMinute: number;
}
export interface PowerAgreementReceipt extends PowerAgreementReceiptDates {
  termsVersion: 3;
  durationYears: number;
  /** Undiscounted regional spot; the indexed ceiling starts at this signing price. */
  signingMarketPricePerMWh: number;
  /** Conditions needed to reproduce the seeded signing spot without old hourly weather. */
  signingTemperatureC: number;
}
export interface AcceptPowerAgreementAction {
  blockId: string;
  quoteKey: string;
  durationYears?: number;
}

export interface ReprioritizePowerAgreementAction {
  id: string;
  targetId: string;
  place: "before" | "after";
}

export interface TransmissionStateType {
  buyingRule: BuyingRuleType;
  sellingRule: SellingRuleType;
  lines: TransmissionLineOperatingType[];
  acceptedAgreements?: PowerAgreementReceipt[];
  agreementDispatchOrder?: string[];
  agreementAccounts?: PowerAgreementAccount[];
}

// Deliberately open rather than a union of the places that happen to ship today: a custom game
// may hold a location that isn't in LOCATIONS at all, so nothing is allowed to key off the
// closed set. Resolve one through getLocation / getScenarioLocation rather than indexing
// LOCATIONS directly, and check anything untrusted with isValidLocationId -- the id ends up in
// the path of a weather file.
export type LocationIdType = string;
export interface LocationType {
  id: LocationIdType;
  name: string;
  lat: number;
  long: number;
  // State / province / first-level subdivision from the city catalogue. Demand profiles use it
  // for location-specific structural trends such as Virginia Data Centers and Texas growth.
  admin?: string;
  // Curated cities carry an IANA zone. An arbitrary coordinate may not, in which case local time
  // is derived from longitude rather than from the player's computer.
  timeZone?: string;
  region?: string;
  country?: string;
  elevation?: number;
  // A curated upstream record used by conventional hydro. Locations without one use their own
  // precipitation, which keeps arbitrary custom locations playable without inventing a basin.
  watershedId?: LocationIdType;
  watershedName?: string;
  // Whether the loaded weather record includes a curated offshore wind site for this location.
  offshore?: boolean;
  // Explicit resource knowledge wins over the regional fallback. This keeps an arbitrary point
  // honest: coordinates alone cannot tell us whether a usable river or geothermal field exists.
  resources?: {
    geothermal?: boolean;
    hydro?: boolean;
  };
}

export type FuelNameType =
  | "Coal"
  | "Biomass"
  | "Wind"
  | "Offshore Wind"
  | "Airborne Wind"
  | "Sun"
  | "Natural Gas"
  | "Uranium"
  | "Oil"
  | "Geothermal"
  | "Hydro";
/** Direct combustion turbine, turbine plus heat recovery, or boiler-fired steam turbine. */
export type GasCycleType = "simple" | "combined" | "steam";
/** The fuels bought on a market. The rest are free once a plant is built. */
export type PricedFuelNameType =
  "Biomass" | "Coal" | "Natural Gas" | "Oil" | "Uranium";
/** $/Btu. Indexing by an unpriced fuel reads undefined. */
export type FuelPricesType = Record<PricedFuelNameType, number> &
  Partial<Record<FuelNameType, number>>;
/** Energy or power by fuel; the field it sits in names the unit. */
export type FuelProductionType = Partial<Record<FuelNameType, number>>;

/** The five high-level end-use groups used by the demand model and its stacked chart. */
export type DemandTypeNameType =
  | "Residential"
  | "Commercial"
  | "Industrial"
  | "Transportation"
  | "Data Centers"
  | "Mining";

export type DemandByTypeType = Record<DemandTypeNameType, number>;

export interface DifficultyMultipliersType {
  buildCost: number;
  expensesOM: number;
  buildTime: number;
  blackoutPenalty: number; // for each % of demand unfulfilled, how much the regional growth rate is reduced
  peakSharingImportLoss: number; // share of a peak-sharing neighbour's imports lost at full local heat/cold stress
}

export type CardNameType =
  | "CAMPAIGN"
  | "BUILD_GENERATORS"
  | "BUILD_STORAGE"
  | "BUILD_INTERTIES"
  | "FACILITIES"
  | "FLEET"
  | "AGREEMENTS"
  | "INSIGHTS"
  | "EVENTS"
  | "SCENARIO"
  | "PROGRAMS"
  | "LOADING"
  | "MAIN_MENU"
  | "NEW_GAME"
  | "NEW_GAME_DETAILS"
  | "MANUAL"
  | "SETTINGS"
  | "ACHIEVEMENTS"
  | "SAVED_GAMES"
  | "MODS"
  | "CUSTOM_GAME"
  | "DATA_CENTER_SETUP"
  | "CHALLENGE";

export type MapWorkspaceView = "FACILITIES" | "FLEET" | "AGREEMENTS";

export type ConceptNameType =
  | "money"
  | "supply"
  | "demand"
  | "blackout"
  | "customers"
  | "generator"
  | "storage"
  | "build"
  | "buy"
  | "reorder"
  | "pause"
  | "play"
  | "time"
  | "construction"
  | "finances"
  | "forecast"
  | "rate"
  | "fuel"
  | "weather"
  | "severeWeather"
  | "danger"
  | "goal";

export type StoryActionTargetType =
  | {
      card: "FACILITIES";
      view?: "FLEET" | "BUILD_GENERATORS";
      fuel?: FuelNameType;
      facilityId?: never;
    }
  | { card: "FACILITIES"; facilityId: number; view?: never; fuel?: never }
  | {
      card: "INSIGHTS";
      forecastMonth?: number;
      eventKey?: string;
      layer?:
        | "FINANCES"
        | "SUPPLY_DEMAND"
        | "SPARE_CAPACITY"
        | "CASH"
        | "FUEL_PRICES";
    }
  | {
      card: "EVENTS";
      history?: "BLACKOUTS";
      eventKey?: string;
      eventId?: number;
    };

export type EvidenceTargetType =
  | "supply-demand"
  | "interties"
  | "finances"
  | "mission-details"
  | StoryActionTargetType;

export interface EvidenceRequestType {
  id: number;
  runId: number;
  target: EvidenceTargetType;
}

// What the card reducer's navigate action accepts, beyond a bare card name
export interface NavigateActionType {
  name: CardNameType;
  dontRemember?: boolean;
  // Public details and setup screens have a shareable address.
  url?: string;
  replaceCurrentCard?: boolean;
  // A browser traversal delivers the destination and its original return path together.
  restored?: Pick<CardType, "history" | "manualTrail" | "toPrevious">;
  // Manual entry to open and scroll to, for deep links from terms the game shows elsewhere
  entry?: string;
  // Set when a link inside one manual entry opens another: the entry the link sat in, which
  // Back returns to before it leaves the manual
  fromEntry?: string;
  storyTarget?: StoryActionTargetType;
}

export interface CardType {
  url?: string;
  name: CardNameType;
  ts: number;
  history?: CardNameType[];
  toPrevious?: boolean;
  entry?: string;
  // Entries this manual visit followed links away from, newest first. Back walks these before
  // it leaves the manual; they never enter `history`, so the header's back button skips them.
  manualTrail?: string[];
  storyTarget?: StoryActionTargetType;
}

export type ScoreCategoryType = "service" | "financial" | "environmental";
// Old results remain readable without recalculating their recorded scores.
export type LegacyScoreCategoryType =
  "supply" | "netWorth" | "customers" | "rate" | "emissions" | "blackouts";

// Per-category points that sum to `score`; legacy keys are presentation-only compatibility.
export type ScoreBreakdownType = Partial<
  Record<ScoreCategoryType | LegacyScoreCategoryType, number>
>;

export interface ScoreType {
  appVersion?: string; // Build that submitted the score; absent on older records.
  scoreVersion?: number;
  outcome?: "completed";
  scenarioId: number;
  score: number;
  scoreBreakdown: ScoreBreakdownType;
  difficulty: DifficultyType;
  // A FieldValue on the way out (serverTimestamp() is resolved by Firestore, not by us) and a
  // Timestamp on the way back in
  date: Timestamp | FieldValue;
  uid: string;
  // The player's leaderboard name as it was when the score was set, denormalized so that
  // rendering a board is one query rather than one plus a profile read per row. Absent on scores
  // set before display names existed, and those fall back to Anonymous
  displayName?: string;
}

export type MeaningfulDecisionKindType =
  "asset" | "sale" | "rate" | "policy" | "operation" | "dispatch" | "trading";

/** One accepted player decision after lifetime no-ops and reversals are coalesced. */
export interface MeaningfulDecisionType {
  key: string;
  lever: string;
  label: string;
  month: number;
  kind: MeaningfulDecisionKindType;
  before: string;
  after: string;
}

export interface LocalStoragePlayedType {
  scenarioId: number;
  date: string; // Stringified new Date()
  timesPlayed: number;
}

export interface DateType {
  minute: number;
  minuteOfDay: number; // 0 - 1439
  hourOfDay: number; // 0 - 23
  hourOfFullYear: number;
  percentOfMonth: number; // 0 - 1
  percentOfYear: number; // 0 - 1
  month: MonthType;
  monthNumber: number; // 1 - 12
  monthsElapsed: number;
  year: number;
}

export interface RawWeatherType {
  YEAR: number;
  MONTH: number;
  TEMP_C: number;
  CLOUD_PCT: number; // 0 - 100
  WIND_KPH: number;
  // Present only in v2 weather files whose catalogue entry has an offshore sampling point.
  WIND_OFFSHORE_KPH?: number;
  // Hydro turns this into watershed snowpack, runoff and reservoir inflow. Other downstream
  // effects such as snow sitting on panels and thermal-plant cooling water remain out of scope.
  PRECIP_MM: number; // in that hour
}

// All amounts are the average across the time window
export type TickPresentFutureType = Partial<FuelPricesType> &
  HistoryForecastShared & {
    /** Physical imports by contract, including when the current frame is reforecast. */
    agreementImportedW?: Record<string, number>;
    /** Portion of total exports delivered through signed sales on regional interfaces. */
    agreementExportedW?: number;
    /** Interval settlements, separate from physical imports. */
    agreementAvailableMWh?: Record<string, number>;
    agreementUsefulMWh?: Record<string, number>;
    agreementPayments?: Record<string, number>;
    agreementUsefulValues?: Record<string, number>;
    /** Already settled on this frame and retained across no-elapsed forecasts. */
    expensesExpansionInterest?: number;
    /** Net overhaul payments already booked in this tick's O&M, including reversals. */
    expensesRenewal?: number;
    /** Net winterization and gas conversion payments posted in this tick's O&M. */
    expensesRetrofit?: number;
    /** This frame's payment for committed energy that was not imported. */
    agreementUnusedExpenses?: number;
    /** Closing minimum payments keyed by the elapsed month they settle. */
    agreementClosingExpenses?: Record<string, number>;
    territories?: Partial<Record<TerritoryId, TerritoryTick>>;
    minute: number;
    supplyW: number; // Watts
    availableSupplyW?: number; // Supply plus unused fuel-burning generation capacity
    demandW: number; // Watts
    reserveW?: number; // Signed supply margin plus local spare output reachable next tick
    importKgco2ePerMWh?: number; // Modeled mix of usable neighboring import capacity
    // Components sum to demandW; monthly chart averages preserve the breakdown in saves.
    demandByType: DemandByTypeType;
    solarIrradianceWM2: number;
    windKph: number;
    windOffshoreKph?: number;
    // Wind at the Airborne Wind curve's 100m reference height. Kept separate from windKph,
    // whose legacy onshore siting multiplier is already baked in.
    windAirborneKph: number;
    temperatureC: number;
    storedWh: number;
    precipitationMm: number; // Representative month's total over the hydro watershed
    snowpackMm: number; // Snow-water equivalent remaining in that watershed
    hydroRunoffMm: number; // Rain plus snowmelt available after catchment losses this month
    hydroReservoirWh: number; // Conventional-hydro reservoir energy, separate from storage
    hydroReservoirCapacityWh: number;
    hydroSpillWh: number; // Water above reservoir capacity lost during this tick
    hydroMandatedReleaseW: number; // Must-run water-rights flow through turbines
    storageChargeW?: number; // Actual grid draw before conversion losses
    storageDischargeW?: number; // Actual energy returned to the grid
    storageLossWh: number; // Charging conversion plus self-discharge / evaporation this tick
    // The exponentially smoothed bill customers respond to, rather than the slider's latest value
    customerRate: number;
    customerBillingRate?: number; // Delivered-energy blended rate, including enrolled offers.
    deferredResidentialWh?: number; // Unscaled representative-day energy awaiting late-evening use.
    deferredResidentialWhStart?: number; // Queue before this tick, retained when forecasts trim prior history.
    deferredResidential?: DeferredResidentialLoad[]; // Outstanding energy tied to its original recovery window.
    deferredResidentialStart?: DeferredResidentialLoad[]; // Before this tick, for repeated forecasts.
    shiftedResidentialW?: number; // Returned enrolled residential load, billed at the late rate.
    deferredCharging?: DeferredResidentialLoad[];
    deferredChargingStart?: DeferredResidentialLoad[];
    evShiftedW?: number;
    evRecoveredW?: number;
    customerBatteryWh?: number; // Customer storage, separate from utility-owned facilities.
    customerBatteryWhStart?: number;
    customerBatteryChargeW?: number;
    customerBatteryGridChargeW?: number;
    customerBatteryDischargeW?: number;
    customerBatteryLossWh?: number;
    rooftopSurplusW?: number;
    // Home and business load before rebate programs, and what efficiency and rooftop solar removed
    // from it this tick. Campaigns also meter eligible load and zero savings with programs off.
    rebateEligibleW?: number;
    efficiencySavedW?: number;
    rooftopSolarW?: number;
    supplyByFuel: FuelProductionType;
    /** Positive gross flow into/out of the player's grid during this tick. */
    entitlementImportedW?: number;
    entitlementImportCapacityW?: number;
    importedW?: number;
    storageImportedW?: number; // Subset of imports consumed by utility storage, not customers.
    exportedW?: number;
    transmissionCapacityW?: number;
    /** Resolved route restrictions shared by dispatch and intertie forecasts. */
    transmissionCapacityLimitsWByCorridor?: Record<string, number>;
    marketPricePerMWh?: number;
    renewableCapacityFactors?: Record<string, number>;
  };

export type DerivedHistoryKeysType = Exclude<
  NonNullable<
    {
      [Key in keyof DerivedHistoryType]: DerivedHistoryType[Key] extends number
        ? Key
        : never;
    }[keyof DerivedHistoryType]
  >,
  "minimumSupplyMarginW"
>;
export interface DerivedHistoryType extends MonthlyHistoryType {
  profit: number;
  profitPerkWh: number;
  revenuePerkWh: number;
  expenses: number;
  kgco2ePerMWh: number;
}

// Basically, downsample per-tick information so that I can store it for the entire game, which could go 100+ years
export interface MonthlyHistoryType extends HistoryForecastShared {
  // Compact monthly averages for all non-financial Insights layers.
  chartAverage?: TickPresentFutureType;
  chartTickWeight?: number;
  year: number;
  month: number;
  supplyWh: number; // total
  demandWh: number; // total
  /** Campaign meters; absent historical observations remain unverifiable, never inferred as zero. */
  efficiencySavedWh?: number;
  efficiencyEligibleWh?: number; // Gross Residential + Commercial demand before efficiency/rooftop.
  eveningDemandWh?: number; // Demand from 17:00 inclusive to 21:00 exclusive.
  eveningUnservedWh?: number;
  // Persisted simulation facts used by story checkpoints. These are deliberately raw totals,
  // not narrative classifications such as "reliable" or "gas-heavy".
  deliveredWhByFuel: FuelProductionType;
  peakDemandW: number;
  // The tightest instantaneous reserve in the month. Negative means supply fell short. Kept so
  // scenario debriefs can explain an event without retaining every tick for the whole run.
  minimumSupplyMarginW?: number;
}

interface HistoryForecastShared {
  expensesPolicy: number; // Monthly funded upgrades.
  revenueExports: number;
  revenueGrants: number; // Scenario grants, excluded from customer electricity rates
  expensesImports: number;
  cash: number;
  customers: number;
  netWorth: number;
  revenue: number; // total
  expensesFuel: number; // total
  expensesOM: number; // total
  expensesCarbonFee: number; // total
  expensesInterest: number; // total - only the interest payments count as an expense, the rest is just a settling of balances between cash and liability
  kgco2e: number; // Local generation, purchased electricity and construction under way
  localKgco2e?: number;
  importedKgco2e?: number;
  // Embodied emissions from everything currently being built, spread evenly across each
  // project's construction period. Deliberately outside the carbon fee's base: a fee prices
  // what a grid burns, while this is mostly incurred in someone else's supply chain.
  constructionKgco2e?: number;
  // Point in time rather than totals: what a new loan would cost, and what prices were doing,
  // as of this tick / the end of this month. Summing them would be meaningless, so reduceHistories
  // keeps the last one it sees, the way it does for cash and net worth.
  interestRate: number; // Annual, as a fraction. Prime plus the company's own credit premium
  inflationRate: number; // Annualised, as a fraction. Can be negative
}

export interface FuelType {
  kgCO2ePerBtu: number; // Measured from raw stock / before generator efficiency loss
  // Counted towards emissions and the score, but not charged the carbon fee (biogenic CO2)
  feeExempt?: boolean;
}

/**
 * `A` with every field that only `B` declares typed as absent. A union of two such types can be
 * narrowed on any one-sided field (`if (facility.peakWh)`), and reading a one-sided field before
 * narrowing yields `T | undefined` instead of a compile error.
 */
type Exclusive<A, B> = A & { [K in Exclude<keyof B, keyof A>]?: undefined };

/** Storage is the member with `peakWh`; narrow with `isStorage` or on that field directly. */
export type FacilityOperatingType =
  | Exclusive<GeneratorOperatingType, StorageOperatingType>
  | Exclusive<StorageOperatingType, GeneratorOperatingType>;

/** Narrows a shopping or operating facility union to its storage member. */
export function isStorage<T extends { peakWh?: number }>(
  facility: T,
): facility is Extract<T, { peakWh: number }> {
  return facility.peakWh !== undefined;
}

/** Fixed nominal upkeep that remains payable even when its inherited plant is paused. */
export interface FacilityMaintenanceObligationType {
  /** January-anchored calendar month, 1-based. */
  startsMonth: number;
  monthlyCost: number;
  reason: string;
}

interface SharedOperatingType
  extends LoanInfo, LifetimeTotals, ConstructionEmissions {
  /** Added capacity stays unavailable until this project completes. */
  expansionInProgress?: FacilityExpansionInProgressType;
  /** Nominal additions included in buildCost, priced separately from the original equipment. */
  completedExpansions?: FacilityExpansionCapital[];
  /** Outstanding loans from completed capacity projects. */
  expansionLoans?: FacilityExpansionLoanType[];
  /** Last started expansion identity, retained after cancellation and completion. */
  expansionSequence?: number;
  /** Capacity and construction booked by projects after an inherited facility was acquired. */
  acquiredExpansion?: Required<ConstructionEmissions> & {
    addedCapacityW: number;
    investedCapital: number;
  };
  startingAssetId?: string;
  territoryId?: TerritoryId;
  /** Exactly one developed map cell in games with physical placement. */
  tileId?: TerritoryTileId;
  /** Transfer restrictions on inherited assets; absent means ordinary resale value. */
  cashBackMultiplier?: number;
  saleRestricted?: boolean;
  maintenanceObligation?: FacilityMaintenanceObligationType;
  /** Permanent disconnection from this January-anchored calendar month (1-based). */
  permanentShutdownMonth?: number;
  id: number; // Monotonically increasing
  // Signed for storage: negative while charging
  currentW: number;
  yearsToBuildLeft: number;
  minuteCreated: number; // That the user clicked buy, not construction complete
  // Set when construction completes; absent while the facility is still being built.
  minuteOperational?: number;
  /** Staged retrofit, renewal or conversion on this facility. */
  upgradeInProgress?: FacilityUpgradeInProgressType;
  /** Renewal resets equipment age without changing the site's opening or purchase price.
   * Prior depreciation not covered by the work stays off the books. */
  renewal?: { minute: number; retainedDepreciation: number };
  // Absent until the player first toggles it
  paused?: boolean;
  // The game's inflation index on the day it was bought, which its quoted O&M, variable O&M and
  // start costs are denominated in. Operating costs escalate from here with the index rather
  // than staying frozen in purchase-year dollars. Absent (1) for the starting fleet.
  costIndexAtBuild?: number;
}

export interface GeneratorOperatingType
  extends GeneratorShoppingType, SharedOperatingType {
  /** Separate project debt keeps any standing loan on its original terms. */
  repowerLoan?: LoanInfo;
  // Unit commitment is distinct from instantaneous output: a plant ramps through outputs below
  // its stable minimum while starting and stopping, but cannot remain there indefinitely.
  committed?: boolean;
  // Last real-tick state for start edge detection. Forecast/pre-roll dispatch mutates currentW,
  // so currentW alone cannot distinguish a player-visible start from a synthetic one. For
  // minimum-load plants this records commitment rather than a literal positive currentW.
  generatingLastRealTick?: boolean;
  reservoirWh?: number;
  hydroLastInflowWh?: number;
  hydroLastSpillWh?: number;
  hydroLastMandatedReleaseWh?: number;
  hydroLastBypassWh?: number;
}

export interface StorageOperatingType
  extends StorageShoppingType, SharedOperatingType {
  currentWh: number;
}

/**
 * What building this asset emits in total, resolved from the shopping quote at purchase so a
 * later price or technology revision cannot retroactively change what a standing plant emitted.
 * Accrued into the company's totals over the construction period rather than booked at once.
 * Absent on the starting fleet, which was built before the run began.
 */
export interface ConstructionEmissions {
  constructionKgco2eTotal?: number;
  /**
   * How much of that total the run has already booked. Kept per asset so accrual is driven by
   * how far the build has actually got rather than by elapsed time: the month-boundary pre-roll
   * advances a facility's clock on frames that are never recorded, so a tick-shaped share would
   * quietly lose whatever the pre-roll moved. Catching up against progress cannot.
   */
  constructionKgco2eEmitted?: number;
}

/**
 * What one facility has actually done since it came online, so a row can report whether it is
 * earning its keep rather than only what it cost to build. Accumulated per tick by
 * updateSupplyFacilitiesFinances, and only while the game is really ticking -- a forecast runs
 * against a deep clone of the fleet and throws the clone away, so its ticks never land here.
 */
export interface LifetimeTotals {
  lifetimeWh: number; // Delivered to the grid. Storage counts discharge only, not charging
  // What it could have delivered running flat out over the same span, ie the denominator of its
  // capacity factor. Accrues from the moment construction finishes, so pauses and idle hours
  // count against it the way they do for a real plant
  lifetimePotentialWh: number;
  lifetimeRevenue: number; // Its pro-rata share of what the company sold
  lifetimeExpenses: number; // Its own fuel, O&M, carbon fees and loan interest
  // Representative starts: one on/off edge in the sampled day stands for every day in its month.
  // Inherited plants include estimated starts from their age and typical technology duty.
  // Present only for generators whose maintenance model tracks starts.
  lifetimeStarts?: number;
}

export interface LoanInfo {
  loanAmountTotal: number;
  loanAmountLeft: number;
  loanMonthlyPayment: number;
  // The rate this particular loan was signed at, fixed for its whole 30 year life. Kept per
  // facility rather than read from the current rate so that a later spike cannot push a month's
  // interest above a payment that was struck years earlier, which would grow the balance forever.
  // 0 for anything bought outright.
  interestRate: number;
}

/** Storage is the member with `peakWh`; narrow with `isStorage` or on that field directly. */
export type FacilityShoppingType =
  | Exclusive<GeneratorShoppingType, StorageShoppingType>
  | Exclusive<StorageShoppingType, GeneratorShoppingType>;

export interface StorageShoppingType extends SharedShoppingType {
  peakWh: number;
  maxPeakWh: number; // Maximum size the technology is currently buildable
  roundTripEfficiency: number; // 0 - 1, percentage (even though it's round trip, applied when inserting so capacity looks correct-to-user)
  hourlyLoss: number; // 0 - 1, percentage (water evaporation, heat loss, etc)
  constructionKgco2ePerWh?: number; // See constructionKgco2ePerW
}

export interface GeneratorShoppingType extends SharedShoppingType {
  fuel: FuelNameType;
  maxPeakW: number; // Maximum size the technology is currently buildable
  capacityFactor: number; // 0 - 1, percent of theoretical output actually produced across a year
  // Fraction of nameplate output permanently lost each operating year. Optional because most
  // generator types do not have a well-supported secular output decline.
  annualOutputDegradation?: number;
  btuPerWh: number; // Heat Rate, but per W for less math per frame
  // Lowest steady output as a fraction of nameplate. Starting and shutdown ramps may pass below
  // it transiently; an online unit otherwise produces at least this much.
  minimumStableOutput?: number;
  // "Natural Gas" only: the turbine arrangement. All burn the same fuel, so fuel-keyed rules
  // (prices, cold snaps, charts) treat them alike; this names the technology without relying on
  // the display name, so a later simple-to-combined conversion can change it in place.
  gasCycle?: GasCycleType;
  // Explicit because neither purchased fuel nor a start charge identifies every thermal plant:
  // geothermal buys no fuel, while the Oil facility is an internal-combustion generator.
  tracksStarts?: boolean;
  // Non-fuel expense charged for one physical start. Only present when the technology's source
  // case reports a transferable amount separately from fixed and output-dependent O&M.
  costPerStart?: number;
  // How many starts a year the build quote assumes when annualizing costPerStart. Absent means
  // one a day (ASSUMED_STARTS_PER_YEAR), the peaking turbine's duty; live play charges actual
  // starts either way.
  assumedStartsPerYear?: number;
  // Non-fuel O&M charged against actual generation. Technologies without a separately sourced
  // variable component annualize all non-fuel operating expense into annualOperatingCost.
  variableOperatingCostPerMWh?: number;
  // Conventional hydro only. whPerMm is calibrated against the loaded watershed record so that
  // long-run inflow lands on capacityFactor without flattening wet and dry years.
  reservoirCapacityWh?: number;
  hydroWhPerMm?: number;
  hydroMeanMonthlyInflowWh?: number;
  // Weather hardening chosen at purchase or added later by retrofit. See src/helpers/Hazards.tsx.
  resilience?: FacilityResilienceType;
  // The part of buildCost that pays for the resilience option, kept on the quote so the build
  // dialog can add and remove the option exactly. Dropped once the quote becomes a facility.
  resilienceExtraBuildCost?: number;
  // Levelized cost per Wh at quote time. Infinity when fuel prices have not loaded yet.
  lcWh: number;
  /**
   * Embodied emissions from building the thing: materials, manufacturing, transport and
   * installation, excluding everything the plant does once it runs. Generators carry a per-watt
   * figure and storage a per-watt-hour one; neither carries both, because each storage
   * technology has a fixed duration, which would make a second coefficient unidentifiable.
   * Resolved against the catalogue's year at purchase, so a quote locks its vintage.
   */
  constructionKgco2ePerW?: number;
}

interface SharedShoppingType {
  hydroSiteId?: string;
  name: string;
  description: string;
  available: boolean;
  buildCost: number; // Partially fixed, partially variable (such as size dependent)
  landCost?: number; // Acquisition share of buildCost, locked at purchase and excluded from repairs.
  // When more information is not available, assume that average costs = 1/4 fixed (for avg size), 3/4 variable
  // all costs should be in that year's $ / not account for inflation when possible
  annualOperatingCost: number;
  // all costs should be in that year's $ / not account for inflation when possible
  peakW: number;
  // Present only for technologies whose geography imposes a finite number of project sites.
  // Includes projects under construction because choosing to build has already claimed the site.
  viableLocationsRemaining?: number;
  lifespanYears: number;
  yearsToBuild: number;
  spinMinutes: number; // 1 for renewables, avoiding repeated fallback coercion in the tick loop
}

export type GameToolType =
  | Exclude<MapWorkspaceView, "FACILITIES">
  | "BUILD_GENERATORS"
  | "EVENTS"
  | "PROGRAMS"
  | "INSIGHTS"
  | "SCENARIO";

export type TutorialActionType = GameToolType;

export type TutorialMessage = {
  promptId:
    | "electricity.succeeded"
    | "electricity.failed"
    | "generators.succeeded"
    | "generators.failed"
    | "finances.succeeded"
    | "finances.failed"
    | "pricing.succeeded"
    | "forecasting.succeeded"
    | "forecasting.failed"
    | "trade.succeeded"
    | "trade.failed"
    | "pricing.blackout"
    | "pricing.missedTargetAndLoss"
    | "pricing.missedTarget"
    | "pricing.lossAboveMarket"
    | "pricing.lossBelowMarket"
    | "storage.peakCovered"
    | "storage.peakMissed";
};
export interface TutorialStepRules {
  // Introduced here and retained through this and every later mission in authored order.
  // The scenario objective/score belongs to real scenarios, never tutorials.
  revealActions?: Exclude<TutorialActionType, "SCENARIO">[];
  // The card this step's target lives on. Every step change navigates here, in both
  // directions, so stepping backwards over a step that navigated forwards still lands on
  // the card holding the target instead of leaving the objective pointing at absent UI
  card?: CardNameType | NavigateActionType;
  // A one-way side effect of leaving this step forwards, such as starting the clock. It
  // isn't repeated when stepping backwards, since nothing would undo it - navigation
  // belongs in `card`, which works in both directions
  onNext?: () => Action;
  /** A final reading step that keeps the completed evidence on screen before continuing. */
  resultReview?: NavigateActionType;
  /** Hold a completed live demonstration at its result for the next step. */
  pauseOnAdvance?: boolean;
  /** Hold at this minute of the game year, then let the player continue with Next. */
  pauseAtMinute?: (game: GameType) => number;
  // Reopen the map inspection for this starting asset when reviewing the step.
  reviewFacilityAssetId?: string;
  /** Isolate this starting facility's pause control while general Fleet actions are hidden. */
  facilityPauseAssetId?: string;
  /** A worked project for a step that teaches building rather than siting or sizing. */
  buildGuide?: import("./data/TutorialMap").TutorialBuildGuide;
  /** Keep this guide's site vacant while an earlier step prepares its order. */
  reservedBuildGuide?: import("./data/TutorialMap").TutorialBuildGuide;
  // Runtime restrictions follow authored phases rather than positions in the walkthrough.
  phase?:
    | "GENERATOR_CHOICES"
    | "OPEN_BUILD"
    | "GENERATOR_POWER"
    | "STORAGE_ENERGY"
    | "FORECASTING_BUILD"
    | "FORECASTING_OPENING"
    | "INTERTIE_STRESS_PREPARE"
    | "INTERTIE_STRESS_INSPECT"
    | "INTERTIE_STRESS_SUPPLY";
  // Present = the step is action-gated ("play, don't tell"): the HUD shows a "complete
  // objective" status instead of a Next button, and the walkthrough advances the moment this
  // returns true. Evaluated after every dispatch - including every tick - so keep it to
  // cheap field reads. Tutorial scenarios have fixed authored starting states, so
  // predicates are absolute (e.g. facilities.length >= 2), never relative to step entry
  advanceOn?: (state: AppStateType) => boolean;
  // Explanations still offer Next, but completed deeds can move them along too.
  continueOn?: (state: AppStateType) => boolean;
  // Gate for deeds that leave no distinguishable state behind (a drag re-order, a pause
  // toggle): advance when an action with one of these types is dispatched. Either gate
  // field alone makes the step gated; both may be combined (OR)
  advanceOnAction?:
    string | string[] | ((action: unknown, state: AppStateType) => boolean);
  // An independent application check. By default, entering one restarts the authored scenario at
  // this step, giving it a deterministic, retryable state instead of inheriting whatever the
  // guided portion changed. A capstone that explicitly builds on the guided work can preserve it.
  // Success advances normally; failure pauses for consequence-specific feedback.
  capstone?: {
    preserveProgress?: boolean;
    retryFromPreviousStep?: boolean;
    // Optional authored checkpoint overrides. The normal tutorial and its capstone can therefore
    // teach with different starting economics while still rebuilding the whole Game slice through
    // initGame on entry/retry. Anything omitted inherits the mission's scenario-level value.
    checkpoint?: {
      cash?: number;
      dollarsPerkWh?: number;
      facilities?: ScenarioFacilityType[];
      startingCustomers?: number;
    };
    success: (state: AppStateType) => boolean;
    failure?: (state: AppStateType) => boolean;
    successMessage: TutorialMessage;
    failureMessage:
      TutorialMessage | ((state: AppStateType) => TutorialMessage);
  };
}

export interface TutorialStepPresentation {
  skipBeacon?: boolean;
  // Name an explicit transition when continuing starts a fresh challenge.
  nextLabel?: string;
  // Optional for unguided capstones: ordinary objectives can point at a control for a restrained
  // outline, while a capstone deliberately leaves the player to find the answer themselves.
  target?: string;
  // A specific action for the controller to focus independently of the target ring.
  controllerFocusTarget?: string;
  // The action or reading target, displayed after the context in content.
  action: string;
  content: React.JSX.Element;
  /** Recap for earlier chapters when the live prompt depends on the chapter's grid. */
  reviewText?: string;
  // Game chrome this step doesn't need yet. The first mission starts almost bare and reveals
  // controls as they're taught, so a new player isn't choosing between a dozen buttons before
  // they've made their first move. Presentation only: the gates never depend on it
  hideUi?: TutorialUiIdType[];
  // Presentation-only controls. Game mutations use predicates to exclude rejected actions.
  continueOnClick?: string;
  // Optional wording or target for a genuinely different desktop control. The action dock
  // itself is shared across widths, so navigation lessons use the same target everywhere.
  desktop?: {
    target?: string;
    action?: string;
    content?: React.JSX.Element;
  };
}

export type TutorialStepId =
  | import("./data/StorageTutorial").StorageTutorialStepId
  | "electricity.inspectCoal"
  | "electricity.readOutput"
  | "electricity.openFleet"
  | "electricity.readSupply"
  | "electricity.panMap"
  | "electricity.zoomMap"
  | "electricity.exploreLayers"
  | "electricity.startClock"
  | "electricity.watchNoon"
  | "electricity.pauseSolar"
  | "electricity.resumeSolar"
  | "electricity.readYear"
  | "electricity.reachMidnight"
  | "generators.openBuild"
  | "generators.orderPeaker"
  | "generators.watchConstruction"
  | "generators.diversify"
  | "finances.openInsights"
  | "finances.compareCosts"
  | "finances.currency"
  | "finances.expandChart"
  | "finances.openPrograms"
  | "finances.raiseRate"
  | "finances.earnProfit"
  | "finances.reviewMonth"
  | "pricing.openPrograms"
  | "pricing.lowerRate"
  | "pricing.findGrowth"
  | "pricing.growCustomers"
  | "forecasting.openInsights"
  | "forecasting.readShortage"
  | "forecasting.openBuild"
  | "forecasting.setPower"
  | "forecasting.orderOil"
  | "forecasting.coverAugust"
  | "forecasting.inspectOpening"
  | "forecasting.reviewAugust"
  | "trade.openTrade"
  | "trade.acceptTrade"
  | "trade.openFleet"
  | "trade.readTrade"
  | "trade.importPower"
  | "trade.readFlows";
export interface TutorialStepType extends TutorialStepRules {
  id: TutorialStepId;
}

// Chrome a tutorial step can hide. Most ids map to selectors in app.scss under
// [data-tutorial-hide]; sidePanes is dropped in Compositor.renderCard instead, since the pane grid
// has resizable tracks that hiding a pane with CSS would leave empty. TUTORIAL_UI_SELECTORS lists
// what each one hides for the authoring test
export type TutorialUiIdType =
  | "nav" // bottom navigation, and its hotkeys
  | "build" // Build button, and its hotkeys
  | "menu" // the ⋮ game menu
  | "speed" // speed buttons, and their hotkeys
  | "inspector" // selected site or facility details
  | "facilityActions" // row actions (Pause, Sell, Move) and drag handles
  | "date" // the game date and time
  | "yearProgress" // the thin year progress bar
  | "gridStatus" // reserve and shortfall readouts
  | "balance" // the monthly profit forecast; the cash readout stays visible
  | "mapLayers" // map annotations
  | "sidePanes"; // Insights and Events beside Facilities on tablets and desktops

export function isGatedStep(step: TutorialStepRules): boolean {
  return !!(step.advanceOn || step.advanceOnAction || step.capstone);
}

// A walkthrough moving between two steps. Both ends are named because Back and Next need
// telling apart: a step's onNext only applies to leaving it forwards
export interface TutorialStepChangeType {
  fromStep: number;
  toStep: number;
  tutorialSteps: TutorialStepType[] | undefined;
  scenarioId: number;
  currentCard: CardNameType;
  practice?: boolean;
}

export type ScenarioThemeType =
  "Extreme weather" | "Energy transition" | "Rapid growth";

/** Facility catalog names a data-only scenario mod may adjust. */
export type ModFacilityNameType =
  | "Coal"
  | "Nuclear"
  | "Natural Gas Peaker"
  | "Natural Gas Steam"
  | "Natural Gas CC"
  | "Oil"
  | "Biomass"
  | "Wind"
  | "Offshore Wind"
  | "Airborne Wind"
  | "Solar"
  | "Hydro"
  | "Geothermal"
  | "Enhanced Geothermal"
  | "Battery"
  | "Iron-Air Battery"
  | "Pumped Hydro";

/** Multipliers on a facility's normal catalog calculation. */
export interface FacilityModifierType {
  buildCost?: number;
  annualOperatingCost?: number;
  yearsToBuild?: number;
}

/** A detached first-release runtime; no installed package/library is consulted by simulation. */
export interface ScenarioModType {
  runtimeVersion: 1;
  gameApi: 1;
  packageDigest: string;
  setupDigest: string;
  runtimeDigest: string;
  modRuntimeId: string;
  source: {
    id: string;
    title: string;
    creator: string;
    version: string;
    description: string;
    /** Frozen provenance records whether the package inherited or supplied its goal list. */
    objectiveMode: "inherit" | "replace";
    workshopId?: string;
  };
  parameters: {
    baseScenarioId: number;
    startingYear: number;
    startingMonth?: number;
    durationMonths: number;
    seed: number;
    difficulty: DifficultyType;
    startingCustomers: number;
    startingDemandScale: number;
  };
  rules: CompiledScenarioRules;
  facilities?: Partial<Record<ModFacilityNameType, FacilityModifierType>>;
  programs?: Partial<Record<Extract<PolicyId, "efficiency" | "solar">, number>>;
}

/** Detached, versioned researched rights for a newly inherited starting connection. */
export interface FrozenStartingIntertieAccessType {
  version: 1;
  sourceScenarioId: 111;
  locationId: "LA";
  allocations: {
    corridorId: string;
    capacityW: number;
    availableSupplyW: number;
    availableDemandW: number;
    /** Present in frozen setups written before interties became fixed projects. */
    importAccessWByTier?: [number, number, number, number];
  }[];
}

/** How much of the home region a scenario has reached. */
export interface ScenarioCityGrowthType {
  /** Built-up tiles of the home city that are wired and painted, home first. */
  cityTiles: number;
  /** Neighboring municipal utilities for sale, nearest home first. */
  neighborUtilities: number;
  /** Towns offered ahead of the nearest-first order. */
  firstNeighborTowns?: string[];
}

/** Prices grid work for the year it is ordered instead of at the modern catalogue. */
export interface ScenarioHistoricalGridCostsType {
  /** A local connection costs this share of a modern line in this year, rising until 2005. */
  earlyLineYear: number;
  earlyLineShare: number;
  /** Runs started on an earlier score version hold receipts at the general price. */
  sinceScoreVersion: number;
}

/** What one score point is worth, replacing the ownership's standard rules. */
export interface ScenarioScoreScaleType {
  supplyGWh: number;
  netWorthDollars: number;
  emissionsTonnes: number;
}

/** A term of one company's longer run. */
export interface ScenarioCompanyRunType {
  /** The scenario the run opens with. Its neighbors and regional contracts last the whole run. */
  openingScenarioId: number;
  months: number;
}

/** Sets the opening cash from what the fleet costs, unless the setup chose its own. */
export interface ScenarioOpeningCashType {
  /** The opening plant whose purchase the cash covers. */
  plantAssetId: string;
  /** Months of operating costs held on top. */
  operatingMonths: number;
}

export interface ScenarioType {
  /** Trusted built-ins use the common rules without assigning mod provenance. */
  rules?: CompiledScenarioRules;
  /** Immutable mod effects; installed updates never mutate a running game. */
  mod?: ScenarioModType;
  /** The official event arcs a community package imports; a custom game never carries any. */
  eventScenarioIds?: number[];
  hydroInventoryKey?: string;
  // Persisted in scores, completion and shared links; append new ids rather than renumbering
  id: number;
  name: string;
  icon: string; // assumed to be images/<string>.svg
  locationId: LocationIdType;
  // The full location, for scenarios whose location isn't in LOCATIONS -- which is every custom
  // game, since the player may eventually pick a place no table knows about. When it's set it
  // wins over locationId; getScenarioLocation is the one place that resolves the two.
  location?: LocationType;
  /** The one description of the scenario: the list card and the game details subtitle both show it. */
  summary?: string;
  /** The one risk worth flagging before play, shown as "Watch out" on the game details screen. */
  threat?: string;
  // Player-facing browse categories. A challenge may appear in more than one theme.
  themes?: ScenarioThemeType[];
  // Lower numbers appear first in the compact recommendations; omitted challenges follow.
  recommendationOrder?: number;
  ownership: "Investor" | "Public";
  tutorialSteps?: TutorialStepType[];
  /** A lesson that opens on the compact guided view of the board around home. */
  guidedMap?: true;
  /** Keep the authored order after variable generators receive dispatch priority. */
  authoredStartingDispatch?: boolean;
  /** Explicit scenario override. Tutorials default off; ordinary games use location availability. */
  intertiesEnabled?: boolean;
  /** Pre-existing, debt-free operational connections using this scenario's access allocation. */
  startingInterties?: string[];
  /** Existing purchases on an operating interface. Rates are in opening-year dollars. */
  startingAgreements?: {
    corridorId: string;
    purchases: UtilityEntitlementType[];
  };
  /** Frozen rights for inherited connections; absent snapshots retain their original access. */
  startingIntertieAccess?: FrozenStartingIntertieAccessType;
  // Pins the run's RNG so it plays out identically every time. Every authored scenario leaves
  // this off and draws a fresh seed each play; only the custom game screen sets it
  seed?: number;
  startingYear: number;
  /** First playable calendar month, 1–12; omitted means January. */
  startingMonth?: number;
  /** Recovery terms keep service scoring without blackout dismissal. */
  reliabilityFailureDisabled?: boolean;
  cash: number;
  // When absent, the location profile supplies the starting grid size.
  startingCustomers?: number;
  // Customer count and utility-scale load are not interchangeable. Authored scenarios can
  // calibrate the ordinary customer-driven baseline; otherwise the location profile is enough.
  startingDemandScale?: number;
  /** Captive recovery territories retain their service obligation during blackouts. */
  retainCustomersDuringShortages?: boolean;
  /** Optional weather/daily peak calibration; 1 preserves the original demand shape. */
  demandShapeExponent?: number;
  // Absolute loads owned by this scenario. A Data Centers schedule replaces the generic regional
  // data-center curve unless marked as a marginal addition with supplementsBackground.
  loadAdditions?: ScenarioLoadAdditionType[];
  /** Optional mission gate evaluated at the authored end date. */
  minimumCustomerRetention?: number;
  dollarsPerkWh: number;
  /** A public utility's lifetime scoring benchmark in starting-year dollars per kWh. */
  publicRateTarget?: number;
  durationMonths: number;
  endTitle?: string;
  endMessage?: string;
  feePerKgCO2e: number;
  /** Custom setup follows the location blend until the player edits the fleet. */
  startingFleetSource?: "regional" | "manual";
  /** Shows the selected setup mode to co-op guests. Not a difficulty. */
  coopSetupMode?: "standard" | "custom";
  facilities: ScenarioFacilityType[];
  /** Neighboring utilities the company can acquire, with their inherited supply contracts. */
  utilityMarket?: UtilityMarketType;
  /** Without it, the whole home region is there from the start. */
  cityGrowth?: ScenarioCityGrowthType;
  /** The home city's landmark stays off the map before this year. */
  homeLandmarkFromYear?: number;
  historicalGridCosts?: ScenarioHistoricalGridCostsType;
  scoreScale?: ScenarioScoreScaleType;
  /** Rule events, by id, that runs started before this score version may have passed without. */
  eventScoreVersions?: Record<string, number>;
  /** Plants, sizes, prices and project checks follow the calendar year. */
  periodTechnology?: true;
  /** Weather from before the record is modeled instead of left blank. */
  modeledPastWeather?: true;
  /** Forecast refreshes and pre-rolls put the fleet, loans, cash and customers back. */
  reforecastKeepsState?: true;
  /** The calendar year each customer program opens. The programs screen opens with the first. */
  programOpeningYears?: Partial<Record<PolicyId, number>>;
  companyRun?: ScenarioCompanyRunType;
  openingCash?: ScenarioOpeningCashType;
  /** Money goals are stated in the dollars of their year, not the opening year's. */
  moneyBasis?: "nominal";
  /** Monthly energy meters run even with no current goal for them, for later terms to read. */
  recordsEnergyMeters?: true;
}

export interface UtilityEnergySharesType {
  Residential: number;
  Commercial: number;
  Industrial: number;
}
/** An inherited supply contract; capacity steps down or ends in its authored years. */
export interface UtilityEntitlementType {
  id: string;
  name: string;
  nominalW: number;
  deliverability: number;
  /** Price-year dollars. */
  pricePerMWh: number;
  marketId?: string;
  emissionsKgPerMWh?: number;
  balancing?: boolean;
  /** Honor the original rate with inflation only, without a new discount or spot cap. */
  indexedPrice?: true;
  /** Exclusive January expiry, independent of a partial reduction. */
  endYear?: number;
  reductionYear?: number;
  reducedNominalW?: number;
}
/** One utility's customers and network, either the player's own or a competitor's. */
export interface UtilityAreaType {
  id: UtilityId;
  name: string;
  customers: number;
  addressablePool: number;
  energyShares: UtilityEnergySharesType;
  /** Seeded variation of each sector's share, as a fraction; defaults to 0.1. */
  energyMixVariation?: number;
  demandScale: number;
  demandShapeExponent: number;
  /** Price-year dollars a year to run and renew the distribution network. */
  annualNetworkOM: number;
  /** Interface rating for inherited contract deliveries. */
  sourceInterfaceW: number;
  /** Interface corridor that prices this utility's inherited contracts. */
  corridorId: string;
  entitlements: UtilityEntitlementType[];
}
/** A utility the player can buy once its connected land borders one of the competitor's tiles. */
export interface UtilityCompetitorType extends UtilityAreaType {
  /** The real town the competitor serves. The regional board draws its city there. */
  town: string;
  /** Corridor between the two companies; it prices purchases from this seller. */
  tieCorridorId?: string;
  lat: number;
  long: number;
  /** Listing in price-year dollars, including the opening fleet unless explicitly excluded. */
  equityPrice: number;
  /** Generated listings quote the network equity before adding the inherited fleet. */
  equityPriceExcludesFleet?: true;
  assumedDebt: number;
  fee: number;
  facilities: ScenarioFacilityType[];
}
/** A tradable block of supply, signed with a utility the company owns at the time. */
export interface UtilityAgreementBlockType {
  /** Regional intertie commercial product; absent for authored contracts. */
  product?: import("./helpers/RegionalPowerContracts").RegionalContractProduct;
  id: string;
  utilityId: UtilityId;
  /** A purchase from a competitor; it ends when the company acquires that seller. */
  sellerUtilityId?: UtilityId;
  name: string;
  /** First year the block can replace lost supply. */
  lossYear: number;
  nominalW: number;
  years: number;
  /** Price-year dollars; sale blocks use the market price instead. */
  pricePerMWh?: number;
  marketId?: string;
  direction?: "buy" | "sell";
  /** Corridor that prices the block; defaults to its utility's corridor. */
  corridorId?: string;
}
/** A dated notice about the market's contracts, optionally only once a utility is owned. */
export interface UtilityMarketNoticeType {
  year: number;
  ownedUtilityId?: UtilityId;
  title: string;
  text: string;
  importance: "NOTABLE" | "CRITICAL";
  reportedKey: string;
  actionTarget:
    | { card: "FACILITIES"; view: "FLEET" }
    | { card: "INSIGHTS"; layer: "SUPPLY_DEMAND" };
}
/**
 * Acquisitions, inherited contracts and agreement blocks for one scenario. Any scenario on a
 * regional board can declare one. The home utility's fleet is the scenario's own facilities.
 */
export interface UtilityMarketType {
  /** Year whose dollars price every listing, contract and network figure. */
  priceYear: number;
  /** Inherited contracts end on 1 January of this year. */
  contractEndYear: number;
  /** Market whose import emissions apply to a contract that names none. */
  marketId: string;
  home: UtilityAreaType;
  competitors: UtilityCompetitorType[];
  agreementBlocks: UtilityAgreementBlockType[];
  notices?: UtilityMarketNoticeType[];
  /** Price-year cost of an inherited asset's existing cold-weather package, by asset id. */
  coldPackageCosts?: Readonly<Record<string, number>>;
  /** Ownership goals of the scenario; a mod's own rules replace them. */
  objectives?: CompiledRuleObjective[];
}

/** An authored starting asset may already have spent years in service when a scenario opens. */
export type ScenarioFacilityType = Partial<FacilityShoppingType> & {
  /** Catalog identity of the original asset; never transferred to a replacement. */
  assetId?: string;
  initialAgeYears?: number;
  /** Fraction of depreciated value transferable on sale, from 0 to 1. */
  cashBackMultiplier?: number;
  saleRestricted?: boolean;
  maintenanceObligation?: FacilityMaintenanceObligationType;
  /** Permanent disconnection from this January-anchored calendar month (1-based). */
  permanentShutdownMonth?: number;
  /**
   * Share of its reservoir a starting hydro plant holds on the opening tick. Defaults to the
   * neutral half-pool. A scenario that opens on a known lake level, or in a hemisphere whose
   * dry season arrives before its first wet one, has to be able to say so.
   */
  initialReservoirFraction?: number;
  /**
   * Optional player-facing name for an authored aggregate or gameplay proxy. It replaces the
   * facility's name, which the fleet also uses to find its icon, so a label on anything but a
   * Uranium plant needs matching artwork under `public/images/`.
   */
  label?: string;
};

export interface ScenarioLoadAdditionType {
  id: string;
  label: string;
  startsYear: number;
  /** Calendar month, 1-12. Defaults to January. */
  startsMonth?: number;
  /** Maximum total load after the start date, never an annual increment. */
  peakW: number;
  loadFactor: number;
  /** Adds a marginal campus on top of existing regional data-center demand and growth. */
  supplementsBackground?: boolean;
  /**
   * The two end uses a scenario can own outright. Both sit outside the regional sector mix: a
   * grid either has the mine or the campus on it or it does not, and neither scales with the
   * customer count. "Data Centers" replaces the generic regional curve unless supplementsBackground is true; "Mining"
   * has no generic curve and is purely additive.
   */
  demandType: "Data Centers" | "Mining";
}

/**
 * What kind of thing happened, which is all the event log's icons and colours are keyed off.
 * The text itself is written where the event is raised, since that's the only place that knows
 * how much energy went unserved or which fuel moved.
 */
export type GameEventKindType =
  | "BLACKOUT"
  | "BLACKOUT_OVER"
  | "CONSTRUCTION"
  | "BUILD"
  | "SELL"
  | "LOAN"
  | "FUEL_PRICE"
  | "FUEL_CROSSOVER"
  | "WORLD_EVENT";

export type GameEventImportanceType = "ROUTINE" | "NOTABLE" | "CRITICAL";

/**
 * One line of the company's history.
 *
 * A blackout used to be a toolbar that pulsed and then stopped, a finished plant a toast that
 * lasted four seconds - so a player who was looking at another pane, or away from the screen,
 * had no way to find out what had happened to them. These are kept instead.
 */
export interface GameEventType {
  // Monotonic within a run, so React has a key that doesn't move when the log is trimmed
  id: number;
  kind: GameEventKindType;
  // When it happened, as the game clock read it at the time ("Mar 2024")
  label: string;
  message: string;
  // Most entries are passive history. Important entries can interrupt the clock, stand out in
  // the log and take the player to the screen where the consequence can be investigated.
  importance?: GameEventImportanceType;
  actionTarget?: StoryActionTargetType;
  title?: string;
  concept?: ConceptNameType;
  storyPhaseKey?: string;
  turningPointPriority?: number;
}

export type StoryAttributeValueType =
  string | number | boolean | string[] | number[];

export type WeatherHazardType = "HAIL" | "EXTREME_COLD";
export type ResilienceUpgradeType = "coldWeatherPackage" | "solarTrackers";

/** Weather hardening on one facility. Each field only applies to the fuel noted beside it. */
export interface FacilityResilienceType {
  // "Sun" only, and only at build: single-axis trackers that follow the sun and stow in hail
  solarTrackers?: boolean;
  // "Sun" with trackers: the share of hail damage a tracked array still takes, fixed at build by
  // the stow angle the trackers of that year could reach.
  trackerHailDamageFactor?: number; // (0, 1]
  coldWeatherPackage?: boolean; // Gas, coal, nuclear, and onshore wind
  // "Natural Gas" fuel only: the coldest representative-day minimum the plant runs through without a
  // derate, resolved at build or retrofit from the location so it cannot drift afterwards.
  designMinTempC?: number; // [-60, 0]
}

/**
 * Location exposure to hail and extreme cold. Simplified game balance rounded from published
 * climatologies, not a site-specific risk assessment; see src/data/Hazards.tsx for sources.
 */
export interface WeatherHazardProfileType {
  /** Expected hailstorms per year damaging enough to break utility PV modules at a site. */
  damagingHailPerYear: number;
  /** Whether plants are winterized by default here, and cold must be deeper to strain gas supply. */
  coldClimate: boolean;
  /** Representative-day minimum below which regional gas supply is strained; defaults by climate. */
  regionalColdThresholdC?: number;
  source: string;
}

export interface RenewFacilityAction {
  facilityId: number;
  quotedCost: number;
}

/** The action payload for upgrading or repowering a standing facility. */
export interface RetrofitFacilityAction {
  facilityId: number;
  upgrade: FacilityUpgradeType;
  /** Only coal repowers offer financing. Older commands pay cash. */
  financed?: boolean;
}

/** Size is watts for generation and watt-hours for storage. Prices always come from the host. */
export interface ExpandFacilityAction {
  facilityId: number;
  targetSize: number;
  quoteKey: string;
  financed?: boolean;
}

/** Cancel only the exact reviewed project, including across host command delays. */
export interface CancelFacilityExpansionAction {
  facilityId: number;
  quoteKey: string;
}

export interface FacilityExpansionLoanType extends LoanInfo {
  months: number;
  startsMinute: number;
}

/** Size-dependent additions only: identity, age, efficiency and stored energy stay put. */
export interface FacilityExpansionCapital {
  startsMinute: number;
  cost: number;
  landCost: number;
}

export interface FacilityExpansionInProgressType
  extends ConstructionEmissions, FacilityExpansionCapital {
  projectSequence: number;
  targetSize: number;
  targetPeakW: number;
  targetPeakWh?: number;
  loan?: FacilityExpansionLoanType;
  annualOperatingCostDelta: number;
  costPerStartDelta: number;
  yearsToBuild: number;
  yearsToBuildLeft: number;
  quoteKey: string;
}

export const COAL_REPOWER_UPGRADES = [
  "coalToGasCC",
  "coalToGasPeaker",
] as const;
export type CoalRepowerType = (typeof COAL_REPOWER_UPGRADES)[number];

export type FacilityUpgradeType =
  ResilienceUpgradeType | "combinedCycle" | CoalRepowerType;

export function isCoalRepower(upgrade: unknown): upgrade is CoalRepowerType {
  return upgrade === "coalToGasCC" || upgrade === "coalToGasPeaker";
}

/**
 * Work on a standing facility. The upgrade takes effect at completesMinute.
 * Cancellation before then returns the project's equity.
 */
export interface FacilityUpgradeInProgressType {
  upgrade: FacilityUpgradeType | "renewal";
  cost: number; // Capitalized project price before financing
  startsMinute: number;
  completesMinute: number;
  /** Rated gas output approved when a coal repower starts. */
  targetPeakW?: number;
  /** Embodied emissions booked over a coal repower's construction interval. */
  constructionKgco2eTotal?: number;
}

export interface WorldEventEffectsType {
  /** Surviving nameplate capacity of each affected corridor, in watts, including upgrades. */
  transmissionCapacityLimitsWByCorridor?: Record<string, number>;
  fuelPriceMultipliers?: Partial<Record<FuelNameType, number>>;
  temperatureOffsetC?: number;
  demandMultiplier?: number;
  /** Multiplies modeled watershed inflow before it reaches a hydro reservoir. */
  hydroRunoffMultiplier?: number;
  // An override rather than a multiplier. Content validation rejects overlapping policy phases.
  carbonFeePerKgCO2e?: number;
  buildCostMultipliersByFuel?: Partial<Record<FuelNameType, number>>;
  operatingCostMultipliersByFuel?: Partial<Record<FuelNameType, number>>;
  /** Fixed company-wide operating expense charged once per active story month. */
  operatingExpensePerMonth?: number;
  facilityOutputMultipliersByFuel?: Partial<Record<FuelNameType, number>>;
  /** Cold-only losses; installed winterization halves their loss on each facility. */
  winterizationOutputMultipliersByFuel?: Partial<Record<FuelNameType, number>>;
  facilityOutputMultipliersById?: Record<string, number>;
}

/** Pure simulation summary exposed to authored story phases. */
export interface StorySnapshotType {
  deliveredWhByFuel12m: Partial<Record<FuelNameType, number>>;
  demandWh12m: number;
  unservedWh12m: number;
  netIncome12m: number;
  peakDemandW12m: number;
  firmPeakW: number;
  storagePeakW: number;
  storagePeakWh: number;
  facilities: Array<{
    id: number;
    name: string;
    fuel?: FuelNameType;
    ageYears: number;
    peakW: number;
    operational: boolean;
    minuteCreated?: number;
    startingAssetId?: string;
  }>;
}

/** A pure summary of an event's completed monthly window. */
export interface StoryPeriodSnapshotType {
  deliveredWhByFuel: Partial<Record<FuelNameType, number>>;
  demandWh: number;
  unservedWh: number;
  netIncome: number;
  peakDemandW: number;
}

/** One deterministic, time-bounded occurrence created by the world-event engine. */
export interface ActiveWorldEventType {
  // Definition id plus location/date, stable for the same seeded run
  key: string;
  definitionId: string;
  startsMinute: number;
  endsMinute: number;
  attributes: Record<string, StoryAttributeValueType>;
  effects: WorldEventEffectsType;
  /** False for surprises that must not appear in the event list or forward forecasts. */
  forecastable?: boolean;
  // Presentation travels with a persisted occurrence so the Events pane can continue to explain
  // an ongoing effect after a save/load without re-resolving authored content.
  title?: string;
  message?: string;
  concept?: ConceptNameType;
  importance?: GameEventImportanceType;
  actionTarget?: StoryActionTargetType;
}

export interface WorldEventStateType {
  active: ActiveWorldEventType[];
  // Resolved live occurrences survive expiry so recovery copy, saves, matrix reports,
  // and debrief selection can refer to the exact onset-time attributes and facility IDs.
  occurrences: ActiveWorldEventType[];
  // A bounded record of month/definition checks prevents a save resumed in the same month from
  // drawing (and announcing) the same occurrence twice.
  checkedKeys: string[];
}

export type PolicyId =
  | "efficiency"
  | "solar"
  | "timeOfUse"
  | "curtailment"
  | "evCharging"
  | "battery";
export type PolicyTier = "Off" | "On";
export interface DeferredResidentialLoad {
  energyWh: number; // Unscaled representative-day energy.
  recoveryStartMinute: number; // Absolute simulation minute, including across month boundaries.
  recoveryEndMinute: number;
}
export interface PolicyProgramType {
  tier: PolicyTier;
  startHour?: number; // Four-hour local-clock window; absent means 17 for earlier callers.
  adoption: number; // Rollout progress (0-1) for rebates/flexibility; enrollment for legacy operating offers.
  spending: number; // This month's installations and flexibility payments; legacy tariff credits reduce revenue.
  spent: number; // Cumulative program spending over the run.
  completedMonth?: number; // Last month a finished build-out installed upgrades.
  installs?: [month: number, share: number][]; // Cohorts preserve installation-year eligibility and equipment age.
  touIncreasePercent?: number;
  pending?: Omit<PolicyChangeType, "id">;
}
export interface PoliciesType {
  month: number; // Last processed elapsed month; prevents duplicate enrollment and charges.
  programs: Record<PolicyId, PolicyProgramType>;
}
export interface PolicyChangeType {
  touIncreasePercent?: number;
  id: PolicyId;
  tier: PolicyTier;
  month: number;
  startHour?: number;
}
/** One co-op grid's tick offer or need, planned before any grid settles the shared tick. */
export interface PeerPlan {
  offerW: number;
  shortageW: number;
  /** Optional utility-storage charging, always subordinate to customer shortages. */
  storageChargeW?: number;
  pricePerMWh: number;
  temperatureC: number;
  solarIrradianceWM2: number;
  /**
   * Average emissions of exporting this many watts. Host-only planning closure; never persisted
   * or replicated.
   */
  emissionsAt: (exportedW: number) => number;
}
/** How one company's co-op run ended: it failed and retired, or reached the scenario's term. */
export interface CompanyOutcomeType {
  outcome: "bankrupt" | "fired" | "completed";
  title: string;
  reason?: string;
  /** Months elapsed when the run ended. */
  month: number;
}
/** One row of the co-op result table. */
export interface CompanyResultType extends CompanyOutcomeType {
  objectiveResults?: ObjectiveResult[];
  id: string;
  name: string;
  score: number;
  location?: LocationType;
  cash: number;
  kgco2e: number;
  /** Share of demand served over the whole run. */
  reliability: number;
}
/** What the shared market delivered to one grid this tick. */
export interface PeerSettlement {
  importedW: number;
  /** The part of importedW consumed by utility storage rather than customers. */
  storageImportedW?: number;
  exportedW: number;
  importEmissionsKgPerMWh: number;
}
/** A utility declared by a scenario's utility market. */
export type UtilityId = string;
export type UtilityTargetId = UtilityId;
export type FrontierTerritoryId = `frontier:${number}:${number}`;
export type LandTerritoryId =
  | FrontierTerritoryId
  | "green-uplands"
  | `parcel-${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17}`;
export type TerritoryId = UtilityId | LandTerritoryId;
export type UtilityAcquisitionId = UtilityTargetId | LandTerritoryId;
export type TerrainType =
  | "plains"
  | "city"
  | "forest"
  | "hills"
  | "mountain"
  | "river"
  | "lake"
  | "ocean";
export type CitySizeType = "small" | "medium" | "large";
export type TerritoryTileId =
  FrontierTerritoryId | `${TerritoryId}:city` | `${TerritoryId}:site-${number}`;
/** Legacy recorded territory readings retained for save history. */
export interface TerritoryTick {
  demandW: number;
  supplyW: number;
  generationW: number;
  storageChargeW: number;
  storageDischargeW: number;
  importedW: number;
  exportedW: number;
  unservedW: number;
  curtailedW: number;
}
export interface AcquisitionLoan {
  id: string;
  targetId: UtilityAcquisitionId;
  kind: "purchase" | "assumed";
  principal: number;
  loanAmountLeft: number;
  loanMonthlyPayment: number;
  interestRate: number;
  months: number;
  minuteCreated: number;
}
export interface UtilityNetworkAsset {
  targetId: UtilityTargetId;
  activatedMinute: number;
  initialValue: number;
  retentionLowWatermark: number;
}
export interface UtilityExpansionState {
  networkAssets: UtilityNetworkAsset[];
  loans: AcquisitionLoan[];
  acquisitions: {
    targetId: UtilityTargetId;
    minute: number;
    financed: boolean;
    /** Immutable seller accounts transferred, not a separately simulated customer population. */
    transferredCustomers: number;
  }[];
}
export interface AcquireTileAction {
  tileId: TerritoryTileId;
  quoteKey: string;
}
/** One paid connection on a regional map; pending until `connectionMinute`. */
export interface RegionalConnectionReceipt {
  tileId: FrontierTerritoryId;
  minute: number;
  price: number;
  /** Hexes from the home city when quoted. */
  connectionDistance: number;
  /** First minute the tower is complete and its route to the city is live. */
  connectionMinute: number;
}
export interface AcquireLandAction {
  territoryId: LandTerritoryId;
  quoteKey: string;
}
export interface AcquireUtilityAction {
  targetId: UtilityAcquisitionId;
  financed: boolean;
  quoteKey: string;
}
/** One bounded CEO generation, retaining its own verifiable completed-month evidence. */
export interface LegacyCampaignTermType {
  generationIndex: number;
  scenarioId: number;
  openingCustomers: number;
  referenceRate: number;
  peakMW: number;
  northCapacityMW: number;
  debtAllowance: number;
  goalRateIndex: number;
  goalCostIndex: number;
  emissionsBudgetTonnes: number;
  inheritedDemandMultiplier: number;
  closingCash: number;
  closingCustomers: number;
  closingDebt: number;
  objectiveProgress: ObjectiveProgress;
  objectiveResults: ObjectiveResult[];
  debrief: VictoryDebriefType;
}

/** The physical simulation clock remains continuous; only CEO evidence uses local months. */
export interface LegacyCampaignType {
  version: 1;
  generationIndex: number;
  termStartMonth: number;
  openingCustomers: number;
  referenceRate: number;
  peakMW: number;
  northCapacityMW: number;
  debtAllowance: number;
  /** Frozen conversion from internal anchors to this term's final-year nominal dollars. */
  goalRateIndex: number;
  goalCostIndex: number;
  emissionsBudgetTonnes: number;
  inheritedDemandMultiplier: number;
  openingCash: number;
  openingFleet: VictoryFleetCapacityType[];
  completedTerms: LegacyCampaignTermType[];
  pendingHandover: boolean;
}

export interface GameType {
  /** Selected company mark. An absent selection is resolved from the game's seed. */
  utilityLogo?: import("./data/UtilityLogos").UtilityLogoId;
  utilityColor?: import("./data/UtilityLogos").UtilityColor;
  territoryWeather?: import("./helpers/TerritoryWildfire").TerritoryWeatherState;
  /**
   * Connections bought on the regional map, which every solo scenario uses. Land
   * the layout already wires to the city needs no receipt, so older saves derive their
   * ownership and this list is absent until the first purchase.
   */
  regionalConnections?: RegionalConnectionReceipt[];
  /** Chosen tiles of sold conventional dams. Their reservoirs stay on the regional map. */
  retiredRegionalDams?: { siteId: string; tileId: TerritoryTileId }[];
  /** Surveyed map version for ordinary solo runs. Scenario-authored boards have no stamp. */
  regionalMapVersion?: typeof import("./data/RegionalGeography").CURRENT_REGIONAL_MAP_VERSION;
  /** Save boundary for solo projects committed on the named Hydro board. */
  regionalHydroSitingVersion?: 1;
  /** Immutable opening footprint, used to reserve seller fleets without moving home plots. */
  municipalUtilities?: {
    excludedTownIds: string[];
    openingTiles: FrontierTerritoryId[];
  };
  /** Fresh regional runs opt into local intertie contracts. Published saves keep their rules. */
  regionalContracts?: true;
  utilityExpansion?: UtilityExpansionState;
  /** Isolated co-op grid; never publish its score or run the single-player clock/effects. */
  multiplayer?: {
    seat: string;
    /** Verified against the canonical opening when this world was created. */
    standardSetup?: true;
    /** The shared opening build phase is still active. */
    buildingStartingGrid?: true;
    /** Match seat IDs in palette order, including retired companies. Published for rendering. */
    seatOrder?: string[];
    /** Resolved marks for the shared roster. Published for rendering. */
    utilityLogos?: import("./data/UtilityLogos").UtilityLogoClaims;
    utilityColors?: import("./data/UtilityLogos").UtilityColors;
    territorial?: import("./helpers/MultiplayerTerritory").TerritorialState;
    tileOwners?: Partial<
      Record<
        TerritoryTileId,
        {
          seat: string;
          name: string;
          connectionHalted?: true;
          connection?: import("./helpers/TerritoryConnections").TileConnection;
        }
      >
    >;
    tileReservoirs?: string[];
    tileFacilities?: Partial<
      Record<
        TerritoryTileId,
        import("./helpers/TerritoryMapState").TileFacilityView & {
          seat: string;
        }
      >
    >;
    pricePerMWh?: number;
    /** Set by the host at the rollover where this company's run ends. */
    ending?: CompanyOutcomeType;
    /** Every company whose run has ended, including this one; published by the host. */
    results?: CompanyResultType[];
    /** Requested locally when the co-op Scenario panel is open. */
    outlook?: import("./multiplayer/Outlook").CoopOutlook;
    peers?: {
      id: string;
      name: string;
      locationId: string;
      corridor: TransmissionProjectType;
      availableSupplyW?: number;
      ratingW?: number;
      /** Host projection of both completed, operating endpoints of this peer link. */
      connected?: boolean;
      border?: { here: FrontierTerritoryId; there: FrontierTerritoryId };
      endpoints?: { here: FrontierTerritoryId; there: FrontierTerritoryId };
      /** This neighbor's run ended, so its link no longer carries power. */
      retired?: boolean;
    }[];
    clock?: {
      activeSpeed: SpeedType;
      selectedSpeed: SpeedType;
      reason: string;
      readyRequired: boolean;
      ready: boolean;
      readyCount?: number;
      startingGridDeadline?: number;
      players: {
        id: string;
        name: string;
        selectedSpeed: SpeedType;
        pauseReason?: string;
      }[];
    };
  };
  /** Shared achievement telemetry. */
  desktopAchievements?: import("./achievements/SimulationHooks").AchievementProgress;
  runIdentity?: RunIdentity;
  challenge?: ChallengeInvitation;
  /** Competitive season at the start of this run, independent of the sim build. */
  scoreVersionAtStart?: number;
  /** Progress continued under different simulation rules; refresh future forecasts on load. */
  rulesChanged?: boolean;
  policies?: PoliciesType;
  policyPause?: { token: string; speed: SpeedType };
  /** Presentation speed restored after the pending scenario decision. */
  scenarioChoicePause?: SpeedType;
  seed: number;
  difficulty: DifficultyType;
  scenarioId: number;
  // The scenario the player assembled on the custom game screen. Authored scenarios live in
  // SCENARIOS, this one only ever exists here, so every lookup has to go through getScenario()
  customScenario?: ScenarioType;
  campaign?: LegacyCampaignType;
  location: LocationType;
  speed: SpeedType;
  inGame: boolean;
  feePerKgCO2e: number;
  dollarsPerkWh: number;
  /**
   * A utility's rate can follow inflation, stepping up each January. The player turns
   * following on or off separately from the rate. Absent in saves from before the option
   * existed, which keep the rate they chose.
   */
  rateFollowsInflation?: boolean;
  // Customer price competition starts from the scenario's rate and half of this addressable pool.
  /** The last month offered a cash warning; persisted so reloading cannot repeat it. */
  lowCashWarningMonth?: number;
  // customerRate is the three-month bill average carried between monthly forecast windows.
  customerMarketSize: number;
  customerRate: number;
  // Copied from the scenario at init so saves carry the exact demand contract they started with.
  startingDemandScale: number;
  demandShapeExponent?: number;
  loadAdditions: ScenarioLoadAdditionType[];
  // What a loan signed right now would cost, and the multiplier on prime that gets there.
  // Both recomputed once a month. The premium is kept separately so that a forecast can price
  // future months against where prime is heading while holding the company's own creditworthiness
  // fixed -- what the player does next is exactly what the forecast cannot know.
  interestRate: number;
  creditPremium: number;
  tutorialStep: number;
  /** This walkthrough belongs to the resumable tutorial campaign. */
  tutorialCampaign?: true;
  /** Earliest purchase ID earned in the current chapter of a carried grid. */
  tutorialChapterFirstFacilityId?: number;
  /** The first month’s profit forecast at the starting rate in the Finances tutorial. */
  tutorialFinanceOpeningProfit?: number;
  /** First live delivery from a newly purchased generator in the Forecasting tutorial. */
  tutorialForecastFirstSupply?: { facilityName: string; minute: number };
  tutorialIntertieStress?: {
    active: boolean;
    startsMinute: number;
    suppliedTicks: number;
    completed: boolean;
  };
  date: DateType;
  startingYear: number;
  /** Opening calendar month; the simulation clock remains anchored to January. */
  startingMonth?: number;
  timeline: TickPresentFutureType[]; // anything before currentMinute is history, anything after is a forecast
  monthlyHistory: MonthlyHistoryType[]; // live updated; for calculation simplicity, 0 = most recent (prepend new entries)
  /** Completed-month objective facts, retained independently of presentation history. */
  objectiveProgress?: ObjectiveProgress;
  // Newest first, capped at MAX_EVENTS.
  eventLog: GameEventType[];
  // Keys outlive the capped event log: a once-per-run lesson must not repeat just because its
  // original row was the 101st one and fell off the visible history.
  reportedEventKeys: string[];
  eventLogReadThroughId: number;
  // The blackout underway as of the last tick, so the event log can say how bad it was once it's
  // over. Undefined while the lights are on. Kept in the slice so a save taken mid-blackout
  // reports the same length and shortfall as the run that was never interrupted.
  blackout?: { startMinute: number; unservedWh: number };
  // All-in $/MWh by fuel at the last monthly rollover, used to edge-detect cost-order changes.
  fuelCostSnapshot?: Partial<Record<FuelNameType, number>>;
  /** Fuel prices at the last rollover; absent before it and in older saves. */
  fuelPriceBaseline?: FuelPricesType;
  worldEvents: WorldEventStateType;
  // Headless balance harness only: baseline matrix cells run the identical strategy with authored
  // effects disabled. Undefined means enabled and is what every browser save uses.
  storyEffectsDisabled?: boolean;
  // Headless balance harness only: run the identical strategy with hail and extreme-cold hazards
  // switched off. Undefined means enabled (the browser default).
  weatherHazardsDisabled?: boolean;
  /** Sites that have held an operating dam, including those with a vacant reservoir. */
  commissionedHydroSiteIds: string[];
  facilities: FacilityOperatingType[];
  // Absent in scenarios without intertie access. Enabled scenarios carry an explicit empty state.
  transmission?: TransmissionStateType;
  // Reducer-validated progress for the visible CEO objective; saves persist and validate it.
  meaningfulDecisions: MeaningfulDecisionType[];
  // Headless balance harness can waive the decision gate to isolate economic outcomes.
  meaningfulDecisionGateWaived?: boolean;
}

// Which units the player reads. Only ever affects display: everything the game stores and
// simulates is metric, and helpers/Units converts on the way out. See base/UnitsContext.
export type UnitSystemType = "metric" | "imperial";

export type ScreenEdgePaddingType = 0 | 2 | 4;
export type ClockType = "analog" | "digital";

export interface SettingsType {
  audioEnabled?: boolean;
  // Independent buses: zero mutes one without silencing the other. audioEnabled is the master
  // switch; the browser leaves it undefined until the player grants audio permission.
  musicVolume: number;
  soundEffectsVolume: number;
  controllerVibrationEnabled?: boolean;
  steamTimelineEnabled?: boolean;
  displayCurrency?: "scenario" | "system";
  units: UnitSystemType;
  clockType?: ClockType;
  highQualityGraphics?: boolean;
  autoPauseOnFacilityCompletion?: boolean;
  // Explicit device multiplier; absent in older fixtures means 100%.
  interfaceScale?: number;
  // Percent of the shorter screen edge, shared by the app frame and overlays.
  screenEdgePadding?: ScreenEdgePaddingType;
}

export interface DialogType {
  message: string | React.JSX.Element | React.JSX.Element[];
  title: string;
  action?: (e: React.MouseEvent<HTMLElement>) => void;
  actionLabel?: string;
  // For dialogs where the second choice is an action of its own rather than "never mind" - the
  // end of a tutorial offers the next tutorial or the main menu, and neither is a dismissal.
  // Set alongside notCancellable, this replaces the close button rather than adding a third one
  secondaryAction?: (e: React.MouseEvent<HTMLElement>) => void;
  secondaryLabel?: string;
  tertiaryAction?: (e: React.MouseEvent<HTMLElement>) => void;
  tertiaryLabel?: string;
  destructive?: boolean;
  focusCancel?: boolean;
  notCancellable?: boolean;
  closeText?: string;
  // A milestone worth celebrating, where offering to install the app lands well
  tutorialComplete?: boolean;
  allTutorialsCompleted?: boolean;
  open: boolean;
}

export interface SnackbarType {
  paid?: number;
  action?: (e: React.MouseEvent<HTMLElement>) => void;
  actionLabel?: string;
  /** View actions use the shared eye and keep their destination as an accessible name. */
  actionPlacement?: "view" | "secondary";
  open: boolean;
  message: string;
  detail?: string;
  /** Null keeps the notice available until it is dismissed or resolved. */
  timeout: number | null;
  /** A notice tied to the current run is cleared when that run changes. */
  runId?: number;
  /** Feedback from the open dialog itself, which would otherwise wait for it to close. */
  overModal?: boolean;
  /** The speed to restore when a notice paused solo play. */
  resumeSpeed?: Exclude<SpeedType, "PAUSED">;
  /** A stopped-clock explanation stays in the shared slot ahead of construction. */
  keepsSlot?: boolean;
  /** New snapshots of the same operation replace their predecessors. */
  group?: string;
  /** News with durable evidence yields to the outcome of a player action. */
  routine?: boolean;
}

export type PresentedSnackbar = SnackbarType & { id?: number };

/**
 * The end of a run, which the victory dialog turns into a score screen. Everything here is known
 * the moment the scenario ends; the rank and the score write are enrichment that lands later.
 */
export interface VictoryType {
  scoreVersion?: number;
  runIdentity?: RunIdentity;
  challenge?: ChallengeInvitation;
  scenarioId: number;
  scenarioName: string;
  difficulty: DifficultyType;
  score: number;
  // The per-category points behind `score`, in the order they should be listed
  breakdown: ScoreBreakdownType;
  endTitle?: string;
  endMessage?: string;
  // Only a completed official live run can earn a rank or a competitive personal best.
  ranked: boolean;
  // A community mod run, which is never ranked and never earns achievements
  modded?: boolean;
  // The player's best on this scenario BEFORE this run, read at the moment the scenario ended so
  // that "was 640" reports the run before this one rather than the one just finished
  previousBest?: number;
  // Failed runs retain their breakdown and outcomes without competitive standings.
  outcome?: "completed" | "bankrupt" | "fired";
  debrief?: VictoryDebriefType;
}

export interface VictoryFleetCapacityType {
  fuel: FuelNameType;
  watts: number;
}

/** Browser-local save identity; deliberately independent of scenario and deterministic run IDs. */
export type SaveId = string;
export type SaveStatus = "inProgress" | "completed" | "bankrupt" | "fired";

export interface SaveGameType {
  schemaVersion: number;
  savedAt: string;
  appVersion: string;
  game: GameType;
  commitmentForecast?: SavedCommitmentMetadata[];
}

/** Presentation data only: a saved result can never authorize another leaderboard submission. */
export type SavedRunResult = Pick<
  VictoryType,
  | "scenarioId"
  | "scenarioName"
  | "difficulty"
  | "score"
  | "scoreVersion"
  | "breakdown"
  | "endTitle"
  | "endMessage"
  | "debrief"
> & { outcome: Exclude<SaveStatus, "inProgress"> };

/** A backup retained in the account because this build cannot read its schema. */
export interface IncompatibleCloudSave {
  code: "unsupported" | "incompatible";
  id: SaveId;
  version: string;
}

export interface SaveMetadata {
  cloud?: {
    uid: string;
    id: string;
    version?: string;
    syncedRevision?: number;
    writerDeviceId?: string;
    uploadedAt?: number;
    uploadedMinute?: number;
  };
  id: SaveId;
  name: string;
  createdAt: string;
  lastPlayedAt?: string;
  savedAt: string;
  revision: number;
  status: SaveStatus;
  scenarioId: number;
  scenarioName: string;
  locationName: string;
  difficulty: DifficultyType;
  date: Pick<DateType, "month" | "year">;
}

export interface SaveFileType {
  name: string;
  status: SaveStatus;
  save: SaveGameType;
  result?: SavedRunResult;
}

export interface SaveRecord {
  metadata: SaveMetadata;
  save: SaveGameType;
  result?: SavedRunResult;
}

export interface SaveLease {
  saveId: SaveId;
  writerToken: string;
  revision: number;
}

/** A compact, serializable story of the run captured before the reducer's Immer draft expires. */
export interface VictoryDebriefType {
  /** Display currency captured for custom/historical results; all numeric amounts stay USD. */
  currencyCode?: string;
  objectiveResults?: ObjectiveResult[];
  demandWh?: number;
  startingFleet: VictoryFleetCapacityType[];
  finalFleet: VictoryFleetCapacityType[];
  startingCash: number;
  finalCash: number;
  finalCustomers: number;
  reliability: number;
  unservedWh: number;
  kgco2e: number;
  scenarioMetrics?: Array<{
    /** Raw USD for changing display currency. Older results retain only formatted text. */
    dollars?: number;
    /** Lifetime prices are dollars per kWh in this year's purchasing power. */
    rateYear?: number;
    label: string;
    value: string;
    concept: ConceptNameType;
  }>;
  highlights: Array<
    Pick<GameEventType, "kind" | "label" | "message" | "importance">
  >;
}

/** Choosing a co-op game together: who drives the selection screens, and who is Ready. */
export interface CoopSelectionType {
  local?: true;
  localSetupReady?: boolean;
  role: "host" | "guest";
  selfId?: string;
  utilityLogos?: import("./data/UtilityLogos").UtilityLogoClaims;
  utilityColors?: import("./data/UtilityLogos").UtilityColors;
  utilityLogoError?: string;
  utilityLogoPending?: boolean;
  hostName: string;
  /** Everyone in the lobby, with Ready meaning ready for the selection on screen now. */
  players: {
    id: string;
    name: string;
    host: boolean;
    connected: boolean;
    ready: boolean;
  }[];
  /** This guest marked Ready for the selection on screen now. */
  ready: boolean;
  /** The host has started the match and everyone is loading into it. */
  starting: boolean;
  /** The custom game the host is setting up, mirrored to guests. */
  custom?: ScenarioType;
  buildStartingGrid?: boolean;
  /** The host's regional assignments, or an empty roster if the anchor cannot host everyone. */
  regionalLocations?: readonly LocationType[];
  /** A selected, validated community snapshot; separate from the Custom Game editor. */
  modScenario?: ScenarioType;
  /** Summary while the separate host scenario transfer is arriving. */
  modSummary?: import("./multiplayer/ModBrowse").ModBrowseSummary;
  receivingScenario?: boolean;
  /** What the host has open, in words, such as "Deep Freeze on Easy". */
  viewing?: string;
  /** Host only: the code friends can enter to join. */
  inviteCode?: string;
  hasInviteLink?: boolean;
  /** Host only: this computer has multiplayer saves to load instead. */
  hasSaves?: boolean;
}
/** One request to center the map on a tile, its affected fleet, or the home grid. */
export interface MapFocusTarget {
  tileId?: TerritoryTileId;
  facilityIds?: number[];
  inspectFacilityId?: number;
  flashFacilityId?: number;
}

export interface FastForwardBlackoutSummary {
  count: number;
  firstShortfallW: number;
  peakShortfallW: number;
  ongoing: boolean;
}

export interface UIType {
  feedback?: import("./Feedback").FeedbackContext;
  /** Set while this player chooses a co-op game together with their lobby. */
  coop?: CoopSelectionType;
  // A one-time guide requested by the data center launch; never part of a save or scenario.
  dataCenterGuideRequested?: boolean;
  challengeHref?: string;
  scenarioPreview?: number;
  previewDifficulty?: DifficultyType;
  soloPreviewDifficulty?: DifficultyType;
  // The Insights date range outlives the pane, which unmounts when a narrow layout switches cards.
  insightsViewport?: { viewport: [number, number]; month: number };
  // The chart Insights is holding full screen. Transient presentation state; the tutorial uses
  // the expand action itself, so a stale value can never pre-satisfy a step.
  insightsChartExpanded?: string;
  evidenceRequest?: EvidenceRequestType;
  mapFocus?: MapFocusTarget;
  evidenceSequence?: number;
  evidenceRunId?: number;
  forecastingOpeningViewed?: number;
  // Keep the same soundtrack session while a completed game hands off to the next one.
  musicContinuation?: { runId: number; pending: boolean };
  manualHelpEntry?: string;
  // Revisiting an instruction never rewinds the live tutorial or the simulation.
  tutorialReview?: {
    step: number;
    returnCard: CardNameType;
    returnSpeed: SpeedType;
  };
  fastForwardBlackouts?: FastForwardBlackoutSummary;
  facilityCompletionPause?: {
    facilityIds: number[];
    minute: number;
    resumeSpeed: Exclude<SpeedType, "PAUSED">;
    /**
     * False lists several projects that finished together while play continues.
     * Omitted pauses at resumeSpeed, which is what a completion pause does.
     */
    holdsClock?: boolean;
  };
  dialog: DialogType;
  snackbar: PresentedSnackbar;
  snackbarQueue?: PresentedSnackbar[];
  snackbarSequence?: number;
  // True only while the player is physically reordering the fleet. Expensive sibling panes can
  // defer their next projection until the drop, when the temporarily suspended clock resumes.
  facilityDragActive: boolean;
  // The facility the player has clicked in the fleet list, or null for none. UI rather than game
  // state: it changes nothing about the simulation, and it is read by all three panes -- the
  // fleet row expands, Supply by Fuel dims everything it doesn't burn, and Insights reports what
  // it has earned. Cleared when the run ends, or when the facility is sold out from under it
  selectedFacilityId: number | null;
  arrivingFacilityId?: number;
  buildPayment?: { id: number; amount: number; at: number };
  // The score screen for a run that just ended, or null when none has. Its own slot rather than a
  // `dialog`, because the shared dialog only holds a title and a message and this one fills
  // itself in as async results arrive
  victory: VictoryType | null;
}

// A player's best run on one scenario, mirrored from users/{uid}.bests so that the victory dialog
// can compare against it without a read
export interface BestScoreType {
  appVersion?: string;
  scoreVersion?: number;
  score: number;
  difficulty: string;
  // Epoch ms rather than a Timestamp: this one is read back into a plain Redux slice
  date: number;
}

export interface UserType {
  profileRequestId?: string;
  nameRequestId?: string;
  logoutRequestId?: string;
  uid?: string;
  // The leaderboard name, once one has been claimed
  displayName?: string;
  // The name the identity provider knows them by. Kept only to seed the name dialog -- it is
  // never what the board shows, since it is neither unique nor within the board's charset
  googleDisplayName?: string;
  // Current and archived v<version>:<scenarioId> keys, plus older unversioned scenario ids.
  bests?: { [scenarioId: string]: BestScoreType };
  // Set once users/{uid} has been read or created, so the UI can tell "this player has no name"
  // apart from "we have not looked yet"
  profileLoaded?: boolean;
  // Whether to prompt for a display name. Set on first login, and by the Settings card's
  // "Change name"; cleared once the dialog is answered or dismissed
  needsDisplayName?: boolean;
}

export type TransitionClassType = "next" | "prev" | "instant" | "nav";

export interface AppStateType {
  // Optional for injected/headless state fixtures; the browser store always includes it.
  saves?: import("./SaveLibrary").SaveLibraryState;
  card: CardType;
  game: GameType;
  settings: SettingsType;
  ui: UIType;
  user: UserType;
}

/** Authored time-triggered choices; IDs are persisted in story occurrences. */
export interface ScenarioChoiceType {
  id: string;
  scenarioId: number;
  atMonth: number;
  title: string;
  message: string;
  options: {
    id: string;
    label: string;
    message: string;
    cost: (difficulty: DifficultyType) => number;
    description?: string;
    /** One-time company contribution, never plant electricity sales. */
    upfrontGrant?: (difficulty: DifficultyType) => number;
    loadAdditions?: ScenarioLoadAdditionType[];
    /** False for a response that preserves the baseline without changing the operating plan. */
    meaningful?: boolean;
  }[];
}

/** Canonical initial inputs, captured before the first simulation tick. */
export interface RunIdentity {
  scenarioId: number;
  seed: number;
  difficulty: DifficultyType;
  compatibilityId: string;
  origin: "authored" | "custom" | "tutorial";
  inputs: {
    scenario: string;
    location: LocationType;
    facilities: ScenarioFacilityType[];
    cash: number;
    customers: number;
    meaningfulDecisionGateWaived: boolean;
  };
}
export interface ChallengeInvitation {
  scenarioId: number;
  difficulty: DifficultyType;
  target: number;
}
