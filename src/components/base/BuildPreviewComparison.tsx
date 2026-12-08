import {
  FUELS,
  HOURS_PER_YEAR_REAL,
  WEATHER_DEPENDENT_FUELS,
} from "../../Constants";
import { degradedLifetimeYears } from "../../helpers/Financials";
import {
  isStorage,
  type FacilityShoppingType,
  type GeneratorShoppingType,
} from "../../Types";
import type { ExpectedOutputShape } from "../../helpers/ExpectedOutput";

export function typicalCapacityFactor(
  generator: GeneratorShoppingType,
  shape?: ExpectedOutputShape,
): number {
  // Hydro generation is limited by forecast inflow, which can fall below design capacity.
  return shape?.kind === "water-inflow" ? shape.mean : generator.capacityFactor;
}

export function directEmissionsPerMWh(generator: GeneratorShoppingType) {
  return Math.round(
    1e6 * generator.btuPerWh * (FUELS[generator.fuel]?.kgCO2ePerBtu ?? 0),
  );
}

export function generatorOutputPending(
  generator: GeneratorShoppingType,
  forecastPending: boolean,
) {
  return (
    forecastPending &&
    (generator.fuel === "Hydro" ||
      WEATHER_DEPENDENT_FUELS.includes(generator.fuel))
  );
}

export function estimateGeneratorLifetime(
  generator: GeneratorShoppingType,
  dollarsPerkWh: number | undefined,
) {
  // Use the same output assumptions as the levelized cost quote.
  const outputWh =
    generator.peakW *
    degradedLifetimeYears(
      generator.lifespanYears,
      generator.annualOutputDegradation || 0,
    ) *
    HOURS_PER_YEAR_REAL *
    generator.capacityFactor;
  const profit =
    outputWh > 0 && dollarsPerkWh !== undefined
      ? outputWh * (dollarsPerkWh / 1000 - generator.lcWh)
      : undefined;
  return { outputWh, profit };
}

const preferences = {
  buildCost: "lower",
  buildTime: "lower",
  lifetimeProfit: "higher",
  lifetimeCost: "lower",
  capacityFactor: "neutral",
  directEmissions: "lower",
  dischargePower: "neutral",
  duration: "neutral",
  efficiency: "higher",
} as const;

type Metric = keyof typeof preferences;
export type BuildPreviewMarker = {
  tone: "best" | "good" | "neutral" | "bad" | "worst";
  text: string;
};
type Markers = Partial<Record<Metric, BuildPreviewMarker>>;

export type BuildPreviewComparison = {
  markers: Markers;
};

function readouts(
  facility: FacilityShoppingType,
  forecastPending: boolean,
  dollarsPerkWh: number,
  capacityFactor: (generator: GeneratorShoppingType) => number,
): Partial<Record<Metric, number>> {
  const construction = {
    buildCost: facility.buildCost,
    buildTime: Math.round(facility.yearsToBuild * 12),
  };
  if (isStorage(facility)) {
    return {
      ...construction,
      dischargePower: facility.peakW,
      duration: facility.peakWh / facility.peakW,
      efficiency: Math.round(facility.roundTripEfficiency * 100),
    };
  }
  const outputPending = generatorOutputPending(facility, forecastPending);
  return {
    ...construction,
    lifetimeProfit: outputPending
      ? undefined
      : estimateGeneratorLifetime(facility, dollarsPerkWh).profit,
    lifetimeCost: outputPending ? undefined : facility.lcWh,
    capacityFactor: outputPending ? undefined : capacityFactor(facility),
    directEmissions: directEmissionsPerMWh(facility),
  };
}

export function compareBuildPreview(
  facility: FacilityShoppingType,
  peers: FacilityShoppingType[],
  forecastPending: boolean,
  dollarsPerkWh: number,
  capacityFactor: (generator: GeneratorShoppingType) => number,
): Markers {
  const comparison: Markers = {};
  const peerReadouts = peers.map((peer) =>
    readouts(peer, forecastPending, dollarsPerkWh, capacityFactor),
  );
  const current = readouts(
    facility,
    forecastPending,
    dollarsPerkWh,
    capacityFactor,
  );

  for (const metric of Object.keys(preferences) as Metric[]) {
    const value = current[metric];
    if (value === undefined || !Number.isFinite(value)) continue;
    const values = peerReadouts
      .map((readout) => readout[metric])
      .filter(
        (peer): peer is number => peer !== undefined && Number.isFinite(peer),
      )
      .sort((a, b) => a - b);
    if (values.length < 2) continue;
    const middle = Math.floor(values.length / 2);
    const median =
      (values[Math.floor((values.length - 1) / 2)] + values[middle]) / 2;
    // Compact formatting rounds money. Keep near ties quiet at that precision.
    const tolerance =
      metric === "buildCost" ||
      metric === "lifetimeCost" ||
      metric === "lifetimeProfit"
        ? Math.abs(median) * 0.02
        : 0;
    if (Math.abs(value - median) <= tolerance) {
      comparison[metric] = { tone: "neutral", text: "Typical" };
      continue;
    }
    const direction = value < median ? "lower" : "higher";
    const preference = preferences[metric];
    if (preference !== "neutral") {
      // Best and worst are the extremes across every peer, not merely ahead of or behind the median.
      const extremes = [...values, value].sort((a, b) => a - b);
      const isBetter = preference === direction;
      const isBest =
        isBetter &&
        (preference === "lower"
          ? value === extremes[0]
          : value === extremes[extremes.length - 1]);
      const isWorst =
        !isBetter &&
        (preference === "lower"
          ? value === extremes[extremes.length - 1]
          : value === extremes[0]);
      comparison[metric] = isBest
        ? { tone: "best", text: "Best" }
        : isWorst
          ? { tone: "worst", text: "Worst" }
          : isBetter
            ? { tone: "good", text: "Better" }
            : {
                tone: "bad",
                text: metric === "lifetimeProfit" ? "Lower" : "Worse",
              };
      continue;
    }
    const [lower, higher] =
      metric === "duration" ? ["Shorter", "Longer"] : ["Lower", "Higher"];
    comparison[metric] = {
      tone: "neutral",
      text: direction === "lower" ? lower : higher,
    };
  }
  return comparison;
}

export function BuildComparisonMarker({
  marker,
}: {
  marker: BuildPreviewMarker;
}) {
  const sign = { best: "++", good: "+", bad: "−", worst: "−−", neutral: "" }[
    marker.tone
  ];
  return (
    <span className="buildComparisonMarker" data-tone={marker.tone}>
      {sign && <span aria-hidden="true">{sign} </span>}
      {marker.text}
    </span>
  );
}
