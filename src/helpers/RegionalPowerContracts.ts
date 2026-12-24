import type {
  GameType,
  UtilityAgreementBlockType,
  UtilityMarketType,
} from "../Types";
import {
  corridorsForLocation,
  intertiesEnabledForScenario,
} from "../data/AdjacentMarkets";
import { corridorOpenInYear } from "../data/IntertieTrends";
import {
  effectiveCorridor,
  effectiveMarket,
  accessContextForGame,
} from "../data/IntertieAccess";
import {
  LEGACY_CAMPAIGN_ID,
  LEGACY_GENERATIONS,
  LEGACY_GENERATION_MONTHS,
  isLegacyCampaignScenario,
} from "../data/LegacyCampaign";
import { getScenario } from "../data/Scenarios";
import { entitlementsAt, utilityMarketFor } from "./UtilityMarket";
import { MINUTES_PER_MONTH } from "./DateTime";
import { TICK_MINUTES, YEARS_PER_TICK } from "../Constants";

export type RegionalContractProduct = "seasonal" | "firm" | "takeOrPay";

export const REGIONAL_CONTRACT_PRODUCTS = {
  seasonal: {
    name: "Seasonal surplus",
    years: 1,
    minimumYears: 1,
    priceMultiplier: 0.8,
    minimumFraction: 0,
    firm: false,
  },
  firm: {
    name: "Firm supply",
    years: 1,
    minimumYears: 1,
    priceMultiplier: 1.25,
    minimumFraction: 0.1,
    firm: true,
  },
  takeOrPay: {
    name: "Long-term supply",
    years: 5,
    minimumYears: 3,
    priceMultiplier: 0.95,
    minimumFraction: 0.7,
    firm: true,
  },
} as const satisfies Record<RegionalContractProduct, object>;

/** All solo scenarios with interties use the same catalog. */
export function canUseRegionalContracts(game: GameType): boolean {
  const scenario = getScenario(game.scenarioId, game.customScenario);
  return !!(
    scenario &&
    !game.multiplayer &&
    intertiesEnabledForScenario(scenario, game.location) &&
    game.transmission
  );
}

export function regionalContractEndMinute(game: GameType): number {
  const legacy =
    !game.customScenario && isLegacyCampaignScenario(game.scenarioId);
  const scenario = getScenario(
    legacy ? LEGACY_CAMPAIGN_ID : game.scenarioId,
    game.customScenario,
  );
  const duration = legacy
    ? LEGACY_GENERATIONS.length * LEGACY_GENERATION_MONTHS
    : (scenario?.durationMonths ?? 0);
  return (duration + (game.startingMonth ?? 1) - 1) * MINUTES_PER_MONTH;
}

const markets = new Map<string, UtilityMarketType>();
/** The catalog is generated from existing surveyed intertie allocations, never from an acquired town. */
export function regionalContractMarket(
  game: GameType,
): UtilityMarketType | undefined {
  if (!game.regionalContracts || !canUseRegionalContracts(game))
    return undefined;
  const legacy =
    !game.customScenario && isLegacyCampaignScenario(game.scenarioId);
  const scenario = getScenario(
    legacy ? LEGACY_CAMPAIGN_ID : game.scenarioId,
    game.customScenario,
  )!;
  const duration = legacy
    ? LEGACY_GENERATIONS.length * LEGACY_GENERATION_MONTHS
    : scenario.durationMonths;
  const accessGame = legacy
    ? { ...game, scenarioId: LEGACY_CAMPAIGN_ID }
    : game;
  const opening = scenario.startingAgreements;
  const utilities = utilityMarketFor(game);
  const key = JSON.stringify([
    game.location.id,
    accessGame.scenarioId,
    game.startingYear,
    game.startingMonth,
    duration,
    accessContextForGame(accessGame),
  ]);
  // Mod snapshots can carry different portfolios and Immer proxies. Never retain them.
  const cacheable = !game.customScenario || (!opening && !utilities);
  const cached = cacheable ? markets.get(key) : undefined;
  if (cached) return cached;
  const context = accessContextForGame(accessGame);
  const agreementBlocks: UtilityAgreementBlockType[] = corridorsForLocation(
    game.location,
  ).flatMap((corridor) => {
    const effective = effectiveCorridor(corridor.id, context);
    const neighbor = effectiveMarket(corridor.id, context);
    if (!effective || !neighbor) return [];
    // Reserve only a modest block of the surveyed existing import access, not the whole grid.
    const nominalW =
      Math.floor(
        (Math.min(effective.capacityW, neighbor.availableSupplyW) * 0.35) / 1e6,
      ) * 1e6;
    if (nominalW <= 0) return [];
    return (
      Object.keys(REGIONAL_CONTRACT_PRODUCTS) as RegionalContractProduct[]
    ).map((product) => ({
      id: `regional:${corridor.id}:${product}`,
      utilityId: utilities?.home.id ?? "regional-home",
      name: `${neighbor.name}: ${REGIONAL_CONTRACT_PRODUCTS[product].name}`,
      lossYear: game.startingYear,
      nominalW,
      years: REGIONAL_CONTRACT_PRODUCTS[product].years,
      marketId: neighbor.id,
      corridorId: corridor.id,
      product,
    }));
  });
  const market: UtilityMarketType = {
    priceYear: game.startingYear,
    contractEndYear:
      game.startingYear +
      Math.ceil((duration + (game.startingMonth ?? 1) - 1) / 12),
    marketId: "",
    competitors: [],
    ...utilities,
    home: {
      id: "regional-home",
      name: "Regional grid",
      customers: 0,
      addressablePool: 0,
      demandScale: 1,
      demandShapeExponent: 1,
      energyShares: { Residential: 0, Commercial: 0, Industrial: 0 },
      annualNetworkOM: 0,
      ...utilities?.home,
      sourceInterfaceW: opening
        ? (effectiveCorridor(opening.corridorId, context)?.capacityW ?? 0)
        : (utilities?.home.sourceInterfaceW ?? 0),
      corridorId: opening?.corridorId ?? utilities?.home.corridorId ?? "",
      entitlements: opening?.purchases ?? utilities?.home.entitlements ?? [],
    },
    agreementBlocks,
  };
  if (!cacheable) return market;
  // Custom games can vary start years indefinitely; keep this cache bounded.
  if (markets.size >= 64) markets.clear();
  markets.set(key, market);
  return market;
}

