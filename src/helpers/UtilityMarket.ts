import { municipalMarket } from "./MunicipalUtilities";
import type {
  GameType,
  ScenarioType,
  UtilityAreaType,
  UtilityCompetitorType,
  UtilityEntitlementType,
  UtilityId,
  UtilityMarketType,
} from "../Types";
import { CUSTOM_SCENARIO_ID, getScenario } from "../data/Scenarios";

/**
 * A scenario declares its neighboring utilities and contracts as data. Every acquisition,
 * contract and agreement rule reads them through this module, so no scenario is special-cased.
 */
export function scenarioUtilityMarket(
  scenario: Pick<ScenarioType, "utilityMarket"> | undefined,
): UtilityMarketType | undefined {
  return scenario?.utilityMarket;
}

/** A mod's snapshot carries the market it inherited; other custom games have none. */
export function utilityMarketFor(
  game: Pick<GameType, "scenarioId" | "customScenario">,
): UtilityMarketType | undefined {
  if (game.customScenario)
    return game.scenarioId === game.customScenario.id
      ? game.customScenario.utilityMarket
      : undefined;
  return game.scenarioId === CUSTOM_SCENARIO_ID
    ? undefined
    : getScenario(game.scenarioId)?.utilityMarket;
}

/** Published saves without regional agreements retain their original closed market. */
export function legacyAgreementMarketFor(
  game: Pick<GameType, "scenarioId" | "customScenario" | "regionalContracts">,
) {
  return game.regionalContracts ? undefined : utilityMarketFor(game);
}

/** Purchasing a distributor does not replace a run's transmission market. */
export function acquisitionMarketFor(
  game: Parameters<typeof municipalMarket>[0],
) {
  return utilityMarketFor(game) ?? municipalMarket(game);
}

export const hasUtilityMarket = (
  game: Pick<GameType, "scenarioId" | "customScenario">,
) => !!utilityMarketFor(game);

export function marketUtilities(
  market: UtilityMarketType,
): readonly UtilityAreaType[] {
  return [market.home, ...market.competitors];
}

export function marketUtility(
  market: UtilityMarketType | undefined,
  id: unknown,
): UtilityAreaType | undefined {
  return market && typeof id === "string"
    ? marketUtilities(market).find((utility) => utility.id === id)
    : undefined;
}

export function marketCompetitor(
  market: UtilityMarketType | undefined,
  id: unknown,
): UtilityCompetitorType | undefined {
  return typeof id === "string"
    ? market?.competitors.find((competitor) => competitor.id === id)
    : undefined;
}

/** The competitor whose opening fleet includes this asset, bought or not. */
export function assetSeller(
  market: UtilityMarketType | undefined,
  assetId: string | undefined,
): UtilityCompetitorType | undefined {
  return assetId === undefined
    ? undefined
    : market?.competitors.find((competitor) =>
        competitor.facilities.some((asset) => asset.assetId === assetId),
      );
}

/** A contract reduced to nothing ends at its reduction; others run to the market's end. */
export function entitlementEndYear(
  market: Pick<UtilityMarketType, "contractEndYear">,
  source: UtilityEntitlementType,
) {
  return Math.min(
    market.contractEndYear,
    source.endYear ?? Infinity,
    source.reducedNominalW === 0
      ? (source.reductionYear ?? Infinity)
      : Infinity,
  );
}

export function entitlementCapacityAt(
  market: Pick<UtilityMarketType, "contractEndYear">,
  source: UtilityEntitlementType,
  year: number,
) {
  if (year >= entitlementEndYear(market, source)) return 0;
  return source.reductionYear !== undefined && year >= source.reductionYear
    ? (source.reducedNominalW ?? source.nominalW)
    : source.nominalW;
}

/** Dates own caps, so a late acquisition cannot restart a seller's expired supply. */
export function entitlementsAt(
  market: UtilityMarketType,
  utilityId: UtilityId,
  year: number,
): UtilityEntitlementType[] {
  if (year >= market.contractEndYear) return [];
  return (marketUtility(market, utilityId)?.entitlements ?? [])
    .filter((source) => !source.balancing)
    .map((source) => ({
      ...source,
      nominalW: entitlementCapacityAt(market, source, year),
    }));
}

