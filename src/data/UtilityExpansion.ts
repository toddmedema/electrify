import type {
  LocationType,
  ScenarioFacilityType,
  UtilityAreaType,
  UtilityCompetitorType,
  UtilityMarketType,
} from "../Types";
import type { CompiledRuleObjective } from "./ScenarioRules";

/**
 * Across the Valley's fictional 2005-dollar utilities. The historical reference years are not a
 * reconstruction. The engine reads this only through the scenario's `utilityMarket`.
 */
export const VALLEY_CONTRACT_RENEWAL_YEAR = 2020;
const VERMONT_REGIONAL_MARKET_ID = "vt-valley-pool";
const QUEBEC_MARKET_ID = "newengland-quebec-upgrade-market";

export const BURLINGTON: LocationType = {
  id: "BurlingtonVT",
  name: "Burlington, VT",
  admin: "VT",
  country: "United States",
  region: "North America",
  timeZone: "America/New_York",
  lat: 44.4759,
  long: -73.2121,
  offshore: false,
  // Existing fictional hydro claims are seeded separately; no new sites are authored.
  resources: { hydro: false, geothermal: false },
};

export const CHAMPLAIN_FACILITIES: ScenarioFacilityType[] = [
  {
    assetId: "scenario-116-champlain-hydro",
    fuel: "Hydro",
    peakW: 36e6,
    initialAgeYears: 12,
    hydroSiteId: "scenario-116-champlain-hydro-site",
    initialReservoirFraction: 0.5,
  },
  {
    assetId: "scenario-116-champlain-oil-a",
    fuel: "Oil",
    peakW: 40e6,
    initialAgeYears: 15,
  },
  {
    assetId: "scenario-116-champlain-oil-b",
    fuel: "Oil",
    peakW: 40e6,
    initialAgeYears: 10,
  },
  {
    assetId: "scenario-116-champlain-mcneil",
    label: "McNeil",
    name: "Biomass",
    fuel: "Biomass",
    peakW: 50e6,
    initialAgeYears: 21,
  },
  {
    assetId: "scenario-116-champlain-biomass",
    fuel: "Biomass",
    peakW: 6e6,
    initialAgeYears: 10,
  },
  {
    assetId: "scenario-116-champlain-wind",
    fuel: "Wind",
    peakW: 6e6,
    initialAgeYears: 3,
  },
];

/**
 * Opening assets an earlier version authored under another id. A save keeps the id it
 * started with, so the current asset accepts its predecessor when a save is validated.
 */
export const RETIRED_STARTING_ASSET_IDS: Readonly<Record<string, string>> = {
  "scenario-116-champlain-mcneil": "scenario-116-champlain-gas-cc",
};

export const CHAMPLAIN: UtilityAreaType = {
  id: "champlain",
  name: "Champlain Electric",
  customers: 90000,
  addressablePool: 180000,
  energyShares: { Residential: 0.35, Commercial: 0.45, Industrial: 0.2 },
  annualNetworkOM: 40e6,
  // Fitted against fixed-account, neutral-price 2005 weather; see calibration fixture.
  demandScale: 6.595735259684209,
  demandShapeExponent: 1.1099837624991467,
  sourceInterfaceW: 300e6,
  corridorId: "vt-champlain-regional",
  entitlements: [
    {
      id: "champlain-nuclear",
      reductionYear: VALLEY_CONTRACT_RENEWAL_YEAR,
      reducedNominalW: 0,
      name: "Regional nuclear",
      nominalW: 100e6,
      deliverability: 0.95,
      pricePerMWh: 40,
      emissionsKgPerMWh: 0,
    },
    {
      id: "champlain-quebec",
      name: "Québec hydro",
      nominalW: 120e6,
      deliverability: 0.95,
      pricePerMWh: 60,
      reductionYear: VALLEY_CONTRACT_RENEWAL_YEAR,
      reducedNominalW: 60e6,
      marketId: QUEBEC_MARKET_ID,
    },
  ],
};

