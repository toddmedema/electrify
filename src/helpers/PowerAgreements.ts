import { getScenario } from "../data/Scenarios";
import { isDraft } from "@reduxjs/toolkit";
import { GAME_TO_REAL_YEARS, TICK_MINUTES } from "../Constants";
import type {
  AcceptPowerAgreementAction,
  GameType,
  PowerAgreementReceipt,
  PowerAgreementMonth,
  PowerAgreementSettlement,
  ReprioritizePowerAgreementAction,
  TransmissionLineOperatingType,
  UtilityAgreementBlockType,
  UtilityId,
  UtilityMarketType,
} from "../Types";
import {
  entitlementCapacityAt,
  entitlementEndYear,
  entitlementsAt,
  inheritedUtilityForCorridor as marketUtilityForCorridor,
  marketCompetitor,
  marketUtilities,
  marketUtility,
  utilityMarketFor,
} from "./UtilityMarket";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { getInflationIndex, hasEconomy } from "../data/Economy";
import { importEmissionsKgco2ePerMWh } from "../data/ImportEmissions";
import {
  adjacentMarketPricePerMWh,
  intertieOfferLimits,
  intertieContextForGame,
} from "./Transmission";
import { getTimeFromTimeline } from "./DateTime";
import {
  agreementMarketFor,
  canUseRegionalContracts,
  REGIONAL_CONTRACT_PRODUCTS,
  regionalContractAvailable,
  regionalContractLine,
  regionalContractEndMinute,
  hasMinimumPurchaseCommitment,
  type RegionalContractProduct,
} from "./RegionalPowerContracts";

/** Every utility in the market can hold inherited or signed contracts. */
export const agreementUtilities = (market: UtilityMarketType): UtilityId[] =>
  marketUtilities(market).map(({ id }) => id);
export const inheritedUtilityForCorridor = (
  game: Pick<GameType, "scenarioId" | "customScenario">,
  id: string,
) => marketUtilityForCorridor(utilityMarketFor(game), id);
export function hasCompanyAgreements(game: GameType) {
  return !!(
    (game.utilityExpansion && !game.municipalUtilities) ||
    (game.regionalContracts &&
      (game.transmission?.acceptedAgreements?.length ||
        getScenario(game.scenarioId, game.customScenario)?.startingAgreements))
  );
}
export function utilityOwnedAt(
  game: GameType,
  id: UtilityId,
  minute: number,
): boolean {
  const market = agreementMarketFor(game);
  return (
    !!market &&
    (id === market.home.id ||
      !!game.utilityExpansion?.acquisitions.some(
        (receipt) => receipt.targetId === id && receipt.minute <= minute,
      ))
  );
}
export function inheritedConnection(
  market: UtilityMarketType,
  id: UtilityId,
  lineId: number,
  minute = 0,
): TransmissionLineOperatingType {
  const utility = marketUtility(market, id);
  return {
    id: lineId,
    corridorId: utility?.corridorId ?? market.home.corridorId,
    name: `${utility?.name ?? id} ↔ Regional grid`,
    capacityW: utility?.sourceInterfaceW ?? 0,
    buildCost: 0,
    annualOperatingCost: 0,
    yearsToBuildLeft: 0,
    minuteCreated: minute,
    financed: false,
    loanAmountLeft: 0,
    loanMonthlyPayment: 0,
    interestRate: 0,
    currentFlowW: 0,
  };
}

/** The game clock compresses one calendar month to one simulated day. */
export function agreementDate(
  minute: number,
  lastDay = false,
  startingYear = 2005,
): string {
  const date = getDateFromMinute(lastDay ? minute - 1 : minute, startingYear);
  const day = lastDay
    ? new Date(Date.UTC(date.year, date.monthNumber, 0)).getUTCDate()
    : 1;
  return `${day} ${date.month} ${date.year}`;
}
/** Agreement minutes count from January of the market's price year, its opening year. */
export const agreementYearMinute = (
  market: Pick<UtilityMarketType, "priceYear">,
  year: number,
) => (year - market.priceYear) * 12 * MINUTES_PER_MONTH;
export const agreementSigningEndMinute = (market: UtilityMarketType) =>
  agreementYearMinute(market, market.contractEndYear);
export const AGREEMENT_MINIMUM_FRACTION = 0.7;

type AgreementDirection = "buy" | "sell";

function blockDirection(block: UtilityAgreementBlockType): AgreementDirection {
  return block.direction ?? "buy";
}

type AgreementDispatchSource = {
  id: string;
  pricePerMWh: number;
  product?: RegionalContractProduct;
};
/** Regional seasonal/firm trades cover residual shortage; long-term supply runs first. */
export function backupAgreement(
  source: Pick<AgreementDispatchSource, "product">,
): boolean {
  return source.product === "seasonal" || source.product === "firm";
}
/** Supply clears by price, then by identity for an exact tie. */
export function compareAgreementDispatchPriority(
  a: AgreementDispatchSource,
  b: AgreementDispatchSource,
): number {
  return (
    Number(backupAgreement(a)) - Number(backupAgreement(b)) ||
    a.pricePerMWh - b.pricePerMWh ||
    a.id.localeCompare(b.id)
  );
}

export function agreementDispatchComparator(
  game: Pick<GameType, "transmission">,
): (a: AgreementDispatchSource, b: AgreementDispatchSource) => number {
  const order = game.transmission?.agreementDispatchOrder;
  if (!order?.length) return compareAgreementDispatchPriority;
  const positions = new Map(order.map((id, index) => [id, index]));
  return (a, b) =>
    Number(backupAgreement(a)) - Number(backupAgreement(b)) ||
    (positions.get(a.id) ?? order.length) -
      (positions.get(b.id) ?? order.length) ||
    compareAgreementDispatchPriority(a, b);
}

