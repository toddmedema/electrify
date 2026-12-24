import { hasCompanyAgreements } from "./PowerAgreements";
import { MAX_REGIONAL_PLACEMENT_RADIUS } from "./BoardGrowth";
import { regionalTileCoordinates } from "./RegionalMap";
import { landmarkPlant } from "./LandmarkPlants";
import { neighborCities } from "./NeighborCities";
import {
  MAX_FACILITY_EXPANSION_COST,
  validExpandedFacilityCapacity,
} from "./FacilityExpansion";
import {
  isStorage,
  type FacilityOperatingType,
  type GameType,
  type TickPresentFutureType,
  type UtilityNetworkAsset,
  type UtilityMarketType,
  type UtilityTargetId,
} from "../Types";
import {
  GAS_CONVERSION_FIRST_YEAR,
  GAS_CONVERSION_MINUTES,
} from "./GasConversion";
import { TICK_MINUTES, LOAN_MONTHS } from "../Constants";
import { getInflationIndex, hasEconomy } from "../data/Economy";
import { RETIRED_STARTING_ASSET_IDS } from "../data/UtilityExpansion";
import {
  acquiredCustomerMarket,
  acquisitionAssets,
  regionalAcquisitionValuation,
  sellerCustomers,
  expansionRetentionBaseline,
} from "./Expansion";
import {
  getMonthlyPayment,
  loanBalanceAfterTicks,
  maxLoanAmount,
} from "./Financials";
import { getDateFromMinute, getTimeFromTimeline } from "./DateTime";
import { customerMarketSizeAt } from "./Customers";
import {
  marketCompetitor,
  marketUtility,
  utilityMarketFor,
  acquisitionMarketFor,
} from "./UtilityMarket";
import { getScenario } from "../data/Scenarios";
import { getScenarioLocation } from "./Locations";
import { canonicalRuleJson } from "./RuleIdentity";
import { validTerritoryNetwork } from "./TerritoryValidation";

const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const close = (a: number, b: number) =>
  Math.abs(a - b) <= Math.max(1, Math.abs(b)) * 1e-8;
const minute = (value: unknown, current: number): value is number =>
  nonnegative(value) &&
  Number.isSafeInteger(value) &&
  value <= current &&
  value % TICK_MINUTES === 0;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const obsoleteAreaState = (game: GameType) =>
  Object.prototype.hasOwnProperty.call(game, "operatingAreaId") ||
  game.facilities.some((f) =>
    Object.prototype.hasOwnProperty.call(f, "operatingAreaId"),
  ) ||
  game.timeline.some((t) =>
    Object.prototype.hasOwnProperty.call(t, "areaTicks"),
  );

function validAcquiredFacilityExpansion(
  game: GameType,
  facility: FacilityOperatingType,
  inherited: FacilityOperatingType,
): boolean {
  const expansion = facility.acquiredExpansion;
  if (expansion === undefined)
    return (
      facility.peakW === inherited.peakW &&
      close(facility.buildCost, inherited.buildCost) &&
      (facility.constructionKgco2eTotal ?? 0) === 0 &&
      (facility.constructionKgco2eEmitted ?? 0) === 0
    );
  if (!record(expansion) || Object.keys(expansion).length !== 4) return false;
  const {
    addedCapacityW,
    investedCapital,
    constructionKgco2eTotal,
    constructionKgco2eEmitted,
  } = expansion;
  const sequence = facility.expansionSequence;
  if (!sequence || !Number.isSafeInteger(sequence)) return false;
  const settledProjects = sequence - (facility.expansionInProgress ? 1 : 0);
  const hasAddedCapacity = addedCapacityW > 0;
  const hasInvestedCapital = investedCapital > 0;
  return (
    settledProjects > 0 &&
    [
      addedCapacityW,
      investedCapital,
      constructionKgco2eTotal,
      constructionKgco2eEmitted,
    ].every(nonnegative) &&
    hasAddedCapacity === hasInvestedCapital &&
    (!hasAddedCapacity ||
      validExpandedFacilityCapacity(
        game,
        facility,
        facility.peakW,
        facility.peakWh,
      )) &&
    investedCapital / settledProjects <= MAX_FACILITY_EXPANSION_COST &&
    (hasAddedCapacity || constructionKgco2eTotal > 0) &&
    close(constructionKgco2eEmitted, constructionKgco2eTotal) &&
    close(facility.peakW, inherited.peakW + addedCapacityW) &&
    close(facility.buildCost, inherited.buildCost + investedCapital) &&
    facility.constructionKgco2eTotal === constructionKgco2eTotal &&
    facility.constructionKgco2eEmitted === constructionKgco2eEmitted
  );
}