const VALLEY_ELECTRIC: UtilityCompetitorType = {
  id: "valley-electric",
  name: "Valley Electric",
  town: "Rutland",
  lat: 43.6106,
  long: -72.9726,
  customers: 159000,
  addressablePool: 318000,
  energyShares: { Residential: 0.45, Commercial: 0.38, Industrial: 0.17 },
  annualNetworkOM: 45e6,
  demandScale: 4.1378209720279155,
  demandShapeExponent: 1.1856851657201783,
  sourceInterfaceW: 350e6,
  corridorId: "vt-valley-regional",
  tieCorridorId: "vt-champlain-valley",
  equityPrice: 410e6,
  assumedDebt: 200e6,
  fee: 5e6,
  facilities: [
    {
      assetId: "scenario-116-valley-hydro",
      fuel: "Hydro",
      peakW: 45e6,
      initialAgeYears: 15,
      hydroSiteId: "scenario-116-valley-hydro-site",
      initialReservoirFraction: 0.5,
    },
    {
      assetId: "scenario-116-valley-oil",
      fuel: "Oil",
      peakW: 27e6,
      initialAgeYears: 12,
    },
    {
      assetId: "scenario-116-valley-biomass",
      fuel: "Biomass",
      peakW: 11e6,
      initialAgeYears: 10,
    },
  ],
  entitlements: [
    {
      id: "valley-nuclear",
      name: "Regional nuclear",
      nominalW: 160e6,
      deliverability: 0.95,
      pricePerMWh: 40,
      emissionsKgPerMWh: 0,
      reductionYear: 2017,
      reducedNominalW: 80e6,
    },
    {
      id: "valley-quebec",
      name: "Québec hydro",
      nominalW: 120e6,
      deliverability: 0.95,
      pricePerMWh: 60,
      reductionYear: VALLEY_CONTRACT_RENEWAL_YEAR,
      reducedNominalW: 60e6,
      marketId: QUEBEC_MARKET_ID,
    },
  ],
};

const RIDGE_ELECTRIC: UtilityCompetitorType = {
  id: "ridge-electric",
  name: "Ridge Electric",
  town: "White River Junction",
  lat: 43.6489,
  long: -72.3193,
  customers: 50000,
  addressablePool: 100000,
  energyShares: { Residential: 0.15, Commercial: 0.3, Industrial: 0.55 },
  annualNetworkOM: 15e6,
  demandScale: 5.877229717601884,
  demandShapeExponent: 0.9882172536490237,
  sourceInterfaceW: 60e6,
  corridorId: "vt-ridge-regional",
  tieCorridorId: "vt-champlain-ridge",
  equityPrice: 260e6,
  assumedDebt: 100e6,
  fee: 3e6,
  facilities: [
    {
      assetId: "scenario-116-ridge-gas-cc",
      name: "Natural Gas CC",
      fuel: "Natural Gas",
      peakW: 100e6,
      initialAgeYears: 5,
    },
    {
      assetId: "scenario-116-ridge-wind",
      fuel: "Wind",
      peakW: 60e6,
      initialAgeYears: 3,
    },
    {
      assetId: "scenario-116-ridge-oil",
      fuel: "Oil",
      peakW: 20e6,
      initialAgeYears: 12,
    },
  ],
  entitlements: [
    {
      id: "ridge-firm",
      name: "Regional firm purchase",
      nominalW: 40e6,
      deliverability: 0.95,
      pricePerMWh: 55,
      reductionYear: VALLEY_CONTRACT_RENEWAL_YEAR,
      reducedNominalW: 20e6,
      marketId: VERMONT_REGIONAL_MARKET_ID,
    },
  ],
};

/**
 * Small town utilities with one plant each. Their listing is the town's connection and the plant
 * at its 2005 book value. They carry no debt, network charge or contracts.
 *
 * Listings keep the hand-made board's 2005 land prices: a residential town's connection was $32M
 * and an industrial town's $12M, plus $3M for the plant's parcel. The plant adds its book value
 * at 15 years old: $23.6M for a 55 MW gas peaker and $11.2M for a 30 MW oil plant.
 */
