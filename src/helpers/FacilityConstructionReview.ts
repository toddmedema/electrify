import { TICK_MINUTES, YEARS_PER_TICK } from "../Constants";
import type { FacilityShoppingType, GameType, TerritoryTileId } from "../Types";
import { getDateFromMinute } from "./DateTime";
import { isSoloRegionalGame } from "./ExpansionContext";
import { facilityLoanMonths, purchaseTerms } from "./Financials";
import { facilityBuildConnectionMinute } from "./TerritoryConnections";
import { hasTerritoryNetwork } from "./TerritoryTiles";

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
) {
  return game?.multiplayer?.buildingStartingGrid ? 0 : facility.yearsToBuild;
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
  const buildYears = facilityBuildYears(game, facility);
  const online = estimatedFacilityOnlineDate(
    game,
    buildYears,
    game.multiplayer?.territorial && tileId
      ? facilityBuildConnectionMinute(game, {
          tileId,
          minuteCreated: game.date.minute,
        })
      : undefined,
  );
  const hydroSiteId =
    (tileId !== undefined || isSoloRegionalGame(game)) &&
    !game.multiplayer?.territorial &&
    !hasTerritoryNetwork(game)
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
    buildYears,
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
