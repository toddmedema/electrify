import { facilityOutputFactor } from "./Financials";
import { reservoirCapacityAt } from "./Hydro";
import { nextFacilityId } from "./FacilityIds";
import {
  hasCompanyAgreements,
  agreementUtilities,
  agreementBasePrice,
  agreementTermsAt,
  agreementDispatchComparator,
  compareAgreementDispatchPriority,
  agreementProductRate,
  agreementPrice,
  utilityOwnedAt,
  inheritedConnection,
  agreementCorridorId,
} from "./PowerAgreements";
import {
  allocateIntertieFlows,
  firmIntertieOfferLimits,
  intertieOfferLimits,
  importAvailabilityFraction,
  transmissionRatingW,
  type IntertieReservation,
} from "./Transmission";
import {
  isStorage,
  type AcquireUtilityAction,
  type AcquisitionLoan,
  type FacilityOperatingType,
  type GameType,
  type FacilityShoppingType,
  type TerritoryTileId,
  type UtilityCompetitorType,
  type UtilityId,
  type UtilityMarketType,
  type UtilityNetworkAsset,
} from "../Types";
import {
  entitlementsAt,
  marketCompetitor,
  marketUtility,
  networkAnnualOM,
  legacyAgreementMarketFor,
  acquisitionMarketFor,
} from "./UtilityMarket";
import {
  agreementMarketFor,
  regionalContractLine,
  REGIONAL_CONTRACT_PRODUCTS,
} from "./RegionalPowerContracts";
import { neighborCities } from "./NeighborCities";
import {
  bordersCompetitor,
  regionalCompetitorSites,
  regionalMapViews,
} from "./RegionalMap";
import { intertieContextForGame } from "./Transmission";
import {
  DAYS_PER_YEAR,
  DIFFICULTIES,
  LOAN_MONTHS,
  WEATHER_DEPENDENT_FUELS,
} from "../Constants";
import { getInflationIndex, hasEconomy } from "../data/Economy";
import {
  facilityAgeYears,
  facilityCashBack,
  getMonthlyPayment,
  purchaseTerms,
} from "./Financials";
import {
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
} from "./DateTime";
import { customerMarketSizeAt } from "./Customers";
import { getRandomRangeAt, RANDOM_STREAM } from "./Math";
import { startingFacilityQuote } from "./StartingFacilities";
import {
  openingOutput,
  startingFacilityStarts,
} from "./StartingFacilityStarts";
import { windAnnualOutputDegradation } from "../data/FacilityAging";
import {
  buildoutComplete,
  isOperatingPolicy,
  programCustomers,
} from "./Policies";

/** Inflation from the market's price year to the game's date. */
export function marketPriceIndex(
  game: Pick<GameType, "date" | "seed">,
  market: Pick<UtilityMarketType, "priceYear">,
) {
  return hasEconomy()
    ? getInflationIndex(game.date, market.priceYear, game.seed)
    : 1;
}

