import * as React from "react";
import { Button } from "@mui/material";
import { ReactReduxContext } from "react-redux";
import type {
  AppStateType,
  FacilityShoppingType,
  GameType,
  TerritoryId,
  TerritoryTileId,
} from "../../Types";
import ProjectImpact from "./ProjectImpact";
import { useBuildCash } from "./useBuildCash";
import "./ProjectFundingForecast.scss";

const noSubscription = () => () => undefined;

/** Comparing financing never spends cash or changes the live purchase quote. */
export default function ProjectFundingForecast({
  game,
  facility,
  territoryId,
  tileId,
  cash,
  cashDue,
  loanDue,
  liveCash = true,
}: {
  game: GameType;
  facility: FacilityShoppingType;
  territoryId?: TerritoryId;
  tileId?: TerritoryTileId;
  cash: number;
  cashDue?: number;
  loanDue?: number;
  liveCash?: boolean;
}) {
  const [loan, setLoan] = React.useState(false);
  const available = useBuildCash(cash, liveCash);
  const context = React.useContext(ReactReduxContext);
  const readMonth = () =>
    (context?.store.getState() as Partial<AppStateType> | undefined)?.ui
      ?.planningMonth;
  const planningMonth = React.useSyncExternalStore(
    context?.store.subscribe ?? noSubscription,
    readMonth,
    readMonth,
  );
  const canPayCash = cashDue !== undefined && available >= cashDue;
  const canBorrow = loanDue !== undefined && available >= loanDue;
  if (!canPayCash && !canBorrow) return null;
  const financed = canBorrow && (!canPayCash || loan);
  return (
    <div className="projectFundingForecast">
      <ProjectImpact
        key={String(canPayCash) + String(canBorrow)}
        game={game}
        facility={facility}
        territoryId={territoryId}
        tileId={tileId}
        financed={financed}
        planningMonth={planningMonth}
      >
        {canPayCash && canBorrow && (
          <div
            role="group"
            className="forecastFundingChoices"
            aria-label="Forecast payment"
          >
            <span>Preview only</span>
            <Button aria-pressed={!financed} onClick={() => setLoan(false)}>
              With cash
            </Button>
            <Button aria-pressed={financed} onClick={() => setLoan(true)}>
              With loan
            </Button>
          </div>
        )}
      </ProjectImpact>
    </div>
  );
}
