import { TICK_MINUTES, YEARS_PER_TICK } from "../Constants";
import type { FacilityShoppingType, GameType, TerritoryTileId } from "../Types";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { isSoloRegionalGame } from "./SoloMapVersion";
import { facilityLoanMonths, purchaseTerms } from "./Financials";
import { facilityBuildConnectionMinute } from "./TerritoryConnections";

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

export function facilityBuildYears(
  game: GameType | undefined,
  facility: Pick<FacilityShoppingType, "yearsToBuild">,
  tileId?: TerritoryTileId,
  connectionMinute?: number,
) {
  if (game?.multiplayer?.buildingStartingGrid) return 0;
  if (!game) return facility.yearsToBuild;
  const ready =
    connectionMinute ??
    (tileId
      ? facilityBuildConnectionMinute(game, {
          tileId,
          minuteCreated: game.date.minute,
        })
      : undefined);
  const waiting =
    ready === undefined ? 0 : Math.max(0, ready - game.date.minute);
  return facility.yearsToBuild + waiting / (12 * MINUTES_PER_MONTH);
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
    loanMonths,
  );
  const buildYears = facilityBuildYears(game, facility, tileId);
  const online = estimatedFacilityOnlineDate(game, buildYears);
  const hydroSiteId =
    (tileId !== undefined || isSoloRegionalGame(game)) &&
    !game.multiplayer?.territorial
      ? facility.hydroSiteId
      : undefined;
  const key = JSON.stringify([
    tileId,
    facility.name,
    facility.gasCycle,
    facility.peakW,
    facility.peakWh,
    facility.buildCost,
    facility.annualOperatingCost,
    // The wait for a connection shrinks every tick. The online month below
    // already carries it, so the key keeps only the construction time.
    facilityBuildYears(game, facility),
    online.year,
    online.month,
    financed,
    interestRate,
    financed ? loanMonths : undefined,
    !!facility.resilience?.coldWeatherPackage,
    !!facility.resilience?.solarTrackers,
    ...(hydroSiteId ? [hydroSiteId] : []),
  ]);
  return { key, terms, online, interestRate, loanMonths };
}