export function acquisitionTargetForCorridor(
  game: Pick<GameType, "scenarioId" | "customScenario" | "regionalContracts">,
  corridorId: string,
) {
  return legacyAgreementMarketFor(game)?.competitors.find(
    (target) => target.tieCorridorId === corridorId,
  );
}
export function ownedUtility(
  game: Pick<GameType, "utilityExpansion" | "scenarioId" | "customScenario">,
  targetId: string,
): boolean {
  return (
    !!game.utilityExpansion &&
    (targetId === acquisitionMarketFor(game)?.home.id ||
      game.utilityExpansion.acquisitions.some(
        (receipt) => receipt.targetId === targetId,
      ))
  );
}
/** Immutable transfer receipts extend the one company's retention benchmark. */
export function expansionRetentionBaseline(
  game: Pick<GameType, "utilityExpansion" | "scenarioId" | "customScenario"> &
    Partial<Pick<GameType, "date">>,
  beforeMinute = Infinity,
): number {
  if (game.date) beforeMinute = Math.min(beforeMinute, game.date.minute + 1);
  return (
    (acquisitionMarketFor(game)?.home.customers ?? 0) +
    (game.utilityExpansion?.acquisitions.reduce(
      (sum, receipt) =>
        sum +
        (receipt.minute < beforeMinute ? receipt.transferredCustomers : 0),
      0,
    ) ?? 0)
  );
}
/** Sellers grow neutrally until the dated transfer; they are never separately simulated. */
export function sellerCustomers(
  competitor: Pick<UtilityCompetitorType, "customers">,
  minute: number,
) {
  return customerMarketSizeAt(competitor.customers, minute);
}
export function networkCarryingValue(
  asset: UtilityNetworkAsset,
  minute: number,
): number {
  if (minute < asset.activatedMinute) return 0;
  const months = (minute - asset.activatedMinute) / MINUTES_PER_MONTH;
  return (
    asset.initialValue *
    Math.max(0, 1 - months / 480) *
    asset.retentionLowWatermark
  );
}
export function expansionNetWorth(
  game: Pick<GameType, "utilityExpansion">,
  minute: number,
): number {
  return (
    (game.utilityExpansion?.networkAssets.reduce(
      (sum, asset) => sum + networkCarryingValue(asset, minute),
      0,
    ) ?? 0) -
    (game.utilityExpansion?.loans.reduce(
      (sum, loan) => sum + loan.loanAmountLeft,
      0,
    ) ?? 0)
  );
}
/** The seller's fleet is quoted as it stood in the market's opening year, at the same place. */
function sellerOpening(game: GameType, market: UtilityMarketType): GameType {
  return {
    ...game,
    customScenario: undefined,
    // Existing seller equipment keeps its authored protection even in an unscored sandbox.
    storyEffectsDisabled: false,
    weatherHazardsDisabled: false,
    utilityExpansion: undefined,
    commissionedHydroSiteIds: [],
    date: getDateFromMinute(0, market.priceYear),
    facilities: [],
    timeline: [],
  };
}

/** Use immutable asset identities so inspecting, buying or restoring a fleet cannot reroll it. */
function sellerGeneratorAge(seed: number, assetId: string): number {
  let address = 2166136261;
  for (const character of assetId)
    address = Math.imul(address ^ character.charCodeAt(0), 16777619);
  return Math.floor(
    getRandomRangeAt(seed, RANDOM_STREAM.sellerGeneratorAge, address, 4, 31),
  );
}

function inheritedFacility(
  game: GameType,
  market: UtilityMarketType,
  quote: FacilityShoppingType,
  id: number,
  tileId: TerritoryTileId | undefined,
  age: number,
  startingAssetId?: string,
  hydroSiteId = quote.hydroSiteId,
): FacilityOperatingType {
  const { viableLocationsRemaining: _remaining, ...technology } = quote;
  const packageCost = market.coldPackageCosts?.[startingAssetId ?? ""];
  if (packageCost !== undefined && !isStorage(technology)) {
    technology.buildCost +=
      packageCost - (technology.resilienceExtraBuildCost ?? 0);
    technology.resilienceExtraBuildCost = packageCost;
  }
  const minuteOperational = age === 0 ? 0 : -age * DAYS_PER_YEAR * 24 * 60;
  return {
    ...technology,
    tileId,
    startingAssetId,
    hydroSiteId,
    ...(quote.fuel === "Wind"
      ? {
          annualOutputDegradation: windAnnualOutputDegradation(
            market.priceYear - age,
          ),
        }
      : {}),
    id,
    currentW: 0,
    currentWh: quote.peakWh === undefined ? undefined : 0,
    yearsToBuildLeft: 0,
    minuteCreated: game.date.minute,
    minuteOperational,
    loanAmountTotal: 0,
    loanAmountLeft: 0,
    loanMonthlyPayment: 0,
    interestRate: 0,
    lifetimeWh: 0,
    lifetimePotentialWh: 0,
    lifetimeRevenue: 0,
    lifetimeExpenses: 0,
    lifetimeStarts: startingFacilityStarts(
      quote,
      age + game.date.monthsElapsed / 12,
    ),
    constructionKgco2eTotal: 0,
    ...(quote.reservoirCapacityWh
      ? {
          reservoirWh:
            reservoirCapacityAt(
              { ...quote, minuteOperational },
              game.date.minute,
            ) * 0.5,
        }
      : {}),
  } as FacilityOperatingType;
}

/**
 * Inherited assets use their opening technology and age, not a newly built plant. An asset whose
 * technology is no longer offered by the time of the sale stays with the seller.
 */