/**
 * The dated seller portfolios and contracts were written for the market scenario's own opening:
 * its year, home demand and location stay fixed for the run. Customer pools and equipment change.
 */
function validMarketHeader(game: GameType, market: UtilityMarketType): boolean {
  const scenario = game.customScenario ?? getScenario(game.scenarioId);
  return (
    // Agreement and contract dates count from the market's opening year.
    game.startingYear === market.priceYear &&
    !!scenario &&
    game.startingDemandScale === (scenario.startingDemandScale ?? 1) &&
    game.demandShapeExponent === scenario.demandShapeExponent &&
    canonicalRuleJson(game.location) ===
      canonicalRuleJson(getScenarioLocation(scenario))
  );
}

// Municipal purchases transfer no contracts. Earlier saves can still carry
// zero readings and empty settlement records on those frames.
function validMunicipalMeters(tick: TickPresentFutureType): boolean {
  const readings = [
    tick.entitlementImportedW,
    tick.entitlementImportCapacityW,
    tick.agreementUnusedExpenses,
    tick.agreementExportedW,
  ];
  const settlements = [
    tick.agreementImportedW,
    tick.agreementAvailableMWh,
    tick.agreementUsefulMWh,
    tick.agreementPayments,
    tick.agreementUsefulValues,
    tick.agreementClosingExpenses,
  ];
  return (
    readings.every((value) => value === undefined || value === 0) &&
    settlements.every((values) => {
      if (values === undefined) return true;
      if (!record(values)) return false;
      const prototype = Object.getPrototypeOf(values);
      return (
        (prototype === Object.prototype || prototype === null) &&
        Reflect.ownKeys(values).length === 0
      );
    })
  );
}

