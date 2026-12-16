import { Button } from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { openEvidence } from "../../helpers/Evidence";
import { setPlanningMonth } from "../../reducers/UI";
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
  if (month === undefined || tutorial) return null;
  const date = getDateFromMinute(month * MINUTES_PER_MONTH, start);
  const label = date.month + " " + date.year + " · Lowest reserve";
  const name = GAME_TOOLS.find(({ id }) => id === previous)?.label;
  return (
    <div className="planningBar" role="group" aria-label="Pinned month">
      {viewing ? (
        <>
          <span>{label}</span>
          {previous && (
            <Button disabled={busy} onClick={() => onReturn(previous)}>
              Back to {name}
            </Button>
          )}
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
          {label}
        </Button>
      )}
      <Button
        disabled={busy}
        aria-label="Unpin month"
        onClick={() => dispatch(setPlanningMonth(undefined))}
      >
        Unpin
      </Button>
    </div>
  );
}