export function acquisitionAssets(
  game: GameType,
  targetId: string,
  openingBookValue = false,
): FacilityOperatingType[] | undefined {
  const market = acquisitionMarketFor(game);
  const competitor = marketCompetitor(market, targetId);
  if (!market || !competitor) return undefined;
  if (!competitor.facilities.length) return [];
  const opening = sellerOpening(game, market);
  const sites = openingBookValue ? undefined : regionalCompetitorSites(game);
  const siteOf = (assetId: string | undefined) =>
    assetId === undefined
      ? undefined
      : [...(sites ?? [])].find(
          ([, site]) =>
            site.competitorId === targetId && site.assetId === assetId,
        )?.[0];
  const targetIsGenerated = competitor.equityPriceExcludesFleet === true;
  let nextId = nextFacilityId(game);
  const result: FacilityOperatingType[] = [];
  for (const search of competitor.facilities) {
    const tile = siteOf(search.assetId);
    // A compact regional fleet may have fewer plants than its modeled mix when
    // no nearby land remains. Only mapped plants belong to the acquired company.
    if (targetIsGenerated && !openingBookValue && !tile) continue;
    const quote = startingFacilityQuote(opening, search);
    if (!quote) {
      if (openingBookValue || targetIsGenerated) return undefined;
      continue;
    }
    result.push(
      inheritedFacility(
        game,
        market,
        quote,
        nextId++,
        tile,
        !openingBookValue && search.assetId && !isStorage(quote)
          ? Math.min(
              sellerGeneratorAge(game.seed, search.assetId),
              targetIsGenerated ? (search.initialAgeYears ?? 0) : Infinity,
            )
          : (search.initialAgeYears ?? 0),
        search.assetId,
        search.hydroSiteId,
      ),
    );
  }
  return result;
}

/** Keep the seller's network value separate from the depreciating fleet. */
export function regionalAcquisitionValuation(
  game: GameType,
  target: UtilityCompetitorType,
  index: number,
) {
  const market = acquisitionMarketFor(game);
  const assets = acquisitionAssets(game, target.id);
  if (!assets || !market) return undefined;
  const generatorValue = assets.reduce(
    (sum, asset) => sum + facilityCashBack(asset, game.date.minute),
    0,
  );
  let equityPrice = target.equityPrice * index;
  const assumedDebt = target.assumedDebt * index;
  if (target.equityPriceExcludesFleet) {
    // Generated network valuations are exclusive of the fleet's depreciated book value.
    equityPrice += generatorValue;
  } else if (target.facilities.length) {
    // The listing's base price included its original opening fleet at book value.
    // Replace that component with today's value of the actual seller fleet.
    const opening = {
      ...game,
      date: getDateFromMinute(0, market.priceYear),
    };
    const referenceAssets = acquisitionAssets(opening, target.id, true);
    if (!referenceAssets) return undefined;
    const referenceValue = referenceAssets.reduce(
      (sum, asset) => sum + facilityCashBack(asset, 0),
      0,
    );
    equityPrice += generatorValue - referenceValue * index;
  }
  const networkInitialValue = equityPrice + assumedDebt - generatorValue;
  if (networkInitialValue < 0 || equityPrice <= 0) return undefined;
  return { assets, equityPrice, assumedDebt, networkInitialValue };
}