/** Calibrated game rule: one-year reward 1%, ten-year reward 20%. */
export function agreementDurationDiscount(years: number): number {
  return 0.01 + ((Math.min(10, Math.max(1, years)) - 1) * 0.19) / 9;
}
export function agreementMonthlyEnergy(
  deliverableW: number,
  selling = false,
  product?: RegionalContractProduct,
) {
  const maximumMWhPerMonth =
    (deliverableW * (MINUTES_PER_MONTH / 60) * GAME_TO_REAL_YEARS) / 1e6;
  return {
    maximumMWhPerMonth,
    minimumMWhPerMonth: selling
      ? 0
      : maximumMWhPerMonth *
        (product
          ? REGIONAL_CONTRACT_PRODUCTS[product].minimumFraction
          : AGREEMENT_MINIMUM_FRACTION),
  };
}
/** Supplier capacity and ordinary market pricing are independent of this commercial cap. */
export function agreementRate(
  game: GameType,
  base: number,
  durationYears: number,
  corridorId: string,
  minute = game.date.minute,
  conditions = getTimeFromTimeline(minute, game.timeline) ?? {
    temperatureC: 15,
  },
  marketMinute = minute,
): number {
  return (
    Math.min(
      agreementPrice(game, base, minute),
      adjacentMarketPricePerMWh(
        corridorId,
        intertieContextForGame(game),
        marketMinute,
        conditions,
      ),
    ) *
    (1 - agreementDurationDiscount(durationYears))
  );
}
/** Regional products index the signed rate; only take-or-pay rewards contract length. */
export function productDurationDiscount(
  product: RegionalContractProduct | undefined,
  years: number,
) {
  return product && product !== "takeOrPay"
    ? 0
    : agreementDurationDiscount(years);
}
export function agreementProductRate(
  game: GameType,
  base: number,
  years: number,
  corridorId: string,
  product: RegionalContractProduct | undefined,
  minute: number,
  conditions?: Parameters<typeof agreementRate>[5],
  marketMinute = minute,
) {
  if (!product)
    return agreementRate(
      game,
      base,
      years,
      corridorId,
      minute,
      conditions,
      marketMinute,
    );
  return (
    agreementPrice(game, base, minute) *
    REGIONAL_CONTRACT_PRODUCTS[product].priceMultiplier *
    (1 - productDurationDiscount(product, years))
  );
}
// One-year renewals can start only before FINISH. Keep hostile save arrays bounded.
const maxReceipts = (market: UtilityMarketType) =>
  market.agreementBlocks.reduce(
    (sum, block) => sum + Math.max(0, market.contractEndYear - block.lossYear),
    0,
  );
const maxAccounts = (market: UtilityMarketType) =>
  maxReceipts(market) +
  marketUtilities(market).reduce(
    (sum, utility) =>
      sum + utility.entitlements.filter((entry) => !entry.balancing).length,
    0,
  );