/** Only the agreement subsystem uses the regional catalog; city acquisition remains separate. */
export function agreementMarketFor(
  game: GameType,
): UtilityMarketType | undefined {
  return game.regionalContracts
    ? regionalContractMarket(game)
    : utilityMarketFor(game);
}

export function regionalContractLine(game: GameType, corridorId: string) {
  return game.transmission?.lines.find(
    (line) => line.corridorId === corridorId && line.yearsToBuildLeft <= 0,
  );
}

const constructionTicks = new Map<number, number>();
/** Construction is advanced once per actual tick, never during a month-boundary preroll. */
export function regionalLineCommissionMinute(
  game: GameType,
  line: NonNullable<ReturnType<typeof regionalContractLine>>,
) {
  const scenario = getScenario(game.scenarioId, game.customScenario);
  if (
    line.minuteCreated === 0 &&
    line.constructionKgco2eTotal === undefined &&
    (scenario?.startingInterties?.includes(line.corridorId) ||
      scenario?.startingAgreements?.corridorId === line.corridorId)
  )
    return 0;
  const years = effectiveCorridor(
    line.corridorId,
    accessContextForGame(game),
  )?.yearsToBuild;
  if (years === undefined) return Infinity;
  let ticks = constructionTicks.get(years);
  if (ticks === undefined) {
    let remaining = years;
    ticks = 0;
    while (remaining > 0) {
      remaining = Math.max(0, remaining - YEARS_PER_TICK);
      ticks++;
    }
    constructionTicks.set(years, ticks);
  }
  return line.minuteCreated + ticks * TICK_MINUTES;
}

export function regionalContractAvailable(
  game: GameType,
  corridorId: string,
  validatingReceipt: boolean,
) {
  const line = regionalContractLine(game, corridorId);
  return !!(
    line &&
    line.minuteCreated <= game.date.minute &&
    (!validatingReceipt ||
      regionalLineCommissionMinute(game, line) <= game.date.minute) &&
    corridorOpenInYear(corridorId, game.date.year) &&
    (validatingReceipt || !line.paused)
  );
}

/** A buyer cannot avoid the reservation minimum by pausing its contracted line. */
export function hasMinimumPurchaseCommitment(
  game: GameType,
  corridorId: string,
): boolean {
  if (!game.regionalContracts) return false;
  const market = regionalContractMarket(game);
  if (
    market?.home.corridorId === corridorId &&
    entitlementsAt(market, market.home.id, game.date.year).some(
      (source) => source.nominalW > 0,
    )
  )
    return true;
  return !!game.transmission?.acceptedAgreements?.some(
    (receipt) =>
      (receipt.blockId === `regional:${corridorId}:takeOrPay` ||
        receipt.blockId === `regional:${corridorId}:firm`) &&
      receipt.endMinute > game.date.minute,
  );
}
