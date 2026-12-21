import * as React from "react";
import { Typography } from "@mui/material";
import { MONTHS } from "../../Constants";
import { BuildOutputMonth } from "./BuildOutputMonth";
import type { GeneratorDays } from "./GeneratorDayProfile";

const steady = "888888888888888888888888";
const peaks = "000000078000000009980000";
// A weather chart uses forecast capacity factors; fuel-driven plants illustrate how a player
// might dispatch them. Without player decisions there is no prediction of hourly dispatch.
const dispatch: Partial<Record<string, string>> = {
  Coal: steady,
  Nuclear: steady,
  Geothermal: steady,
  "Enhanced Geothermal": steady,
  Biomass: steady,
  "Natural Gas Steam": steady,
  "Natural Gas CC": "000002578888888888888520",
  "Natural Gas Peaker": peaks,
  Oil: peaks,
};
const dispatchBars = new Map(
  Object.entries(dispatch).map(([name, hours]) => [
    name,
    drawBars(Array.from(hours!, (hour) => Number(hour) / 9)),
  ]),
);
const pendingBars = drawBars(Array.from({ length: 24 }, () => 0));
const weatherBars = new WeakMap<GeneratorDays, React.ReactNode[]>();

function drawBars(hours: readonly number[]) {
  return hours.map((fraction, hour) => {
    const height = fraction * 27;
    return (
      <rect
        key={hour}
        x={hour * 5}
        y={27 - height}
        height={height}
        width="4"
        rx="1"
        fill="currentColor"
      />
    );
  });
}

export default React.memo(function GeneratorDay({
  name,
  defaultMonth = 0,
  days,
}: {
  name: string;
  defaultMonth?: number;
  days?: GeneratorDays;
}) {
  const inspection = React.useContext(BuildOutputMonth);
  const month = inspection?.index ?? defaultMonth;
  let series = days && weatherBars.get(days);
  if (days && !series) {
    series = days.map(drawBars);
    weatherBars.set(days, series);
  }
  const onDemand = dispatchBars.get(name);
  const caption = `${MONTHS[month]} day`;
  const detail = onDemand
    ? "illustrative dispatch"
    : name === "Hydro"
      ? "typical water inflow"
      : "typical weather output";
  return (
    <div
      className="generatorDay"
      role="img"
      aria-label={`Example output for ${name}: ${caption}, ${detail}${!days && !onDemand ? " pending" : ""}.`}
    >
      <Typography
        component="div"
        variant="caption"
        className="buildOptionOutputCaption"
        color="textSecondary"
      >
        {caption}
      </Typography>
      <svg viewBox="0 0 119 27" preserveAspectRatio="none" aria-hidden="true">
        {series?.[month] ?? onDemand ?? pendingBars}
      </svg>
      <span className="generatorDayAxis">
        <span>12am</span>
        <span>Noon</span>
        <span>12am</span>
      </span>
    </div>
  );
});