export function agreementPrice(
  game: GameType,
  base: number,
  minute = game.date.minute,
) {
  const priceYear = utilityMarketFor(game)?.priceYear ?? game.startingYear;
  return (
    base *
    (hasEconomy()
      ? getInflationIndex(
          getDateFromMinute(minute, game.startingYear),
          priceYear,
          game.seed,
        )
      : 1)
  );
}
/** Quotes resolve dates once; the reducer verifies exactly what the player reviewed. */
export function powerAgreementQuote(
  game: GameType,
  blockId: string,
  selectedDurationYears?: number,
) {
  return quotePowerAgreement(game, blockId, selectedDurationYears);
}
/** Only receipt validation may provide historical signing conditions. */
function quotePowerAgreement(
  game: GameType,
  blockId: string,
  selectedDurationYears?: number,
  signingTemperatureC = getTimeFromTimeline(game.date.minute, game.timeline)
    ?.temperatureC ?? 15,
  validatingReceipt = false,
) {
  const market = agreementMarketFor(game);
  if (!market) return undefined;
  const block = market.agreementBlocks.find((entry) => entry.id === blockId);
  if (!block || !utilityOwnedAt(game, block.utilityId, game.date.minute))
    return undefined;
  if (
    block.product &&
    !regionalContractAvailable(game, block.corridorId!, validatingReceipt)
  )
    return undefined;
  const direction = blockDirection(block);
  const selling = direction === "sell";
  let durationYears = selectedDurationYears ?? block.years;
  if (
    !Number.isSafeInteger(durationYears) ||
    durationYears <
      (block.product
        ? REGIONAL_CONTRACT_PRODUCTS[block.product].minimumYears
        : 1) ||
    durationYears > 10 ||
    !Number.isFinite(signingTemperatureC) ||
    Math.abs(signingTemperatureC) > 100
  )
    return undefined;
  if (
    block.sellerUtilityId !== undefined &&
    utilityOwnedAt(game, block.sellerUtilityId, game.date.minute) &&
    !(
      validatingReceipt &&
      game.utilityExpansion?.acquisitions.some(
        (receipt) =>
          receipt.targetId === block.sellerUtilityId &&
          receipt.minute === game.date.minute,
      )
    )
  )
    return undefined;
  if (
    block.product &&
    game.transmission?.acceptedAgreements?.some(
      (receipt) =>
        receipt.endMinute > game.date.minute &&
        receipt.blockId !== block.id &&
        market.agreementBlocks.some(
          (other) =>
            other.id === receipt.blockId &&
            other.corridorId === block.corridorId,
        ),
    )
  )
    return undefined;
  const receipts =
    game.transmission?.acceptedAgreements?.filter(
      (receipt) => receipt.blockId === blockId,
    ) ?? [];
  const last = receipts[receipts.length - 1];
  const boundary =
    last?.endMinute ?? agreementYearMinute(market, block.lossYear);
  if (
    block.sellerUtilityId !== undefined &&
    last &&
    game.date.minute < last.endMinute
  )
    return undefined;
  if (
    (selling || block.sellerUtilityId !== undefined) &&
    receipts.some((receipt) => receipt.startMinute > game.date.minute)
  )
    return undefined;
  if (game.date.minute < boundary - 24 * MINUTES_PER_MONTH) return undefined;
  const startMinute =
    game.date.minute <= boundary
      ? boundary
      : (Math.floor(game.date.minute / MINUTES_PER_MONTH) + 1) *
        MINUTES_PER_MONTH;
  if (startMinute >= agreementSigningEndMinute(market)) return undefined;
  const maximumDurationYears = block.product
    ? Math.min(
        10,
        Math.floor(
          (regionalContractEndMinute(game) - startMinute) /
            (12 * MINUTES_PER_MONTH),
        ),
      )
    : 10;
  if (block.product && selectedDurationYears === undefined)
    durationYears = Math.min(durationYears, maximumDurationYears);
  if (
    durationYears <
      (block.product
        ? REGIONAL_CONTRACT_PRODUCTS[block.product].minimumYears
        : 1) ||
    durationYears > maximumDurationYears
  )
    return undefined;
  const endMinute = startMinute + durationYears * 12 * MINUTES_PER_MONTH;
  if (
    block.product &&
    game.transmission?.acceptedAgreements?.some(
      (receipt) =>
        market.agreementBlocks.some(
          (other) =>
            other.id === receipt.blockId &&
            other.product &&
            other.corridorId === block.corridorId,
        ) &&
        receipt.startMinute < endMinute &&
        receipt.endMinute > startMinute,
    )
  )
    return undefined;
  const dates = {
    blockId,
    cycle: receipts.length,
    acceptedMinute: game.date.minute,
    startMinute,
    endMinute: startMinute + durationYears * 12 * MINUTES_PER_MONTH,
  };
  const signingMarketPricePerMWh = adjacentMarketPricePerMWh(
    agreementCorridorId(market, block.id, block.utilityId),
    intertieContextForGame(game),
    game.date.minute,
    { temperatureC: signingTemperatureC },
  );
  const pricePerMWh = block.pricePerMWh ?? signingMarketPricePerMWh;
  const receipt: PowerAgreementReceipt = {
    termsVersion: 3,
    ...dates,
    durationYears,
    signingMarketPricePerMWh,
    signingTemperatureC,
  };
  // A review binds commercial terms; the acceptance timestamp is recorded on confirmation.
  const { acceptedMinute: _acceptedMinute, ...terms } = receipt;
  return {
    ...block,
    direction,
    pricePerMWh,
    receipt,
    deliverableW: block.nominalW * 0.95,
    durationYears,
    maximumDurationYears,
    durationDiscount: selling
      ? 0
      : productDurationDiscount(block.product, durationYears),
    ...agreementMonthlyEnergy(block.nominalW * 0.95, selling, block.product),
    priceToday: selling
      ? signingMarketPricePerMWh
      : signingMarketPricePerMWh *
        (block.product
          ? REGIONAL_CONTRACT_PRODUCTS[block.product].priceMultiplier
          : 1) *
        (1 - productDurationDiscount(block.product, durationYears)),
    quoteKey: JSON.stringify({
      ...terms,
      nominalW: block.nominalW,
      pricePerMWh,
      deliverability: 0.95,
      ...(block.product ? { product: block.product } : {}),
    }),
  };
}
export function validPowerAgreementAction(
  game: GameType,
  value: unknown,
): value is AcceptPowerAgreementAction {
  if (!value || typeof value !== "object") return false;
  const action = value as Partial<AcceptPowerAgreementAction>;
  const quote =
    typeof action.blockId === "string"
      ? powerAgreementQuote(game, action.blockId, action.durationYears)
      : undefined;
  return (
    !!quote &&
    (action.durationYears === undefined ||
      (Number.isSafeInteger(action.durationYears) &&
        action.durationYears >= 1 &&
        action.durationYears <= 10)) &&
    quote.quoteKey === action.quoteKey
  );
}
export function acceptAgreement(game: GameType, value: unknown): boolean {
  if (!validPowerAgreementAction(game, value) || !game.transmission)
    return false;
  const quote = powerAgreementQuote(game, value.blockId, value.durationYears)!;
  (game.transmission.acceptedAgreements ??= []).push(quote.receipt);
  return true;
}
function prepareAgreementTerms(
  game: GameType,
  market: UtilityMarketType,
  utilityId: UtilityId,
  year: number,
) {
  const endYear = (source: Parameters<typeof entitlementEndYear>[1]) =>
    entitlementEndYear(market, source);
  const inherited = entitlementsAt(market, utilityId, year).map((source) => ({
    ...source,
    inherited: true,
    direction: "buy" as const,
    termsVersion: 3 as const,
    durationYears: endYear(source) - market.priceYear,
    startMinute: 0,
    endMinute: agreementYearMinute(market, endYear(source)),
  }));
  // Retain expired inherited records for honest compact history in the connection disclosure.
  const records = (marketUtility(market, utilityId)?.entitlements ?? [])
    .filter((source) => !source.balancing)
    .map(
      (source) =>
        inherited.find((entry) => entry.id === source.id) ?? {
          ...source,
          nominalW: 0,
          inherited: true,
          direction: "buy" as const,
          termsVersion: 3 as const,
          durationYears: endYear(source) - market.priceYear,
          startMinute: 0,
          endMinute: agreementYearMinute(market, endYear(source)),
        },
    );
  const replacements = (game.transmission?.acceptedAgreements ?? []).flatMap(
    (receipt) => {
      const block = market.agreementBlocks.find(
        (entry) =>
          entry.id === receipt.blockId && entry.utilityId === utilityId,
      );
      return block
        ? [
            {
              id: `${receipt.blockId}:${receipt.cycle}`,
              name: block.name,
              direction: blockDirection(block),
              product: block.product,
              nominalW: block.nominalW,
              deliverability: 0.95,
              pricePerMWh: block.pricePerMWh ?? 0,
              signingPrice: {
                price: receipt.signingMarketPricePerMWh,
                minute: receipt.acceptedMinute,
              },
              marketId: block.marketId ?? market.marketId,
              emissionsKgPerMWh: undefined as number | undefined,
              reductionYear: undefined as number | undefined,
              reducedNominalW: undefined as number | undefined,
              indexedPrice: undefined,
              inherited: false,
              termsVersion: receipt.termsVersion,
              durationYears: receipt.durationYears,
              startMinute: receipt.startMinute,
              // Acquisition internalizes the contract. An unfinished monthly minimum is
              // no longer an external bill, while previously settled payments stay recorded.
              billingEndMinute: receipt.endMinute,
              endMinute:
                block.sellerUtilityId !== undefined
                  ? Math.min(
                      receipt.endMinute,
                      game.utilityExpansion?.acquisitions.find(
                        (entry) => entry.targetId === block.sellerUtilityId,
                      )?.minute ?? Infinity,
                    )
                  : receipt.endMinute,
            },
          ]
        : [];
    },
  );
  return [...records, ...replacements].map((source) => ({
    product: undefined as RegionalContractProduct | undefined,
    ...source,
    billingEndMinute:
      "billingEndMinute" in source ? source.billingEndMinute : source.endMinute,
    emissionsKgPerMWh:
      source.emissionsKgPerMWh ??
      importEmissionsKgco2ePerMWh(source.marketId ?? market.marketId, year),
  }));
}