/** Current saves contain one company and one bounded, receipt-owned acquisition ledger. */
export function validUtilityExpansion(
  game: GameType,
  projectedCoop = false,
): boolean {
  if (obsoleteAreaState(game)) return false;
  const municipal = game.municipalUtilities;
  if (municipal !== undefined) {
    if (
      !record(municipal) ||
      !game.location ||
      Object.keys(municipal).length !== 2 ||
      !Array.isArray(municipal.excludedTownIds) ||
      !Array.isArray(municipal.openingTiles)
    )
      return false;
    const tiles = new Set(municipal.openingTiles);
    const cities = neighborCities(game.location);
    if (
      tiles.size !== municipal.openingTiles.length ||
      tiles.size >
        1 +
          3 *
            MAX_REGIONAL_PLACEMENT_RADIUS *
            (MAX_REGIONAL_PLACEMENT_RADIUS + 1) ||
      !tiles.has("frontier:0:0") ||
      !municipal.openingTiles.every(
        (tile) =>
          typeof tile === "string" &&
          (tile === "frontier:0:0" || !!regionalTileCoordinates(tile)),
      ) ||
      municipal.excludedTownIds.length !==
        new Set(municipal.excludedTownIds).size ||
      municipal.excludedTownIds.length !==
        cities.filter((city) => tiles.has(`frontier:${city.q}:${city.r}`))
          .length ||
      !municipal.excludedTownIds.every((id) =>
        cities.some(
          (city) => city.id === id && tiles.has(`frontier:${city.q}:${city.r}`),
        ),
      )
    )
      return false;
  }
  if (
    game.municipalUtilities !== undefined &&
    (!game.regionalMapVersion ||
      projectedCoop ||
      game.multiplayer ||
      utilityMarketFor(game) ||
      getScenario(game.scenarioId, game.customScenario)?.tutorialSteps)
  )
    return false;
  if (
    game.municipalUtilities &&
    !hasCompanyAgreements(game) &&
    !game.timeline.every(validMunicipalMeters)
  )
    return false;
  const state = game.utilityExpansion;
  const market = acquisitionMarketFor(game);
  if (!market || (game.municipalUtilities && !state))
    return (
      state === undefined &&
      game.facilities.every(
        (facility) =>
          facility.acquiredExpansion === undefined &&
          !market?.competitors.some((seller) =>
            seller.facilities.some(
              ({ assetId }) => assetId && assetId === facility.startingAssetId,
            ),
          ),
      ) &&
      validTerritoryNetwork(game, projectedCoop)
    );
  if (
    !state ||
    !record(state) ||
    Object.keys(state).some(
      (key) => !["networkAssets", "loans", "acquisitions"].includes(key),
    ) ||
    !Array.isArray(state.networkAssets) ||
    !Array.isArray(state.acquisitions) ||
    !Array.isArray(state.loans) ||
    state.acquisitions.length > market.competitors.length ||
    state.networkAssets.length !== state.acquisitions.length ||
    state.loans.length > market.competitors.length * 2 ||
    (game.municipalUtilities
      ? !state.acquisitions.length
      : !validMarketHeader(game, market))
  )
    return false;
  if (!validTerritoryNetwork(game, projectedCoop)) return false;
  const targets = new Set<UtilityTargetId>();
  for (const receipt of state.acquisitions) {
    if (
      !record(receipt) ||
      !marketCompetitor(market, receipt.targetId) ||
      targets.has(receipt.targetId) ||
      !minute(receipt.minute, game.date.minute) ||
      typeof receipt.financed !== "boolean" ||
      !nonnegative(receipt.transferredCustomers) ||
      !close(
        receipt.transferredCustomers,
        sellerCustomers(
          marketCompetitor(market, receipt.targetId)!,
          receipt.minute,
        ),
      )
    )
      return false;
    targets.add(receipt.targetId);
  }
  const pool = acquiredCustomerMarket(market, state.acquisitions);
  const current = getTimeFromTimeline(game.date.minute, game.timeline);
  if (
    !close(game.customerMarketSize, pool) ||
    !current ||
    !nonnegative(current.customers) ||
    current.customers >
      customerMarketSizeAt(pool, game.date.minute) * (1 + 1e-9)
  )
    return false;
  const networks = new Set<UtilityTargetId>();
  const retained = Math.min(
    1,
    current.customers / expansionRetentionBaseline(game),
  );
  for (const network of state.networkAssets) {
    const receipt = state.acquisitions.find(
      (receipt) => receipt.targetId === network?.targetId,
    );
    if (
      !record(network) ||
      !receipt ||
      networks.has(network.targetId) ||
      network.activatedMinute !== receipt.minute ||
      !nonnegative(network.initialValue) ||
      !nonnegative(network.retentionLowWatermark) ||
      network.retentionLowWatermark > retained + 1e-9 ||
      !validNetworkValue(game, network)
    )
      return false;
    networks.add(network.targetId);
  }
  const loanIds = new Set<string>();
  for (const loan of state.loans) {
    if (
      !record(loan) ||
      typeof loan.targetId !== "string" ||
      !["assumed", "purchase"].includes(loan.kind) ||
      loan.id !== `acquisition-${loan.targetId}-${loan.kind}` ||
      loanIds.has(loan.id) ||
      !minute(loan.minuteCreated, game.date.minute) ||
      ![
        loan.principal,
        loan.loanAmountLeft,
        loan.loanMonthlyPayment,
        loan.interestRate,
      ].every(nonnegative) ||
      loan.principal <= 0 ||
      loan.loanAmountLeft > loan.principal ||
      loan.interestRate > 1 ||
      loan.months !== (loan.kind === "assumed" ? 240 : LOAN_MONTHS) ||
      (loan.kind === "assumed" && loan.interestRate !== 0.05) ||
      !close(
        loan.loanMonthlyPayment,
        getMonthlyPayment(loan.principal, loan.interestRate, loan.months),
      )
    )
      return false;
    const reachable = loanBalanceAfterTicks(
      loan.principal,
      loan.loanMonthlyPayment,
      loan.interestRate,
      (game.date.minute - loan.minuteCreated) / TICK_MINUTES,
    );
    if (
      Math.abs(loan.loanAmountLeft - reachable) >
      Math.max(1, loan.principal) * 1e-7
    )
      return false;
    const target = marketCompetitor(market, loan.targetId);
    const receipt = state.acquisitions.find(
      ({ targetId }) => targetId === loan.targetId,
    );
    if (
      !target ||
      receipt?.minute !== loan.minuteCreated ||
      (loan.kind === "assumed" && !(target.assumedDebt > 0))
    )
      return false;
    loanIds.add(loan.id);
  }
  const hasAssumedDebt = (targetId: string) =>
    marketCompetitor(market, targetId)!.assumedDebt > 0;
  if (
    state.acquisitions.some(
      (receipt) =>
        (receipt.financed &&
          !loanIds.has(`acquisition-${receipt.targetId}-purchase`)) ||
        (!receipt.financed &&
          loanIds.has(`acquisition-${receipt.targetId}-purchase`)) ||
        hasAssumedDebt(receipt.targetId) !==
          loanIds.has(`acquisition-${receipt.targetId}-assumed`),
    )
  )
    return false;
  const expectedAssets = new Map<
    string,
    import("../Types").FacilityOperatingType
  >();
  for (const receipt of state.acquisitions) {
    const inherited = acquisitionAssets(
      { ...game, date: getDateFromMinute(receipt.minute, game.startingYear) },
      receipt.targetId,
    );
    if (!inherited) return false;
    inherited.forEach((asset) => {
      if (asset.startingAssetId)
        expectedAssets.set(asset.startingAssetId, asset);
    });
  }
  const homeAssets = new Set(
    getScenario(game.scenarioId, game.customScenario)?.facilities.flatMap(
      ({ assetId }) => {
        if (!assetId) return [];
        const retired = RETIRED_STARTING_ASSET_IDS[assetId];
        return retired ? [assetId, retired] : [assetId];
      },
    ),
  );
  if (game.municipalUtilities) {
    const assetId = landmarkPlant(game.location.id, game.startingYear)?.facility
      .assetId;
    if (assetId) homeAssets.add(assetId);
  }
  const assetIds = new Set<string>();
  for (const facility of game.facilities) {
    const id = facility.startingAssetId;
    if (!id) {
      if (facility.acquiredExpansion !== undefined) return false;
      continue;
    }
    const seller = market.competitors.find((competitor) =>
      competitor.facilities.some((asset) => asset.assetId === id),
    );
    if (
      (seller ? !targets.has(seller.id) : !homeAssets.has(id)) ||
      assetIds.has(id)
    )
      return false;
    assetIds.add(id);
    const expected = expectedAssets.get(id);
    if (
      (facility.acquiredExpansion !== undefined ||
        (game.municipalUtilities && seller)) &&
      !expected
    )
      return false;
    const packageCost = market.coldPackageCosts?.[id];
    if (
      packageCost !== undefined &&
      (isStorage(facility) ||
        facility.resilienceExtraBuildCost !== packageCost ||
        !facility.resilience?.coldWeatherPackage)
    )
      return false;
    const converted =
      expected?.gasCycle === "simple" &&
      expected.fuel === "Natural Gas" &&
      facility.gasCycle === "combined" &&
      facility.name === "Natural Gas CC" &&
      facility.upgradeInProgress?.upgrade !== "combinedCycle" &&
      game.date.year >= GAS_CONVERSION_FIRST_YEAR &&
      state.acquisitions.some(
        (receipt) =>
          receipt.targetId === seller?.id &&
          receipt.minute + GAS_CONVERSION_MINUTES <= game.date.minute,
      );
    if (
      expected &&
      ((!converted &&
        (facility.name !== expected.name ||
          facility.gasCycle !== expected.gasCycle)) ||
        facility.fuel !== expected.fuel ||
        isStorage(facility) !== isStorage(expected) ||
        !validAcquiredFacilityExpansion(game, facility, expected) ||
        facility.minuteOperational !== expected.minuteOperational ||
        facility.minuteCreated !== expected.minuteCreated ||
        (game.municipalUtilities && facility.tileId !== expected.tileId) ||
        facility.loanAmountLeft !== 0 ||
        facility.loanAmountTotal !== 0 ||
        facility.loanMonthlyPayment !== 0 ||
        facility.interestRate !== 0)
    )
      return false;
  }
  // Municipal sellers have inherited plants, but no authored firm contract meters.
  if (game.municipalUtilities || game.regionalContracts) return true;
  return game.timeline.every((tick) => {
    if (
      tick.entitlementImportedW === undefined ||
      tick.entitlementImportCapacityW === undefined
    )
      return false;
    // Readings before a player decision retain their recorded delivery. Today's pause and
    // signed receipts cannot retroactively change it; canonical owned interfaces bound history.
    const capacity = [
      market.home.id,
      ...state.acquisitions
        .filter((receipt) => receipt.minute <= tick.minute)
        .map((receipt) => receipt.targetId),
    ].reduce(
      (sum, id) => sum + (marketUtility(market, id)?.sourceInterfaceW ?? 0),
      0,
    );
    return (
      nonnegative(tick.entitlementImportedW) &&
      nonnegative(tick.entitlementImportCapacityW) &&
      tick.entitlementImportCapacityW <= capacity + 0.01 &&
      tick.entitlementImportedW <= tick.entitlementImportCapacityW + 0.01 &&
      tick.entitlementImportedW <= (tick.importedW ?? 0) + 0.01
    );
  });
}