export interface UtilityOffer {
  targetId: string;
  name: string;
  town: string;
  customers: number;
  addressablePool: number;
  equityPrice: number;
  fee: number;
  assumedDebt: number;
  cashDue: number;
  financedCashDue: number;
  newLoan: number;
  monthlyDebtService: number;
  cashMonthlyDebtService: number;
  networkOMPerMonth: number;
  networkInitialValue: number;
  facilities: {
    name: FacilityOperatingType["name"];
    startingAssetId?: string;
    peakW: number;
    ageYears: number;
  }[];
  contracts: {
    id: string;
    balancing?: boolean;
    name: string;
    nominalW: number;
    deliverableW: number;
    pricePerMWh: number;
    reductionYear?: number;
    reducedNominalW?: number;
  }[];
}
/** Read-only dated terms are visible before the player connects to the seller. */
export function utilityOffer(
  game: GameType,
  targetId: string,
): UtilityOffer | undefined {
  const market = acquisitionMarketFor(game);
  const target = marketCompetitor(market, targetId);
  const expansion = game.utilityExpansion;
  if (
    !market ||
    !target ||
    (!expansion && !game.municipalUtilities) ||
    ownedUtility(game, targetId)
  )
    return undefined;
  const index = marketPriceIndex(game, market);
  const valuation = regionalAcquisitionValuation(game, target, index);
  if (!valuation) return undefined;
  const { assets, equityPrice, assumedDebt, networkInitialValue } = valuation;
  const fee = target.fee * index;
  const financed = purchaseTerms(
    equityPrice,
    true,
    game.interestRate,
    LOAN_MONTHS,
  );
  const assumedPayment =
    assumedDebt > 0 ? getMonthlyPayment(assumedDebt, 0.05, 240) : 0;
  const currentCustomers = getTimeFromTimeline(
    game.date.minute,
    game.timeline,
  )?.customers;
  if (currentCustomers === undefined) return undefined;
  const acquiredCustomers = sellerCustomers(target, game.date.minute);
  const owned: UtilityId[] = [
    market.home.id,
    ...(expansion?.acquisitions ?? [])
      .filter((receipt) => receipt.minute <= game.date.minute)
      .map((receipt) => receipt.targetId),
  ];
  const addedNetworkOM =
    networkAnnualOM(
      market,
      [...owned, target.id],
      currentCustomers + acquiredCustomers,
    ) - networkAnnualOM(market, owned, currentCustomers);
  return {
    targetId: target.id,
    name: target.name,
    town: target.town,
    customers: acquiredCustomers,
    addressablePool: customerMarketSizeAt(
      target.addressablePool,
      game.date.minute,
    ),
    equityPrice,
    fee,
    assumedDebt,
    cashDue: equityPrice + fee,
    financedCashDue: financed.amountDue + fee,
    newLoan: financed.loanAmount,
    monthlyDebtService: financed.monthlyPayment + assumedPayment,
    cashMonthlyDebtService: assumedPayment,
    networkOMPerMonth:
      (addedNetworkOM * index * DIFFICULTIES[game.difficulty].expensesOM) / 12,
    networkInitialValue,
    facilities: assets.map((asset) => ({
      name: asset.name,
      startingAssetId: asset.startingAssetId,
      peakW: asset.peakW,
      ageYears: facilityAgeYears(asset, game.date.minute),
    })),
    contracts: entitlementsAt(market, target.id, game.date.year).map(
      (source) => {
        const authored = target.entitlements.find(({ id }) => id === source.id);
        return {
          id: source.id,
          name: source.name,
          ...(source.balancing ? { balancing: true } : {}),
          nominalW: source.nominalW,
          deliverableW: source.nominalW * source.deliverability,
          pricePerMWh: source.pricePerMWh * index,
          ...(authored?.reductionYear !== undefined &&
          authored.reductionYear > game.date.year
            ? {
                reductionYear: authored.reductionYear,
                reducedNominalW: authored.reducedNominalW ?? authored.nominalW,
              }
            : {}),
        };
      },
    ),
  };
}
/** Buying needs connected company land bordering one of the seller's tiles. */
export function bordersUtility(game: GameType, targetId: string): boolean {
  return bordersCompetitor(game, targetId);
}

/** A network across open water includes its link in the purchase. */
export function includesWaterLink(game: GameType, targetId: string) {
  return (
    !!game.municipalUtilities &&
    neighborCities(game.location).some(
      (city) => city.id === targetId && city.acrossWater,
    )
  );
}

export function acquisitionQuote(game: GameType, targetId: string) {
  const offer = utilityOffer(game, targetId);
  if (!offer) return undefined;
  const reachable = includesWaterLink(game, targetId)
    ? regionalMapViews(game).some((view) => view.acquisitionId === targetId)
    : bordersUtility(game, targetId);
  if (!reachable) return undefined;
  return {
    ...offer,
    quoteKey: JSON.stringify([
      offer.targetId,
      game.date.minute,
      game.interestRate,
      offer.equityPrice,
      offer.fee,
      offer.assumedDebt,
    ]),
  };
}
export type AcquisitionQuote = NonNullable<ReturnType<typeof acquisitionQuote>>;

export function acquisitionPaymentDue(
  quote: AcquisitionQuote,
  financed: boolean,
): number {
  return financed ? quote.financedCashDue : quote.cashDue;
}

export function validAcquisitionAction(
  game: Pick<GameType, "scenarioId" | "customScenario">,
  value: unknown,
): value is AcquireUtilityAction {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const action = value as Partial<AcquireUtilityAction>;
  return (
    Object.keys(value).length === 3 &&
    !!marketCompetitor(acquisitionMarketFor(game), action.targetId) &&
    typeof action.financed === "boolean" &&
    typeof action.quoteKey === "string"
  );
}