type AgreementTerm = Readonly<ReturnType<typeof prepareAgreementTerms>[number]>;
type PreparedCompanyAgreements = {
  byUtility: Record<UtilityId, readonly AgreementTerm[]>;
  byId: ReadonlyMap<string, AgreementTerm>;
};
type AgreementInputs = NonNullable<
  GameType["utilityExpansion"]
>["acquisitions"];
type AcceptedAgreements = NonNullable<
  GameType["transmission"]
>["acceptedAgreements"];

const preparedAgreements = new WeakMap<
  | AgreementInputs
  | NonNullable<AcceptedAgreements>
  | NonNullable<GameType["transmission"]>,
  {
    acquisitionCount: number;
    receipts: AcceptedAgreements;
    receiptCount: number;
    year: number;
    terms: PreparedCompanyAgreements;
  }
>();

function prepareCompanyAgreements(
  game: GameType,
  year: number,
): PreparedCompanyAgreements {
  const market = agreementMarketFor(game);
  const utilities = market ? agreementUtilities(market) : [];
  const byUtility: Record<UtilityId, readonly AgreementTerm[]> =
    Object.fromEntries(
      utilities.map((id) => [
        id,
        prepareAgreementTerms(game, market!, id, year),
      ]),
    );
  const byId = new Map<string, AgreementTerm>();
  for (const utility of utilities)
    for (const term of byUtility[utility])
      if (!byId.has(term.id)) byId.set(term.id, term);
  return { byUtility, byId };
}

/** Receipts are append-only. Keep one year's structural terms per company ledger.
 * Prices and finite supplier flows still use the actual dispatch frame. */
function companyAgreementTerms(game: GameType, minute: number) {
  const year = getDateFromMinute(minute, game.startingYear).year;
  const acquisitions = game.utilityExpansion?.acquisitions;
  const receipts = game.transmission?.acceptedAgreements;
  const key = acquisitions ?? receipts ?? game.transmission;
  if (!key || isDraft(key) || isDraft(receipts) || isDraft(acquisitions))
    return prepareCompanyAgreements(game, year);
  const acquisitionCount = acquisitions?.length ?? 0;
  const cached = preparedAgreements.get(key);
  if (
    cached &&
    cached.acquisitionCount === acquisitionCount &&
    cached.receipts === receipts &&
    cached.receiptCount === (receipts?.length ?? 0) &&
    cached.year === year
  )
    return cached.terms;
  const terms = prepareCompanyAgreements(game, year);
  preparedAgreements.set(key, {
    acquisitionCount,
    receipts,
    receiptCount: receipts?.length ?? 0,
    year,
    terms,
  });
  return terms;
}

export function agreementTermsAt(
  game: GameType,
  utilityId: UtilityId,
  minute: number,
) {
  return companyAgreementTerms(game, minute).byUtility[utilityId] ?? [];
}

export function agreementBasePrice(
  game: GameType,
  source: AgreementTerm,
): number {
  const signing = "signingPrice" in source ? source.signingPrice : undefined;
  return signing
    ? signing.price / agreementPrice(game, 1, signing.minute)
    : source.pricePerMWh;
}

