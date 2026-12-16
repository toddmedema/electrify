import { useState } from "react";
import { Button } from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import { MONTHS } from "../../Constants";
import { canAdvanceThroughMonth } from "../../LiveClock";
import { advanceThroughMonth, setPlanningMonth } from "../../reducers/UI";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { estimatedFacilityOnlineDate } from "../../helpers/FacilityConstructionReview";
import { facilityBuildConnectionMinute } from "../../helpers/TerritoryConnections";
import { selectUpcomingStoryEvents } from "../views/StoryEventSelectors";
import DecisionDialog from "./DecisionDialog";
import "./AdvanceDialog.scss";

export default function AdvanceDialog({ onClose }: { onClose: () => void }) {
  const dispatch = useAppDispatch();
  const game = useAppSelector((state) => state.game);
  const pinned = useAppSelector((state) => state.ui.planningMonth);
  const upcoming = useAppSelector(selectUpcomingStoryEvents);
  const current = game.date.monthsElapsed;
  const start = game.startingYear;
  const initialMonth =
    pinned !== undefined && canAdvanceThroughMonth(game, pinned)
      ? pinned
      : current;
  const [offset, setOffset] = useState(initialMonth % 12);
  const [year, setYear] = useState(() =>
    String(start + Math.floor(initialMonth / 12)),
  );
  const target = (Number(year) - start) * 12 + offset;
  const valid =
    /^\d{4}$/.test(year) &&
    Number.isSafeInteger(target) &&
    canAdvanceThroughMonth(game, target);
  const label = (value: number) => {
    const date = getDateFromMinute(value * MINUTES_PER_MONTH, start);
    return date.month + " " + date.year;
  };
  const shortcuts = [{ title: "Next month", value: current + 1 }];
  if (pinned !== undefined)
    shortcuts.unshift({ title: "Pinned month", value: pinned });
  const opening = game.facilities
    .filter((f) => f.yearsToBuildLeft > 0)
    .map((f) => ({
      title: f.name + " opens",
      value: estimatedFacilityOnlineDate(
        game,
        f.yearsToBuildLeft,
        facilityBuildConnectionMinute(game, f),
      ).monthsElapsed,
    }))
    .sort((a, b) => a.value - b.value)[0];
  if (opening) shortcuts.push(opening);
  const event = upcoming.find(
    (e) => e.startsMinute !== undefined && e.startsMinute > game.date.minute,
  );
  if (event?.startsMinute !== undefined)
    shortcuts.push({
      title: event.title ?? "Next event",
      value: Math.floor(event.startsMinute / MINUTES_PER_MONTH),
    });
  return (
    <DecisionDialog
      open
      title="Advance time"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="contained"
            disabled={!valid}
            onClick={() => {
              dispatch(setPlanningMonth(target));
              dispatch(advanceThroughMonth(target));
              onClose();
            }}
          >
            {valid ? "Run through " + label(target) : "Run through month"}
          </Button>
        </>
      }
    >
      <div className="advanceChoices">
        <p>
          The clock stops after the selected month. An event or decision may
          pause it sooner. This pins the selected month.
        </p>
        {shortcuts
          .filter(({ value }) => canAdvanceThroughMonth(game, value))
          .map(({ value, title }) => (
            <Button
              key={title}
              onClick={() => {
                setOffset(value % 12);
                setYear(String(start + Math.floor(value / 12)));
              }}
            >
              <span>{title}</span>
              <strong>{label(value)}</strong>
            </Button>
          ))}
        <div className="advanceDate">
          <label>
            Month
            <select
              value={offset}
              onChange={(e) => setOffset(Number(e.target.value))}
            >
              {MONTHS.map((name, i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Year
            <input
              type="number"
              value={year}
              min={game.date.year}
              max={9999}
              onChange={(e) => setYear(e.target.value)}
            />
          </label>
        </div>
        {!valid && (
          <p role="alert">
            Choose an available month from {label(current)} onward.
          </p>
        )}
      </div>
    </DecisionDialog>
  );
}
