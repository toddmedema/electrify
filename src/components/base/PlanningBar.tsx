import AdvanceDialog from "./AdvanceDialog";
import PlanningOutcome from "./PlanningOutcome";
import {
  advanceThroughMonth,
  cancelMonthAdvance,
  setPlanningMonth,
} from "../../reducers/UI";
import { useState, useRef } from "react";
import { Button } from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { openEvidence } from "../../helpers/Evidence";

import { GAME_TOOLS, type GameTool } from "./GameNavigation";
import "./PlanningBar.scss";

export default function PlanningBar({
  busy,
  viewing,
  previous,
  onInspect,
  onReturn,
}: {
  busy: boolean;
  viewing: boolean;
  previous?: GameTool;
  onInspect: () => void;
  onReturn: (tool: GameTool) => void;
}) {
  const dispatch = useAppDispatch();
  const month = useAppSelector((state) => state.ui.planningMonth);
  const start = useAppSelector((state) => state.game.startingYear);
  const tutorial = useAppSelector((state) => state.game.tutorialStep >= 0);
  const current = useAppSelector((state) => state.game.date.monthsElapsed);
  const [open, setOpen] = useState(false);
  const solo = useAppSelector((state) => !state.game.multiplayer);
  const target = useAppSelector((state) => state.ui.advanceMonth);
  const paused = useAppSelector((state) => state.game.speed === "PAUSED");
  const back = useRef<HTMLButtonElement>(null);
  const name = GAME_TOOLS.find(({ id }) => id === previous)?.label;
  const returnControl = viewing && previous && (
    <Button
      ref={back}
      autoFocus={month === undefined}
      disabled={busy}
      onClick={() => onReturn(previous)}
    >
      Back to {name}
    </Button>
  );
  if (tutorial) return null;
  if (month === undefined)
    return returnControl ? (
      <div className="planningBar">{returnControl}</div>
    ) : null;
  const date = getDateFromMinute(month * MINUTES_PER_MONTH, start);
  const label = date.month + " " + date.year + " · Lowest reserve";
  const period = date.month + " " + date.year;
  const status =
    target !== undefined && paused
      ? "Paused"
      : month < current
        ? "Past"
        : month === current
          ? "Current"
          : "Forecast";
  return (
    <div className="planningBar" role="group" aria-label="Pinned month">
      {viewing ? (
        <>
          <span>
            {period} · {status}
          </span>
          {returnControl}
        </>
      ) : (
        <Button
          disabled={busy}
          aria-label={"View " + label + " in Insights"}
          onClick={() => {
            onInspect();
            dispatch(
              openEvidence({
                card: "INSIGHTS",
                layer: "SPARE_CAPACITY",
                planningMonth: month,
              }),
            );
          }}
        >
          Insights · {period} · {status}
        </Button>
      )}
      {solo && <PlanningOutcome key={month} month={month} busy={busy} />}
      {solo && target === undefined && month >= current && (
        <Button disabled={busy} onClick={() => setOpen(true)}>
          Advance
        </Button>
      )}
      {open && <AdvanceDialog onClose={() => setOpen(false)} />}
      {solo && target !== undefined && (
        <>
          {paused ? (
            <Button
              disabled={busy}
              onClick={() => dispatch(advanceThroughMonth(target))}
            >
              Resume
            </Button>
          ) : (
            <span role="status">Advancing</span>
          )}
          <Button onClick={() => dispatch(cancelMonthAdvance())}>Cancel</Button>
        </>
      )}
      {target === undefined && (
        <Button
          disabled={busy}
          aria-label="Unpin month"
          onClick={(event) => {
            const workspace = event.currentTarget.closest(".gameWorkspace");
            const target =
              back.current ??
              workspace?.querySelector<HTMLElement>(
                '.tileWorkspaceProject .gameToolTitle, .tileWorkspaceBuilding .gameToolTitle, [data-map-window-front="true"] .gameToolTitle, #insightsNav',
              );
            target?.focus({ preventScroll: true });
            dispatch(setPlanningMonth(undefined));
          }}
        >
          Unpin
        </Button>
      )}
    </div>
  );
}