/** Signed sales buy export access on the regional interface without building a spot intertie. */
export function agreementSaleOffers(
  game: GameType,
  now: import("../Types").TickPresentFutureType,
  agreementMinute: number,
  excludedAgreementId?: string,
) {
  if (game.regionalContracts) return [];
  const market = agreementMarketFor(game);
  const saleBlockIds = new Set(
    market?.agreementBlocks
      .filter((block) => blockDirection(block) === "sell")
      .map((block) => block.id),
  );
  if (
    !market ||
    !game.transmission?.acceptedAgreements?.some(
      (receipt) =>
        saleBlockIds.has(receipt.blockId) &&
        agreementMinute >= receipt.startMinute &&
        agreementMinute < receipt.endMinute,
    )
  )
    return [];
  const context = intertieContextForGame(game);
  const byUtility = companyAgreementTerms(game, agreementMinute).byUtility;
  return agreementUtilities(market).flatMap((id) =>
    (byUtility[id] ?? [])
      .filter(
        (source) =>
          source.direction === "sell" &&
          source.id !== excludedAgreementId &&
          agreementMinute >= source.startMinute &&
          agreementMinute < source.endMinute,
      )
      .map((source) => {
        const limits = intertieOfferLimits(
          inheritedConnection(market, id, 0),
          context,
          now.minute,
          now,
        );
        return {
          ...source,
          offer: {
            ...limits,
            importLimitW: 0,
            exportLimitW: Math.min(
              limits.exportLimitW,
              source.nominalW * source.deliverability,
            ),
            pricePerMWh: agreementPrice(
              game,
              agreementBasePrice(game, source),
              agreementMinute,
            ),
          },
        };
      }),
  );
}

/** Coverage is nominal; delivery and physical/source limits are applied by transmission clearing. */
export function connectionAgreements(
  game: GameType,
  utilityId: UtilityId,
  minute = game.date.minute,
) {
  return agreementTermsAt(game, utilityId, minute).map((term) => {
    const { signingPrice: _signingPrice, ...source } = {
      signingPrice: undefined,
      ...term,
    };
    const pricePerMWh = agreementBasePrice(game, term);
    const selling = source.direction === "sell";
    return {
      ...source,
      pricePerMWh,
      active: minute >= source.startMinute && minute < source.endMinute,
      durationDiscount:
        selling || source.indexedPrice
          ? 0
          : productDurationDiscount(source.product, source.durationYears),
      ...agreementMonthlyEnergy(
        source.nominalW * source.deliverability,
        selling,
        source.product,
      ),
      priceToday:
        selling || source.indexedPrice
          ? agreementPrice(game, pricePerMWh, minute)
          : agreementProductRate(
              game,
              pricePerMWh,
              source.durationYears,
              agreementCorridorId(
                agreementMarketFor(game)!,
                source.id,
                utilityId,
              ),
              source.product,
              minute,
            ),
    };
  });
}

/** Fleet lists current and scheduled agreements. Agreements keeps expired history. */
export function dispatchOrderedAgreements(game: GameType) {
  const minute = game.date.minute;
  const compare = agreementDispatchComparator(game);
  const market = agreementMarketFor(game);
  return (market ? agreementUtilities(market) : [])
    .flatMap((utilityId) =>
      utilityOwnedAt(game, utilityId, minute)
        ? connectionAgreements(game, utilityId)
        : [],
    )
    .filter(
      ({ direction, endMinute, nominalW }) =>
        direction === "buy" && endMinute > minute && nominalW > 0,
    )
    .map((source) => ({ ...source, pricePerMWh: source.priceToday }))
    .sort(compare);
}

/** Take a relative move so a stale index cannot reorder a different contract in co-op. */
export function movedAgreementOrder(
  game: GameType,
  value: unknown,
): string[] | undefined {
  const move = value as Partial<ReprioritizePowerAgreementAction> | null;
  if (
    !game.transmission ||
    typeof move?.id !== "string" ||
    typeof move.targetId !== "string" ||
    move.id === move.targetId ||
    (move.place !== "before" && move.place !== "after")
  )
    return undefined;
  const agreements = dispatchOrderedAgreements(game);
  const ids = agreements.map(({ id }) => id);
  const source = ids.indexOf(move.id);
  const target = ids.indexOf(move.targetId);
  if (
    source < 0 ||
    target < 0 ||
    backupAgreement(agreements[source]) !== backupAgreement(agreements[target])
  )
    return undefined;
  const destination =
    target + (move.place === "after" ? 1 : 0) - (source < target ? 1 : 0);
  if (source === destination) return undefined;
  ids.splice(source, 1);
  ids.splice(destination, 0, move.id);
  return ids;
}

/** Regional receipts cannot fabricate imports or inherit municipal contract meters.
 * Historical frames can predate a receipt, so absent readings and settled history are retained. */
