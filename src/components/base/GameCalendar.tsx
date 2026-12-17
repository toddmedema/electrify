import { Tooltip } from "./ThemedTooltip";
import type { ClockType, DateType, LocationType } from "../../Types";
import { formatClockTime, getSunriseSunset } from "../../helpers/DateTime";
import { isDaylightAt } from "./DayNightRibbon";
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
  clockType = "analog",
}: {
  date: DateType;
  location: LocationType;
  clockType?: ClockType | "compact";
}) {
  const calendar = `${date.month} ${date.year}`;
  const clockTime = formatClockTime(date);
  const tooltip = `${calendar}, ${clockTime}`;
  if (clockType !== "analog") {
    const compact = clockType === "compact";
    const hour = Math.floor(date.minuteOfDay / 60);
    const compactTime = `${hour % 12 || 12}${hour < 12 ? "am" : "pm"}`;
    return (
      <Tooltip title={tooltip} describeChild>
        <span
          className={`${compact ? "gameCompactClock" : "gameDigitalClock"} gameStatusValue weak`}
          role="group"
          aria-label="Game clock"
          data-game-minute={date.minute}
        >
          {compact ? (
            `${date.month}'${String(date.year).slice(-2).padStart(2, "0")} ${compactTime}`
          ) : (
            <>
              {calendar}, <span className="gameDigitalTime">{clockTime}</span>
            </>
          )}
        </span>
      </Tooltip>
    );
  }

  // Keep elapsed revolutions across midnight, but honor the displayed time in
  // imported saves with synthetic clocks.
  const clockMinutes = Math.floor(date.minute / 1440) * 1440 + date.minuteOfDay;
  const day = isDaylightAt(date.minuteOfDay, getSunriseSunset(date, location));
  return (
    <Tooltip title={tooltip} describeChild>
      <span
        className="gameAnalogClock gameStatusValue weak"
        role="group"
        aria-label="Game clock"
        data-game-minute={date.minute}
        data-clock-light={day ? "day" : "night"}
      >
        <span className="gameClockFace" aria-hidden="true">
          {dialMarks}
          <span
            className="gameClockHourHand"
            style={{ transform: `rotate(${clockMinutes / 2}deg)` }}
          />
          <span
            className="gameClockMinuteHand"
            style={{ transform: `rotate(${clockMinutes * 6}deg)` }}
          />
        </span>
        <span className="gameClockReadout">
          <span className="gameClockDate">{calendar}</span>
          <span className="srOnly">{clockTime}</span>
        </span>
      </span>
    </Tooltip>
  );
}

const MONTHS_PER_YEAR = 12;

/**
 * Render the shared calendar's year progress with a matching accessible percentage.
 * The month hash marks are decorative: they carve the bar into months, while the
 * progressbar semantics above keep carrying the value.
 */
export function YearProgressBar({ date }: { date: DateType }) {
  const elapsed = `${date.percentOfYear * 100}%`;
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
      <div className="yearProgressFill" style={{ width: elapsed }} />
      <span
        className="yearProgressTicks"
        style={{ "--elapsed": elapsed } as React.CSSProperties}
        data-month-marks={MONTHS_PER_YEAR}
        aria-hidden="true"
      />
    </div>
  );
}
