import * as React from "react";
import { FacilityOperatingType, GameType, isStorage } from "../../Types";
import {
  facilityCashBack,
  facilityPermanentlyShutdown,
  getTotalDebt,
} from "../../helpers/Financials";
import { formatWatts, formatWattHours } from "../../helpers/Format";
import { WINTERIZATION_CAPACITY_FRACTION } from "../../helpers/Hazards";
import { currentCash } from "../../helpers/GameSelectors";
import { useMoney } from "./CurrencyContext";
import DecisionImpactPreview, {
  DecisionImpactFactType,
} from "./DecisionImpactPreview";

export function FacilitySaleImpact({
  game,
  facilities,
}: {
  game: GameType;
  facilities: FacilityOperatingType[];
}) {
  const { formatMoneyConcise: money } = useMoney();
  if (!facilities.length) return null;
  const cancel = facilities[0].yearsToBuildLeft > 0;
  const cash = currentCash(game);
  const balance = getTotalDebt(facilities);
  const proceeds = facilities.reduce(
    (sum, f) => sum + facilityCashBack(f, game.date.minute),
    0,
  );
  const power = facilities.reduce((sum, f) => sum + f.peakW, 0);
  const energy = facilities.reduce(
    (sum, f) => sum + (isStorage(f) ? f.peakWh : 0),
    0,
  );
  // Charging is demand, not negative generation. Removing that load doesn't
  // guarantee that the other plants can replace the power currently supplied.
  const output = facilities.reduce(
    (sum, f) =>
      sum +
      (f.paused || facilityPermanentlyShutdown(f, game.date.minute)
        ? 0
        : Math.max(0, f.currentW)),
    0,
  );
  const facts: DecisionImpactFactType[] = [
    {
      concept: "money",
      label: "Cash after " + (cancel ? "cancellation" : "sale"),
      value: `${money(cash)} → ${money(cash + proceeds)}`,
      detail:
        (proceeds < 0
          ? `You will pay ${money(-proceeds)}.`
          : `You will receive ${money(proceeds)}.`) +
        (balance > 0
          ? ` This includes paying off ${money(balance)} in loans.`
          : ""),
    },
    {
      concept: "supply",
      label: cancel ? "Planned capacity canceled" : "Capacity removed",
      value: formatWatts(power),
      detail: cancel
        ? "Construction stops immediately."
        : output > 0
          ? `Current output is ${formatWatts(output)}. Other sources may need to cover it.`
          : "No power supplied right now.",
    },
  ];
  if (energy > 0)
    facts.push({
      concept: "storage",
      label: cancel ? "Planned storage canceled" : "Storage capacity removed",
      value: formatWattHours(energy),
    });
  return <DecisionImpactPreview facts={facts} />;
}

export function FacilityWorkImpact({
  cash,
  cost,
  capacity,
  winterizing,
}: {
  cash: number;
  cost: number;
  capacity: number;
  winterizing: boolean;
}) {
  const { formatMoneyConcise: money } = useMoney();
  const remaining = winterizing
    ? capacity * WINTERIZATION_CAPACITY_FRACTION
    : 0;
  return (
    <DecisionImpactPreview
      facts={[
        {
          concept: "money",
          label: "Cash after payment",
          value: `${money(cash)} → ${money(cash - cost)}`,
        },
        {
          concept: "supply",
          label: "Capacity during work",
          value: `${formatWatts(capacity)} → ${formatWatts(remaining)}`,
          detail: "Before weather and operating limits.",
        },
      ]}
    />
  );
}