function validRegionalAgreementMeters(
  game: GameType,
  market: UtilityMarketType | undefined,
): boolean {
  const receipts = (game.transmission?.acceptedAgreements ?? []).map(
    (receipt) => {
      const block = market?.agreementBlocks.find(
        (entry) => entry.id === receipt.blockId,
      );
      return {
        ...receipt,
        id: `${receipt.blockId}:${receipt.cycle}`,
        capacityW: (block?.nominalW ?? 0) * 0.95,
        minimum: block?.product
          ? REGIONAL_CONTRACT_PRODUCTS[block.product].minimumFraction
          : 0,
      };
    },
  );
  const inherited = market
    ? marketUtilities(market).flatMap((utility) =>
        utility.entitlements.map((source) => ({
          source,
          utility,
          acquired:
            utility.id === market.home.id
              ? 0
              : (game.utilityExpansion?.acquisitions.find(
                  (a) => a.targetId === utility.id,
                )?.minute ?? Infinity),
        })),
      )
    : [];
  const lineCapacity = (game.transmission?.lines ?? []).reduce(
    (sum, line) => sum + line.capacityW,
    0,
  );
  // Published utility snapshots can supply the home portfolio over an inherited
  // interface until an operating intertie takes its place (see agreementSupplyOffers).
  const inheritedHome =
    market && !regionalContractLine(game, market.home.corridorId);
  const numeric = (n: unknown) =>
    typeof n === "number" && Number.isFinite(n) && n >= 0;
  return game.timeline.every((tick) => {
    // A displayed frame can carry the settled interval ending at its minute, or the
    // following tick when the month closes. No receipt can retroactively alter pre-sign frames.
    const eligible = receipts.filter(
      (receipt) =>
        receipt.acceptedMinute <= tick.minute &&
        receipt.startMinute <= tick.minute + TICK_MINUTES &&
        receipt.endMinute >= tick.minute - TICK_MINUTES,
    );
    const limits = new Map(
      eligible.map((receipt) => [receipt.id, receipt.capacityW]),
    );
    let inheritedCapacity = 0;
    let homeCapacity = 0;
    for (const { source, utility, acquired } of inherited) {
      if (!market || acquired > tick.minute || source.balancing) continue;
      const year = getDateFromMinute(
        Math.max(0, tick.minute - TICK_MINUTES),
        game.startingYear,
      ).year;
      const watts =
        entitlementCapacityAt(market, source, year) * source.deliverability;
      if (watts > 0) limits.set(source.id, watts);
      if (utility.id !== market.home.id) inheritedCapacity += watts;
      else homeCapacity += watts;
    }
    if (market && inheritedHome)
      inheritedCapacity += Math.min(homeCapacity, market.home.sourceInterfaceW);
    const signedCapacity = [...limits.values()].reduce(
      (sum, watts) => sum + watts,
      0,
    );
    const validDictionary = (raw: Record<string, number> | undefined) =>
      raw === undefined ||
      (!!raw &&
        typeof raw === "object" &&
        !Array.isArray(raw) &&
        Object.entries(raw).every(
          ([id, value]) => limits.has(id) && numeric(value),
        ));
    const imported = tick.entitlementImportedW ?? 0;
    const capacity = tick.entitlementImportCapacityW ?? 0;
    const minimum =
      inherited.some(({ source }) => limits.has(source.id)) ||
      eligible.some((receipt) => receipt.minimum > 0);
    if (
      !numeric(imported) ||
      !numeric(capacity) ||
      imported > capacity + 0.01 ||
      imported > (tick.importedW ?? 0) + 0.01 ||
      capacity >
        Math.min(lineCapacity + inheritedCapacity, signedCapacity) + 0.01 ||
      !numeric(tick.agreementUnusedExpenses ?? 0) ||
      (tick.agreementExportedW ?? 0) !== 0 ||
      (!minimum &&
        ((tick.agreementUnusedExpenses ?? 0) !== 0 ||
          Object.values(tick.agreementClosingExpenses ?? {}).some(
            (value) => value !== 0,
          )))
    )
      return false;
    if (
      ![
        tick.agreementImportedW,
        tick.agreementAvailableMWh,
        tick.agreementUsefulMWh,
        tick.agreementPayments,
        tick.agreementUsefulValues,
      ].every(validDictionary)
    )
      return false;
    if (tick.agreementImportedW !== undefined) {
      const rows = Object.entries(tick.agreementImportedW);
      if (
        rows.some(([id, watts]) => watts > limits.get(id)! + 0.01) ||
        Math.abs(rows.reduce((sum, [, watts]) => sum + watts, 0) - imported) >
          Math.max(0.01, imported * 1e-9)
      )
        return false;
    }
    return true;
  });
}

