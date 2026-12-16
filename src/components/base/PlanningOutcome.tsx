import * as React from "react";
import { Button } from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import {
  formatForecastWatts,
  formatForecastWattHours,
} from "../../helpers/Format";
import { navigate } from "../../reducers/Card";
import { useMoney } from "./CurrencyContext";
import DecisionDialog from "./DecisionDialog";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import "./ProjectImpact.scss";

export default function PlanningOutcome({
  month,
  busy,
}: {
  month: number;
  busy: boolean;
}) {
  const dispatch = useAppDispatch();
  const { formatMoneyConcise: money } = useMoney();
  const start = useAppSelector((state) => state.game.startingYear);
  const {
    monthNumber,
    month: name,
    year,
  } = getDateFromMinute(month * MINUTES_PER_MONTH, start);
  const closed = useAppSelector(
    (state) => month < state.game.date.monthsElapsed,
  );
  const record = useAppSelector((state) =>
    closed
      ? state.game.monthlyHistory.find(
          (row) => row.month === monthNumber && row.year === year,
        )
      : undefined,
  );
  const comparison = useAppSelector((state) => state.ui.planningComparison);
  const mayOpen = useAppSelector(
    ({ game, ui }) =>
      ui.completedAdvance === month &&
      !game.multiplayer &&
      game.speed === "PAUSED" &&
      !game.scenarioChoicePause &&
      !ui.dialog?.open &&
      !ui.victory,
  );
  const [open, setOpen] = React.useState(false);
  const wasClosed = React.useRef(closed && mayOpen);
  React.useEffect(() => {
    // Never cover an interrupt or reopen automatically on a return from Events.
    if (
      !wasClosed.current &&
      closed &&
      mayOpen &&
      !busy &&
      record &&
      !hasVisibleEscapeOverlay()
    )
      setOpen(true);
    if (closed && mayOpen) wasClosed.current = true;
  }, [closed, record, busy, mayOpen]);
  if (!closed || !record) return null;
  const estimates = comparison?.month === month ? comparison : undefined;
  const unserved = Math.max(0, record.demandWh - record.supplyWh);
  const period = name + " " + year;
  const dismiss = () => setOpen(false);
  return (
    <>
      <Button
        disabled={busy}
        onClick={() => setOpen(true)}
        aria-label={`Results for ${period}`}
      >
        Results
      </Button>
      <DecisionDialog
        open={open}
        title={period + " results"}
        maxWidth="sm"
        fullWidth
        onClose={dismiss}
        actions={
          <>
            <Button
              onClick={() => {
                dismiss();
                dispatch(navigate("EVENTS"));
              }}
            >
              Events
            </Button>
            <Button variant="contained" onClick={dismiss}>
              Done
            </Button>
          </>
        }
      >
        <strong>
          {unserved > 0
            ? `${formatForecastWattHours(unserved)} of demand went unmet.`
            : "You met all demand."}
        </strong>
        {estimates?.projectName && estimates.purchasedMinute !== undefined && (
          <p>
            {estimates.projectName} · {estimates.financed ? "Loan" : "Cash"} ·
            Ordered {getDateFromMinute(estimates.purchasedMinute, start).month}{" "}
            {getDateFromMinute(estimates.purchasedMinute, start).year}
          </p>
        )}
        <div className="projectImpact planningOutcome">
          <table>
            <caption>
              {estimates
                ? "Estimates at purchase and recorded results"
                : "Recorded results"}
            </caption>
            <thead>
              <tr>
                <th scope="col">Plan</th>
                <th scope="col">Lowest reserve</th>
                <th scope="col">Unserved energy</th>
                <th scope="col">Closing cash</th>
              </tr>
            </thead>
            <tbody>
              {estimates &&
                [estimates.baseline, estimates.proposed].map((row, i) => (
                  <tr key={i}>
                    <th scope="row">
                      {i ? "With project" : "Without project"}
                    </th>
                    <td>{formatForecastWatts(row.minimumMarginW)}</td>
                    <td>{formatForecastWattHours(row.unservedWh)}</td>
                    <td>{money(row.closingCash)}</td>
                  </tr>
                ))}
              <tr>
                <th scope="row">Actual</th>
                <td>
                  {record.minimumSupplyMarginW === undefined
                    ? "—"
                    : formatForecastWatts(record.minimumSupplyMarginW)}
                </td>
                <td>{formatForecastWattHours(unserved)}</td>
                <td>{money(record.cash)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {estimates && (
          <p>
            Both estimates used the same weather and demand assumptions at your
            last purchase. Later decisions and events can change the outcome.
          </p>
        )}
      </DecisionDialog>
    </>
  );
}