/** Dated receipts for all competitors the company has bought. */
export function utilityAcquisitions(
  game: Pick<GameType, "utilityExpansion"> & Partial<Pick<GameType, "date">>,
) {
  return [...(game.utilityExpansion?.acquisitions ?? [])].sort(
    (a, b) => a.minute - b.minute,
  );
}

/** The company's customer market: its own pool plus every acquired seller's. */
export function acquiredCustomerMarket(
  market: UtilityMarketType,
  acquisitions: readonly { targetId: string }[],
) {
  return (
    market.home.addressablePool +
    acquisitions.reduce(
      (sum, receipt) =>
        sum + (marketUtility(market, receipt.targetId)?.addressablePool ?? 0),
      0,
    )
  );
}

/** Every guard passes before ownership, money, equipment or the shared customer pool changes. */
export function transferUtility(game: GameType, value: unknown): boolean {
  if (!validAcquisitionAction(game, value)) return false;
  const market = acquisitionMarketFor(game);
  const quote = acquisitionQuote(game, value.targetId);
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  if (!market || !quote || quote.quoteKey !== value.quoteKey || !now)
    return false;
  const due = acquisitionPaymentDue(quote, value.financed);
  if (now.cash < due) return false;
  const loan = (
    kind: AcquisitionLoan["kind"],
    principal: number,
    rate: number,
    months: number,
  ): AcquisitionLoan => ({
    id: `acquisition-${quote.targetId}-${kind}`,
    targetId: quote.targetId,
    kind,
    principal,
    loanAmountLeft: principal,
    loanMonthlyPayment: getMonthlyPayment(principal, rate, months),
    interestRate: rate,
    months,
    minuteCreated: game.date.minute,
  });
  const assets = acquisitionAssets(game, quote.targetId);
  if (!assets) return false;
  const oldProgramCustomers = programCustomers(game);
  now.cash -= due;
  now.customers += quote.customers;
  game.utilityExpansion ??= { acquisitions: [], loans: [], networkAssets: [] };
  game.utilityExpansion.acquisitions.push({
    targetId: quote.targetId,
    minute: game.date.minute,
    financed: value.financed,
    transferredCustomers: quote.customers,
  });
  game.customerMarketSize = acquiredCustomerMarket(
    market,
    game.utilityExpansion.acquisitions,
  );
  const network: UtilityNetworkAsset = {
    targetId: quote.targetId,
    activatedMinute: game.date.minute,
    initialValue: quote.networkInitialValue,
    retentionLowWatermark: Math.min(
      1,
      now.customers / expansionRetentionBaseline(game),
    ),
  };
  game.utilityExpansion.networkAssets.push(network);
  if (quote.assumedDebt > 0)
    game.utilityExpansion.loans.push(
      loan("assumed", quote.assumedDebt, 0.05, 240),
    );
  if (value.financed && quote.newLoan > 0)
    game.utilityExpansion.loans.push(
      loan("purchase", quote.newLoan, game.interestRate, LOAN_MONTHS),
    );
  // A town's plants were serving it, so they arrive running like an opening fleet instead of
  // restarting from zero. Authored sellers keep their published restart behavior.
  if (game.municipalUtilities)
    for (const asset of assets)
      if (!isStorage(asset) && !WEATHER_DEPENDENT_FUELS.includes(asset.fuel)) {
        Object.assign(asset, openingOutput(asset, true));
        asset.currentW *= facilityOutputFactor(asset, game.date.minute);
      }
  game.facilities.push(...assets);
  for (const asset of assets)
    if (
      asset.hydroSiteId &&
      !game.commissionedHydroSiteIds.includes(asset.hydroSiteId)
    )
      game.commissionedHydroSiteIds.push(asset.hydroSiteId);
  const ratio = oldProgramCustomers / programCustomers(game);
  for (const [id, program] of Object.entries(game.policies?.programs ?? {})) {
    if (isOperatingPolicy(id as import("../Types").PolicyId)) continue;
    program.adoption *= ratio;
    if (program.installs)
      program.installs = program.installs.map(([month, share]) => [
        month,
        share * ratio,
      ]);
    if (!buildoutComplete(program.adoption)) delete program.completedMonth;
  }
  now.netWorth +=
    networkCarryingValue(network, game.date.minute) -
    network.initialValue -
    quote.fee;
  return true;
}