export function validPowerAgreements(game: GameType): boolean {
  if (
    game.regionalContracts !== undefined &&
    (game.regionalContracts !== true ||
      !canUseRegionalContracts(game) ||
      !Array.isArray(game.transmission?.lines))
  )
    return false;
  const market = agreementMarketFor(game);
  const opening = getScenario(
    game.scenarioId,
    game.customScenario,
  )?.startingAgreements;
  if (
    game.regionalContracts &&
    opening &&
    !regionalContractLine(game, opening.corridorId)
  )
    return false;
  const receipts = game.transmission?.acceptedAgreements;
  if (
    receipts !== undefined &&
    (!Array.isArray(receipts) ||
      receipts.length > (market ? maxReceipts(market) : 0))
  )
    return false;
  if (receipts?.length && !market) return false;
  // Commissioning is checked with each receipt below. A line no trade relies on keeps the
  // ordinary line rules.
  if (
    game.regionalContracts &&
    game.transmission?.lines.some(
      (line) =>
        line.paused && hasMinimumPurchaseCommitment(game, line.corridorId),
    )
  )
    return false;
  for (const [index, receipt] of (receipts ?? []).entries()) {
    if (
      !receipt ||
      receipt.termsVersion !== 3 ||
      typeof receipt !== "object" ||
      ![
        receipt.cycle,
        receipt.acceptedMinute,
        receipt.startMinute,
        receipt.endMinute,
      ].every((value) => Number.isSafeInteger(value) && value >= 0) ||
      receipt.acceptedMinute > game.date.minute ||
      receipt.acceptedMinute % TICK_MINUTES !== 0 ||
      (index > 0 &&
        receipt.acceptedMinute < receipts![index - 1].acceptedMinute)
    )
      return false;
    const atAcceptance = {
      ...game,
      date: getDateFromMinute(receipt.acceptedMinute, game.startingYear),
      transmission: {
        ...game.transmission!,
        acceptedAgreements: receipts!.slice(0, index),
      },
    };
    const quote = quotePowerAgreement(
      atAcceptance,
      receipt.blockId,
      receipt.durationYears,
      receipt.signingTemperatureC,
      true,
    );
    if (
      !quote ||
      JSON.stringify(quote.receipt) !==
        JSON.stringify({
          termsVersion: receipt.termsVersion,
          blockId: receipt.blockId,
          cycle: receipt.cycle,
          acceptedMinute: receipt.acceptedMinute,
          startMinute: receipt.startMinute,
          endMinute: receipt.endMinute,
          durationYears: receipt.durationYears,
          signingMarketPricePerMWh: receipt.signingMarketPricePerMWh,
          signingTemperatureC: receipt.signingTemperatureC,
        }) ||
      Object.keys(receipt).length !== 9
    )
      return false;
  }
  const order = game.transmission?.agreementDispatchOrder;
  if (order !== undefined) {
    if (
      !market ||
      !Array.isArray(order) ||
      !order.length ||
      order.length > maxAccounts(market)
    )
      return false;
    const minute = game.date.minute;
    const ownedIds = new Set(
      agreementUtilities(market).flatMap((id) =>
        utilityOwnedAt(game, id, minute)
          ? agreementTermsAt(game, id, minute)
              .filter((term) => term.direction === "buy")
              .map((term) => term.id)
          : [],
      ),
    );
    if (
      new Set(order).size !== order.length ||
      order.some((id) => !ownedIds.has(id))
    )
      return false;
  }
  if (!validAgreementAccounts(game)) return false;
  if (game.regionalContracts && !validRegionalAgreementMeters(game, market))
    return false;
  return (
    !!game.utilityExpansion ||
    !game.transmission?.lines.some((line) =>
      inheritedUtilityForCorridor(game, line.corridorId),
    )
  );
}

/** A settled interval overlaps a half-open delivery term; calendar energy uses the engine scale. */
export function agreementIntervalMinutes(
  start: number,
  end: number,
  deliveryStart: number,
  deliveryEnd: number,
): number {
  return Math.max(
    0,
    Math.min(end, deliveryEnd) - Math.max(start, deliveryStart),
  );
}

/** Monthly energy, with a weighted availability rate for unused minimum energy. */
export function agreementMonthTopUp(
  row: PowerAgreementMonth,
  product?: RegionalContractProduct,
): number {
  return row.availableMWh > 0
    ? Math.max(
        0,
        (product
          ? REGIONAL_CONTRACT_PRODUCTS[product].minimumFraction
          : AGREEMENT_MINIMUM_FRACTION) *
          row.availableMWh -
          row.usefulMWh,
      ) *
        (row.availableValue! / row.availableMWh)
    : 0;
}

/** Append completed intervals and return the new, cash-payable v3 month-closing top-up. */
export function recordAgreementSettlements(
  game: GameType,
  start: number,
  end: number,
  settlements: PowerAgreementSettlement[],
  closingExpenses?: Record<string, number>,
): number {
  if (!game.transmission || end <= start || !settlements.length) return 0;
  const accounts = (game.transmission.agreementAccounts ??= []);
  const sources = companyAgreementTerms(game, start).byId;
  let topUps = 0;
  for (const settlement of settlements) {
    const source = sources.get(settlement.agreementId)!;
    const from = Math.max(start, source.startMinute);
    const through = Math.min(end, source.endMinute);
    if (through <= from) continue;
    let account = accounts.find((entry) => entry.agreementId === source.id);
    if (!account) {
      account = {
        agreementId: source.id,
        termsVersion: source.termsVersion,
        accountingStartMinute: from,
        accountedThroughMinute: from,
        months: [],
      };
      accounts.push(account);
    }
    if (account.accountedThroughMinute !== from)
      throw new Error("Noncontiguous agreement settlement");
    // Hourly sampled horizons opened between hours can straddle a calendar boundary.
    let cursor = from;
    while (cursor < through) {
      const month = Math.floor(cursor / MINUTES_PER_MONTH);
      const boundary = Math.min(through, (month + 1) * MINUTES_PER_MONTH);
      const fraction = (boundary - cursor) / (through - from);
      let row = account.months.at(-1);
      if (!row || row.month !== month) {
        row = {
          month,
          availableMWh: 0,
          usefulMWh: 0,
          payment: 0,
          availableValue: 0,
          usefulValue: 0,
        };
        account.months.push(row);
      }
      row.availableMWh += settlement.availableMWh * fraction;
      row.usefulMWh += settlement.usefulMWh * fraction;
      row.availableValue! += settlement.availableValue! * fraction;
      row.usefulValue! += settlement.usefulValue! * fraction;
      const topUp =
        source.direction === "buy" &&
        boundary ===
          Math.min((month + 1) * MINUTES_PER_MONTH, source.billingEndMinute)
          ? agreementMonthTopUp(row, source.product)
          : 0;
      row.payment = row.usefulValue! + topUp;
      settlement.payment += topUp;
      topUps += topUp;
      if (closingExpenses && topUp > 0)
        closingExpenses[month] = (closingExpenses[month] ?? 0) + topUp;
      cursor = boundary;
    }
    account.accountedThroughMinute = through;
  }
  return topUps;
}

