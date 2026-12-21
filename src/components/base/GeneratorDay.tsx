import * as React from "react";
import type { FACILITY_FUELS } from "../../data/FacilityFuels";

type GeneratorName = {
  [
    K in keyof typeof FACILITY_FUELS
  ]: (typeof FACILITY_FUELS)[K] extends undefined ? never : K;
}[keyof typeof FACILITY_FUELS];

// Illustrations, not site forecasts. Each digit is one hour, midnight first,
// on the same scale from idle (0) to full power (9).
const steady = {
  hours: "888888888888888888888888",
  pattern: "steady through the day and night",
};
const peaks = {
  hours: "000000078000000009980000",
  pattern: "short morning and evening peaks",
};
const days = {
  Coal: steady,
  Nuclear: steady,
  Geothermal: steady,
  "Enhanced Geothermal": steady,
  Biomass: steady,
  "Natural Gas Steam": steady,
  "Natural Gas CC": {
    hours: "000002578888888888888520",
    pattern: "runs from morning through evening",
  },
  "Natural Gas Peaker": peaks,
  Oil: peaks,
  Hydro: {
    hours: "111111467532222248986321",
    pattern: "releases more water at morning and evening peaks",
  },
  Solar: {
    hours: "000000124678987642100000",
    pattern: "peaks at noon, off at night",
  },
  Wind: {
    hours: "234677532110012468753322",
    pattern: "wind drops near noon and picks up in the evening",
  },
  "Offshore Wind": {
    hours: "567888765544456788876655",
    pattern: "strong winds with a midday dip",
  },
  "Airborne Wind": {
    hours: "566666555444455666665555",
    pattern: "fairly steady winds with a midday dip",
  },
} satisfies Record<GeneratorName, { hours: string; pattern: string }>;

export default function GeneratorDay({ name }: { name: string }) {
  if (!Object.prototype.hasOwnProperty.call(days, name)) return null;
  const { hours, pattern } = days[name as GeneratorName];
  return (
    <span
      className="generatorDay"
      role="img"
      aria-label={`Example output for ${name}: ${pattern}.`}
    >
      Example output
      <svg viewBox="0 0 119 27" preserveAspectRatio="none" aria-hidden="true">
        {Array.from(hours, (digit, hour) => {
          const height = Number(digit) * 3;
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
        })}
      </svg>
      <span className="generatorDayAxis">
        <span>12am</span>
        <span>Noon</span>
        <span>12am</span>
      </span>
    </span>
  );
}