/** Finite supplier commitments feed the company pool; no connection is purchased or required. */
export function agreementSupplyOffers(
  game: GameType,
  now: import("../Types").TickPresentFutureType,
  excludedAgreementId?: string,
  agreementMinute = now.minute,
) {
  if (!hasCompanyAgreements(game)) return [];
  const market = agreementMarketFor(game);
  if (!market) return [];
  let context: ReturnType<typeof intertieContextForGame> | undefined;
  return agreementUtilities(market)
    .flatMap((utilityId, index) => {
      if (!utilityOwnedAt(game, utilityId, agreementMinute)) return [];
      const line = inheritedConnection(market, utilityId, index + 100000);
      return agreementTermsAt(game, utilityId, agreementMinute)
        .filter(
          (source) =>
            source.direction === "buy" &&
            source.id !== excludedAgreementId &&
            agreementMinute >= source.startMinute &&
            agreementMinute < source.endMinute &&
            source.nominalW > 0,
        )
        .map((source) => {
          const corridorId = agreementCorridorId(market, source.id, utilityId);
          const physicalLine = game.regionalContracts
            ? regionalContractLine(game, corridorId)
            : undefined;
          const availableLine =
            physicalLine ??
            (source.product
              ? {
                  ...line,
                  corridorId,
                  capacityW: 0,
                  paused: true,
                }
              : {
                  ...line,
                  corridorId,
                  capacityW:
                    marketUtility(market, utilityId)?.sourceInterfaceW ?? 0,
                });
          const firm =
            !source.product || REGIONAL_CONTRACT_PRODUCTS[source.product].firm;
          const intertieContext = (context ??= intertieContextForGame(game));
          const limits = (firm ? firmIntertieOfferLimits : intertieOfferLimits)(
            availableLine,
            intertieContext,
            now.minute,
            now,
          );
          const contractCapacityW = source.nominalW * source.deliverability;
          const capacityW =
            source.product === "seasonal"
              ? contractCapacityW *
                importAvailabilityFraction(
                  corridorId,
                  intertieContext,
                  now.minute,
                  now,
                )
              : contractCapacityW;
          const pricePerMWh = source.indexedPrice
            ? agreementPrice(game, source.pricePerMWh, agreementMinute)
            : agreementProductRate(
                game,
                agreementBasePrice(game, source),
                source.durationYears,
                availableLine.corridorId,
                source.product,
                agreementMinute,
                now,
                now.minute,
              );
          return {
            id: source.id,
            termsVersion: source.termsVersion,
            startMinute: source.startMinute,
            endMinute: source.endMinute,
            paused: false,
            product: source.product,
            firm,
            utilityId,
            lineId: availableLine.id,
            capacityW,
            pricePerMWh,
            emissionsKgPerMWh: source.emissionsKgPerMWh,
            offer: {
              ...limits,
              lineId: `${game.multiplayer?.seat ?? "local"}:${physicalLine ? availableLine.id : `supplier:${availableLine.corridorId}`}`,
              lineImportLimitW: transmissionRatingW(availableLine, now),
              importLimitW: Math.min(limits.importLimitW, capacityW),
              pricePerMWh,
            },
          };
        });
    })
    .sort(compareAgreementDispatchPriority);
}

export function allocateAgreementSources(
  sources: ReturnType<typeof agreementSupplyOffers>,
  reserved: readonly IntertieReservation[] = [],
) {
  if (!sources.length) return [];
  const allocated = allocateIntertieFlows(
    sources.map(({ offer, capacityW }) =>
      capacityW < offer.importLimitW
        ? { ...offer, importLimitW: capacityW }
        : offer,
    ),
    Infinity,
    0,
    reserved,
  ).importedW;
  return sources.map((source, index) => ({
    ...source,
    capacityW: allocated[index],
  }));
}

/** Fleet ranks useful deliveries after each supplier's payable capacity has cleared. */
export function dispatchAgreementSources(
  game: Pick<GameType, "transmission">,
  readiness: ReturnType<typeof allocateAgreementSources>,
) {
  return game.transmission?.agreementDispatchOrder?.length
    ? [...readiness].sort(agreementDispatchComparator(game))
    : readiness;
}

export function entitlementSources(
  game: GameType,
  now: import("../Types").TickPresentFutureType,
) {
  return dispatchAgreementSources(
    game,
    allocateAgreementSources(agreementSupplyOffers(game, now)),
  );
}