function validAgreementAccounts(game: GameType): boolean {
  const accounts = game.transmission?.agreementAccounts;
  if (accounts === undefined) return true;
  const market = agreementMarketFor(game);
  if (
    !market ||
    (!game.utilityExpansion && !game.regionalContracts) ||
    !Array.isArray(accounts) ||
    accounts.length > maxAccounts(market)
  )
    return false;
  const ids = new Set<string>();
  for (const account of accounts) {
    if (
      !account ||
      typeof account !== "object" ||
      ids.has(account.agreementId) ||
      Object.keys(account).length !== 5 ||
      !Array.isArray(account.months) ||
      account.months.length > 600
    )
      return false;
    ids.add(account.agreementId);
    const utility = agreementUtilities(market).find(
      (id) =>
        utilityOwnedAt(game, id, game.date.minute) &&
        connectionAgreements(game, id).some(
          (source) => source.id === account.agreementId,
        ),
    );
    const source =
      utility &&
      connectionAgreements(game, utility).find(
        (entry) => entry.id === account.agreementId,
      );
    if (!source || source.termsVersion !== account.termsVersion) return false;
    const ownership =
      utility === market.home.id
        ? 0
        : game.utilityExpansion!.acquisitions.find(
            (receipt) => receipt.targetId === utility,
          )!.minute;
    const { accountingStartMinute: start, accountedThroughMinute: end } =
      account;
    if (
      ![start, end].every(
        (value) => Number.isSafeInteger(value) && value % TICK_MINUTES === 0,
      ) ||
      start < Math.max(source.startMinute, ownership) ||
      end <= start ||
      end !== Math.min(game.date.minute, source.endMinute)
    )
      return false;
    const firstMonth = Math.floor(start / MINUTES_PER_MONTH);
    if (
      account.months.length !==
      Math.floor((end - 1) / MINUTES_PER_MONTH) - firstMonth + 1
    )
      return false;
    for (const [index, row] of account.months.entries()) {
      if (
        !row ||
        typeof row !== "object" ||
        Object.keys(row).length !== 6 ||
        row.month !== firstMonth + index ||
        ![row.availableMWh, row.usefulMWh, row.payment].every(
          (value) => Number.isFinite(value) && value >= 0,
        ) ||
        row.usefulMWh > row.availableMWh + 1e-6
      )
        return false;
      const minute = row.month * MINUTES_PER_MONTH;
      const monthlySource = connectionAgreements(game, utility!, minute).find(
        (entry) => entry.id === source.id,
      )!;
      const overlap = agreementIntervalMinutes(
        start,
        end,
        minute,
        minute + MINUTES_PER_MONTH,
      );
      const maximumMWh =
        (((monthlySource.nominalW * monthlySource.deliverability * overlap) /
          60) *
          GAME_TO_REAL_YEARS) /
        1e6;
      const values = [row.availableValue, row.usefulValue];
      if (
        !values.every(
          (value) =>
            typeof value === "number" && Number.isFinite(value) && value >= 0,
        ) ||
        row.usefulValue! > row.availableValue! + 1e-5 ||
        (source.direction === "sell" &&
          (row.availableMWh !== row.usefulMWh ||
            row.availableValue !== row.usefulValue))
      )
        return false;
      const closed =
        end >= Math.min(minute + MINUTES_PER_MONTH, source.billingEndMinute);
      const payment =
        row.usefulValue! +
        (closed && source.direction === "buy"
          ? agreementMonthTopUp(row, source.product)
          : 0);
      const tolerance = Math.max(1e-5, payment * 1e-10);
      if (
        row.availableMWh > maximumMWh + 1e-6 ||
        Math.abs(row.payment - payment) > tolerance
      )
        return false;
      if (hasEconomy()) {
        // The bounded aggregate is not an invented replay of unrecorded hourly spot prices.
        const endPrice = agreementPrice(
          game,
          monthlySource.pricePerMWh,
          minute + MINUTES_PER_MONTH,
        );
        const startPrice = agreementPrice(
          game,
          monthlySource.pricePerMWh,
          minute,
        );
        const multiplier = source.product
          ? REGIONAL_CONTRACT_PRODUCTS[source.product].priceMultiplier
          : 1;
        const ceiling =
          Math.max(startPrice, endPrice) *
          multiplier *
          (1 - monthlySource.durationDiscount);
        const floor =
          source.direction === "sell" || source.indexedPrice
            ? Math.min(startPrice, endPrice)
            : (source.product
                ? Math.min(startPrice, endPrice) * multiplier
                : Math.min(5, startPrice)) *
              (1 - monthlySource.durationDiscount);
        for (const [energy, value] of [
          [row.availableMWh, row.availableValue!],
          [row.usefulMWh, row.usefulValue!],
          [
            row.availableMWh - row.usefulMWh,
            row.availableValue! - row.usefulValue!,
          ],
        ]) {
          if (
            value > energy * ceiling + tolerance ||
            value < energy * floor - tolerance
          )
            return false;
        }
      }
    }
  }
  return true;
}

/** Supplier provenance drives availability/pricing; it never creates a player-owned wire. */
export function agreementCorridorId(
  market: UtilityMarketType,
  sourceId: string,
  utilityId: UtilityId,
): string {
  const block = market.agreementBlocks.find(
    (entry) => sourceId === entry.id || sourceId.startsWith(`${entry.id}:`),
  );
  const seller =
    block?.sellerUtilityId !== undefined
      ? marketCompetitor(market, block.sellerUtilityId)
      : undefined;
  return (
    block?.corridorId ??
    seller?.tieCorridorId ??
    marketUtility(market, utilityId)?.corridorId ??
    market.home.corridorId
  );
}