function municipal(
  id: string,
  name: string,
  town: string,
  lat: number,
  long: number,
  kind: "residential" | "industrial",
  plant: ScenarioFacilityType,
  equityPrice: number,
): UtilityCompetitorType {
  const customers = kind === "residential" ? 16000 : 400;
  return {
    id,
    name,
    town,
    lat,
    long,
    customers,
    addressablePool: customers * 2,
    energyShares: { Residential: 0.35, Commercial: 0.4, Industrial: 0.25 },
    energyMixVariation: 0.5,
    annualNetworkOM: 0,
    // Industrial towns keep fewer, larger service accounts.
    demandScale: CHAMPLAIN.demandScale * (kind === "industrial" ? 20 : 1),
    demandShapeExponent: CHAMPLAIN.demandShapeExponent,
    sourceInterfaceW: 0,
    corridorId: CHAMPLAIN.corridorId,
    entitlements: [],
    equityPrice,
    assumedDebt: 0,
    fee: 0,
    facilities: [{ ...plant, initialAgeYears: plant.initialAgeYears ?? 15 }],
  };
}

const VALLEY_COMPETITORS: UtilityCompetitorType[] = [
  VALLEY_ELECTRIC,
  RIDGE_ELECTRIC,
  municipal(
    "vergennes-electric",
    "Vergennes Electric",
    "Vergennes",
    44.167,
    -73.254,
    "residential",
    {
      assetId: "scenario-116-vergennes-peaker",
      name: "Natural Gas Peaker",
      fuel: "Natural Gas",
      peakW: 55e6,
    },
    58.6e6,
  ),
  municipal(
    "waterbury-light-power",
    "Waterbury Light & Power",
    "Waterbury",
    44.3378,
    -72.7562,
    "industrial",
    { assetId: "scenario-116-waterbury-oil", fuel: "Oil", peakW: 30e6 },
    26.2e6,
  ),
  municipal(
    "bristol-power",
    "Bristol Power",
    "Bristol",
    44.1334,
    -73.079,
    "residential",
    {
      assetId: "scenario-116-bristol-peaker",
      name: "Natural Gas Peaker",
      fuel: "Natural Gas",
      peakW: 55e6,
    },
    58.6e6,
  ),
  municipal(
    "middlebury-municipal-light",
    "Middlebury Municipal Light",
    "Middlebury",
    44.0153,
    -73.1673,
    "industrial",
    { assetId: "scenario-116-middlebury-oil", fuel: "Oil", peakW: 30e6 },
    26.2e6,
  ),
];

const VALLEY_OBJECTIVES: CompiledRuleObjective[] = [
  {
    id: "acquire-neighbor",
    label: "Acquire 3 competitors",
    metric: "utilityOwnership",
    targets: VALLEY_COMPETITORS.map(({ id }) => id),
    minUtilities: 3,
    deadlineMonth: 119,
    required: true,
  },
];

