import { adjacentMarketForCorridor } from "../data/AdjacentMarkets";
import {
  baseIntertieCorridor,
  corridorConstructionKgco2e,
  type IntertieAccessContext,
} from "../data/IntertieAccess";
import { pow } from "./Pow";

const UPGRADE_COST_ESCALATION = [1, 1.6, 2.8];
const TECHNOLOGY_CEILINGS: readonly (readonly [number, number])[] = [
  [0, 0.3e9],
  [1953, 0.7e9],
  [1965, 2e9],
  [1969, 2.4e9],
  [1985, 3.15e9],
  [2010, 6.4e9],
  [2014, 8e9],
  [2019, 12e9],
  [2050, 15e9],
];

/** Reconstruct the terms of a purchased pre-36 solo intertie and its next historical widening. */
export function legacyIntertieInvestment(
  corridorId: string,
  capacityW: number,
  year: number,
  context?: IntertieAccessContext,
) {
  const base = baseIntertieCorridor(corridorId, context);
  if (!base || !Number.isFinite(capacityW) || capacityW <= 0) return undefined;
  const constructionKgco2eTotal = corridorConstructionKgco2e(base);
  let terms = { ...base, constructionKgco2eTotal };
  const market = adjacentMarketForCorridor(corridorId);
  const ceiling = Math.min(
    TECHNOLOGY_CEILINGS.findLast(([from]) => year >= from)?.[1] ??
      TECHNOLOGY_CEILINGS[0][1],
    Math.max(market?.availableSupplyW || 0, market?.availableDemandW || 0) ||
      Infinity,
  );
  for (const escalation of UPGRADE_COST_ESCALATION) {
    const targetCapacityW = Math.round(terms.capacityW * 1.5);
    const addedW = targetCapacityW - terms.capacityW;
    const upgrade =
      base.buildCost === 0 || targetCapacityW > ceiling
        ? undefined
        : {
            targetCapacityW,
            buildCost:
              addedW * (base.buildCost / base.capacityW) * 0.5 * escalation,
            annualOperatingCost:
              terms.annualOperatingCost *
              pow(targetCapacityW / terms.capacityW, 0.3),
            yearsToBuild: base.yearsToBuild * 0.45,
            constructionKgco2eTotal:
              (constructionKgco2eTotal / base.capacityW) * addedW,
          };
    if (terms.capacityW === capacityW) return { terms, upgrade };
    if (!upgrade) return undefined;
    terms = {
      ...terms,
      capacityW: upgrade.targetCapacityW,
      buildCost: terms.buildCost + upgrade.buildCost,
      annualOperatingCost: upgrade.annualOperatingCost,
      yearsToBuild: terms.yearsToBuild + upgrade.yearsToBuild,
      constructionKgco2eTotal:
        terms.constructionKgco2eTotal + upgrade.constructionKgco2eTotal,
    };
  }
  return terms.capacityW === capacityW
    ? { terms, upgrade: undefined }
    : undefined;
}