/** Routine maintenance and renewal in price-year dollars; callers index them to inflation. */
export function networkAnnualOM(
  market: UtilityMarketType,
  utilities: readonly UtilityId[],
  customers: number,
): number {
  const owned = utilities.flatMap((id) => {
    const utility = marketUtility(market, id);
    return utility ? [utility] : [];
  });
  const base = owned.reduce((sum, utility) => sum + utility.annualNetworkOM, 0);
  const accounts = owned.reduce((sum, utility) => sum + utility.customers, 0);
  // The inherited network remains in service when customers leave. Growth adds operating work.
  return accounts > 0 ? base * Math.max(1, customers / accounts) : 0;
}

/** The utility whose inherited contract interface uses this corridor. */
export function inheritedUtilityForCorridor(
  market: UtilityMarketType | undefined,
  corridorId: string,
): UtilityId | undefined {
  return market
    ? marketUtilities(market).find(
        (utility) => utility.corridorId === corridorId,
      )?.id
    : undefined;
}

/** Ownership survives independently of the physical connection's current readings. */
export function ownedUtilityConnection(
  game: Pick<
    GameType,
    "utilityExpansion" | "scenarioId" | "customScenario" | "regionalContracts"
  >,
  corridorId: string,
): boolean {
  const market = legacyAgreementMarketFor(game);
  const target = market?.competitors.find(
    (competitor) => competitor.tieCorridorId === corridorId,
  );
  return (
    !!target &&
    !!game.utilityExpansion?.acquisitions.some(
      (receipt) => receipt.targetId === target.id,
    )
  );
}

/** A mod keeps its base market's opening so the dated seller portfolios stay consistent. */
export function utilityMarketFixedSetup(
  scenario: Pick<
    ScenarioType,
    "startingYear" | "durationMonths" | "utilityMarket"
  >,
) {
  const market = scenario.utilityMarket;
  return market
    ? {
        startingYear: scenario.startingYear,
        durationMonths: scenario.durationMonths,
        startingCustomers: market.home.customers,
        startingDemandScale: market.home.demandScale,
      }
    : undefined;
}

function sameDefinition(value: unknown, expected: unknown): boolean {
  if (value === expected) return true;
  if (
    !value ||
    !expected ||
    typeof value !== "object" ||
    typeof expected !== "object" ||
    Array.isArray(value) !== Array.isArray(expected)
  )
    return false;
  const actual = value as Record<string, unknown>;
  const reference = expected as Record<string, unknown>;
  return (
    Object.keys(actual).length === Object.keys(reference).length &&
    Object.keys(reference).every((key) =>
      sameDefinition(actual[key], reference[key]),
    )
  );
}

/**
 * A mod based on a market scenario carries that market unchanged, with the opening, location and
 * fleet its dated portfolios were written for, and keeps the interties its inherited contracts
 * deliver through. A mod of any other base carries no market.
 */
export function validInheritedUtilityMarket(
  base: ScenarioType | undefined,
  parameters: Record<string, unknown>,
  scenario?: Pick<
    ScenarioType,
    | "startingAgreements"
    | "utilityMarket"
    | "location"
    | "locationId"
    | "facilities"
    | "intertiesEnabled"
    | "demandShapeExponent"
  >,
): boolean {
  const fixed = base && utilityMarketFixedSetup(base);
  if (
    scenario?.startingAgreements &&
    !sameDefinition(scenario.startingAgreements, base?.startingAgreements)
  )
    return false;
  if (!fixed) return scenario?.utilityMarket === undefined;
  // Published mods store the complete market, including notice copy. Reconstruct the
  // previous wording from trusted data only, and compare the entire snapshot as usual.
  const expectedMarket =
    !scenario?.startingAgreements &&
    base.startingAgreements &&
    base.utilityMarket?.notices
      ? {
          ...base.utilityMarket,
          notices: base.utilityMarket.notices.map((notice) => ({
            ...notice,
            text: notice.text.replace(/\bagreement\b/g, "trade"),
          })),
        }
      : base.utilityMarket;
  return (
    Object.entries(fixed).every(
      ([key, expected]) => parameters[key] === expected,
    ) &&
    (!scenario ||
      (sameDefinition(scenario.utilityMarket, expectedMarket) &&
        scenario.intertiesEnabled !== false &&
        scenario.demandShapeExponent === base.demandShapeExponent &&
        scenario.locationId === base.locationId &&
        sameDefinition(scenario.location, base.location) &&
        sameDefinition(scenario.facilities, base.facilities)))
  );
}