export const ACROSS_THE_VALLEY_MARKET: UtilityMarketType = {
  priceYear: 2005,
  contractEndYear: 2025,
  marketId: VERMONT_REGIONAL_MARKET_ID,
  home: CHAMPLAIN,
  competitors: VALLEY_COMPETITORS,
  coldPackageCosts: {
    // Existing Ridge package, quoted by winterizationPrice for 100 MW in January 2005 dollars.
    // Frozen so import validation does not depend on economy loading.
    "scenario-116-ridge-gas-cc": 147475,
  },
  objectives: VALLEY_OBJECTIVES,
  // Only published saves use these offers. Prices are in 2005 dollars.
  agreementBlocks: [
    {
      id: "valley-purchase",
      utilityId: "champlain",
      sellerUtilityId: "valley-electric",
      name: "Valley Electric supply",
      lossYear: 2005,
      nominalW: 40e6,
      years: 3,
      pricePerMWh: 70,
    },
    {
      id: "ridge-purchase",
      utilityId: "champlain",
      sellerUtilityId: "ridge-electric",
      name: "Ridge Electric supply",
      lossYear: 2005,
      nominalW: 30e6,
      years: 3,
      pricePerMWh: 70,
    },
    {
      id: "champlain-nuclear",
      utilityId: "champlain",
      name: "Regional firm",
      lossYear: 2020,
      nominalW: 100e6,
      years: 5,
      pricePerMWh: 70,
    },
    {
      id: "champlain-quebec",
      utilityId: "champlain",
      name: "Québec hydro",
      lossYear: 2020,
      nominalW: 60e6,
      years: 10,
      pricePerMWh: 65,
      marketId: QUEBEC_MARKET_ID,
    },
    {
      id: "valley-nuclear",
      utilityId: "valley-electric",
      name: "Regional firm",
      lossYear: 2017,
      nominalW: 80e6,
      years: 5,
      pricePerMWh: 70,
    },
    {
      id: "valley-quebec",
      utilityId: "valley-electric",
      name: "Québec hydro",
      lossYear: 2020,
      nominalW: 60e6,
      years: 10,
      pricePerMWh: 65,
      marketId: QUEBEC_MARKET_ID,
    },
    {
      id: "ridge-firm",
      utilityId: "ridge-electric",
      name: "Regional firm",
      lossYear: 2020,
      nominalW: 20e6,
      years: 5,
      pricePerMWh: 70,
    },
    {
      id: "champlain-sale",
      utilityId: "champlain",
      direction: "sell",
      name: "Regional surplus",
      lossYear: 2005,
      nominalW: 40e6,
      years: 3,
    },
  ],
  notices: [
    {
      year: 2013,
      ownedUtilityId: "valley-electric",
      title: "Valley supply reduction ahead",
      text: "Valley's nuclear purchase will drop from 160 to 80 MW in January 2017, a loss of 76 MW of deliverable supply.",
      importance: "NOTABLE",
      reportedKey: "scenario-116-valley-supply-reminder-2013",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    },
    {
      year: 2017,
      ownedUtilityId: "valley-electric",
      title: "Valley nuclear purchase reduced",
      text: "Valley's nuclear purchase is down to 80 MW, or 76 MW deliverable.",
      importance: "CRITICAL",
      reportedKey: "scenario-116-valley-supply-reduction-2017",
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    },
    {
      year: 2016,
      title: "Legacy power contracts change in 2020",
      text: "On 1 Jan 2020, 100 MW of nuclear supply will end. Québec and Ridge coverage will also fall.",
      importance: "NOTABLE",
      reportedKey: "scenario-116-contract-reminder-2016",
      actionTarget: { card: "INSIGHTS", layer: "SUPPLY_DEMAND" },
    },
    {
      year: 2020,
      title: "Legacy power purchases reduced",
      text: "Champlain’s 100 MW nuclear agreement has ended. Inherited Québec coverage is now 60 MW; Ridge’s inherited firm coverage is 20 MW if acquired.",
      importance: "CRITICAL",
      reportedKey: "scenario-116-contract-change-2020",
      actionTarget: { card: "INSIGHTS", layer: "SUPPLY_DEMAND" },
    },
    {
      year: 2025,
      title: "Inherited power purchases ended",
      text: "Champlain no longer receives Québec hydro under its original contract.",
      importance: "CRITICAL",
      reportedKey: "scenario-116-contract-expiry",
      actionTarget: { card: "INSIGHTS", layer: "SUPPLY_DEMAND" },
    },
  ],
};

/** The Agreements lesson buys from the same neighbors, with no ownership goal. */
export const TRADE_TUTORIAL_MARKET: UtilityMarketType = {
  ...ACROSS_THE_VALLEY_MARKET,
  objectives: undefined,
};