function validNetworkValue(
  game: GameType,
  network: UtilityNetworkAsset,
): boolean {
  const market = acquisitionMarketFor(game);
  const target = marketCompetitor(market, network.targetId);
  if (!market || !target) return false;
  const date = getDateFromMinute(network.activatedMinute, game.startingYear);
  const assumed = game.utilityExpansion?.loans.find(
    (loan) => loan.targetId === network.targetId && loan.kind === "assumed",
  );
  if (
    target.assumedDebt > 0 &&
    (!assumed || !nonnegative(assumed.principal) || assumed.principal <= 0)
  )
    return false;
  const economyIndex = hasEconomy()
    ? getInflationIndex(date, market.priceYear, game.seed)
    : undefined;
  // A debt-free seller has no independent price index until CPI loads.
  if (!assumed && economyIndex === undefined) return true;
  const index = assumed
    ? assumed.principal / target.assumedDebt
    : economyIndex!;
  if (economyIndex !== undefined && !close(index, economyIndex)) return false;
  const purchase = game.utilityExpansion?.loans.find(
    (loan) => loan.targetId === network.targetId && loan.kind === "purchase",
  );
  const valuation = regionalAcquisitionValuation(
    { ...game, date },
    target,
    index,
  );
  return (
    !!valuation &&
    close(network.initialValue, valuation.networkInitialValue) &&
    (!purchase ||
      close(purchase.principal, maxLoanAmount(valuation.equityPrice)))
  );
}
