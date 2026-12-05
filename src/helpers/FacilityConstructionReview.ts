import { TICK_MINUTES, YEARS_PER_TICK } from "../Constants";
import type { FacilityShoppingType, GameType, TerritoryTileId } from "../Types";
import { getDateFromMinute } from "./DateTime";
import { facilityLoanMonths, purchaseTerms } from "./Financials";

export function estimatedFacilityOnlineDate(
  game: Pick<GameType, "date" | "startingYear">,
  yearsOfWorkLeft: number,
  connectionMinute = -Infinity,
) {
  // A month-boundary pre-roll can commission a project just before its estimated month.
  return getDateFromMinute(
    Math.max(
      game.date.minute +
        Math.ceil(yearsOfWorkLeft / YEARS_PER_TICK) * TICK_MINUTES,
      connectionMinute,
    ),
    game.startingYear,
  );
}

/** Compare the terms a player approved with the quote the host can actually execute. */
export function facilityConstructionReview(
  game: GameType,
  facility: FacilityShoppingType,
  financed: boolean,
  tileId?: TerritoryTileId,
) {
  const interestRate = financed ? game.interestRate : 0;
  const loanMonths = financed ? facilityLoanMonths(facility.lifespanYears) : 0;
  const terms = purchaseTerms(
    facility.buildCost,
    financed,
    interestRate,
    0,
    loanMonths,
  );
  const online = estimatedFacilityOnlineDate(game, facility.yearsToBuild);
  const key = JSON.stringify([
    tileId,
    facility.name,
    facility.gasCycle,
    facility.peakW,
    facility.peakWh,
    facility.buildCost,
    facility.annualOperatingCost,
    facility.yearsToBuild,
    online.year,
    online.month,
    financed,
    interestRate,
    financed ? loanMonths : undefined,
    !!facility.resilience?.coldWeatherPackage,
    !!facility.resilience?.solarTrackers,
  ]);
  return { key, terms, online, interestRate, loanMonths };
}
