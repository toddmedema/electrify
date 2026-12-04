import type { ClockType, DateType, LocationType, SpeedType } from "../../Types";
import {
  formatClockTime,
  formatHour,
  getSunriseSunset,
} from "../../helpers/DateTime";
import { isDaylightAt } from "./DayNightRibbon";
import { speedSelectionLabel } from "./SpeedControls";
import "./GameCalendar.scss";

const dialMarks = Array.from({ length: 12 }, (_, hour) => (
  <span
    key={hour}
    className="gameClockMark"
    style={{ transform: `rotate(${hour * 30}deg)` }}
  />
));

/** Shared calendar markup keeps solo games and the couch shell on the same presentation. */
export function GameDate({
  date,
  location,
  speed,
  clockType = "analog",
  showTime,
}: {
  date: DateType;
  location: LocationType;
  speed: SpeedType;
  clockType?: ClockType;
  showTime: boolean;
}) {
  const calendar = `${date.month} ${date.year}`;
  const clockTime = formatClockTime(date);
  if (clockType === "digital") {
    return (
      <span
        className="weak gameStatusValue"
        role="group"
        aria-label="Game clock"
        data-game-minute={date.minute}
        title={`${calendar}, ${clockTime}`}
      >
        <span>
          {calendar}
          {showTime && (
            <span className="gameStatusHour" aria-hidden="true">
              , {formatHour(date)}
            </span>
          )}
        </span>
        <span className="srOnly">{clockTime}</span>
      </span>
    );
  }

  const day = isDaylightAt(date.minuteOfDay, getSunriseSunset(date, location));
  const state = `${day ? "Day" : "Night"} · ${speedSelectionLabel(speed)}`;
  return (
    <span
      className="gameAnalogClock gameStatusValue weak"
      role="group"
      aria-label="Game clock"
      data-game-minute={date.minute}
      data-clock-light={day ? "day" : "night"}
      title={`${calendar}, ${clockTime} · ${state}`}
    >
      <span className="gameClockFace" aria-hidden="true">
        {dialMarks}
        <span
          className="gameClockHourHand"
          style={{ transform: `rotate(${(date.minuteOfDay % 720) / 2}deg)` }}
        />
        <span
          className="gameClockMinuteHand"
          style={{ transform: `rotate(${(date.minuteOfDay % 60) * 6}deg)` }}
        />
      </span>
      <span className="gameClockReadout">
        <span className="gameClockDate">{calendar}</span>
        <span className="srOnly">{clockTime}</span>
        <span className="gameClockState">{state}</span>
      </span>
    </span>
  );
}

/**
 * Render the shared calendar's year progress with a matching accessible percentage.
 */
export function YearProgressBar({ date }: { date: DateType }) {
  return (
    <div
      id="yearProgressBar"
      className="gameYearProgressBar"
      role="progressbar"
      aria-label={`Year ${date.year} elapsed`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(date.percentOfYear * 100)}
    >
      <span aria-hidden="true">Year elapsed</span>
      <div className="yearProgressTrack">
        <div
          className="yearProgressFill"
          style={{ width: `${date.percentOfYear * 100}%` }}
        />
      </div>
    </div>
  );
}
