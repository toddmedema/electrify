import { reservoirCapacityAt } from "../../helpers/Hydro";
import { currentTick } from "../../helpers/GameSelectors";
import * as React from "react";
import { Typography } from "@mui/material";
import { MONTH_NAMES, MONTHS } from "../../Constants";
import { MANUAL_ENTRY } from "./ManualEntries";
import {
  formatPercent,
  formatForecastPercent,
  formatWattHours,
  formatWattHoursOfPeak,
} from "../../helpers/Format";
import {
  describeHydroStatus,
  ReservoirOutlookPoint,
} from "../../helpers/HydroOutlook";
import { FacilityOperatingType, GameType } from "../../Types";
import ManualLink from "./ManualLink";
import Stat from "./FacilityStat";
import { useOutlookWorker } from "./useOutlookWorker";
import { signature } from "./DeferredProjection";
import InteractiveSparkline from "./InteractiveSparkline";

/**
 * The year ahead only changes meaningfully when the month or the operating fleet does, so the
 * forecast is kept until one of those moves rather than re-simulated on every throttled render.
 * Refreshes run in a worker, so month rollover and the following frame both stay responsive.
 */
function useReservoirOutlook(
  game: GameType,
): ReservoirOutlookPoint[] | undefined {
  const enabled = game.facilities.some(
    (f) => f.fuel === "Hydro" && f.yearsToBuildLeft === 0,
  );
  return useOutlookWorker("hydro", enabled ? signature(game) : undefined, game);
}

/** Why a dam is producing what it is, and where its water is heading, beside the dam itself. */
export default function HydroWaterSection(props: {
  facility: FacilityOperatingType;
  game: GameType;
}): React.JSX.Element {
  const { facility, game } = props;
  const outlook = useReservoirOutlook(game);
  const now = currentTick(game);
  const capacityWh = reservoirCapacityAt(facility, game.date.minute);
  const heading = (
    <Typography component="h3" className="facilityDetailHeading">
      Water
    </Typography>
  );

  if (facility.yearsToBuildLeft > 0) {
    return (
      <section className="facilityDetailSection" aria-label="Water">
        {heading}
        <Typography variant="body2" className="facilityWaterStatus">
          <ManualLink entry={MANUAL_ENTRY.HYDROPOWER} label="reservoir">
            Reservoir
          </ManualLink>{" "}
          opens half full.
        </Typography>
      </section>
    );
  }

  const fleet =
    game.facilities.filter(
      (f) => f.fuel === "Hydro" && f.yearsToBuildLeft === 0,
    ).length > 1;
  const fraction =
    capacityWh > 0 ? (facility.reservoirWh || 0) / capacityWh : 0;
  const remaining = formatForecastPercent(
    capacityWh / facility.reservoirCapacityWh!,
  );
  const status =
    capacityWh === 0
      ? {
          lead: "Reservoir filled with sediment.",
          detail: "Water can no longer be stored.",
          tone: "bad",
        }
      : describeHydroStatus({
          fraction,
          spilling: (facility.hydroLastSpillWh || 0) > 0,
          monthNumber: game.date.monthNumber,
          latitude: game.location.lat,
          outlook,
          fleet,
        });
  const values = outlook?.map((point) => point.fraction) || [];
  const lowIndex = values.reduce(
    (low, value, index) => (value < values[low] ? index : low),
    0,
  );
  const lowPoint = outlook?.[lowIndex];
  // The combined level would contradict this dam's own Reservoir stat above, so it's only
  // shown for a lone dam
  const outlookLabels = [
    fleet ? undefined : `Now ${formatPercent(values[0])}`,
    lowIndex > 0 && lowPoint
      ? `Low ${MONTHS[lowPoint.monthNumber - 1]} ${formatForecastPercent(lowPoint.fraction)}`
      : undefined,
  ].filter(Boolean);
  // A line pressed flat against the baseline says nothing a sentence can't say better
  const emptyAllYear = values.every((value) => value <= 0.02);

  return (
    <section className="facilityDetailSection" aria-label="Water">
      {heading}
      <Typography variant="body2" className="facilityWaterStatus">
        <strong className={status.tone}>{status.lead}</strong> {status.detail}
        {capacityWh > 0 &&
          remaining !== "100%" &&
          ` Sediment has reduced storage to ${remaining} of design capacity.`}
      </Typography>
      <dl className="facilityStats">
        <Stat
          label="Reservoir"
          entry={MANUAL_ENTRY.HYDROPOWER}
          value={formatWattHoursOfPeak(facility.reservoirWh || 0, capacityWh)}
        />
        <Stat
          label="Inflow this month"
          entry={MANUAL_ENTRY.HYDROPOWER}
          value={
            now
              ? formatWattHours(
                  (facility.hydroWhPerMm || 0) * now.hydroRunoffMm,
                )
              : "—"
          }
        />
        {values.length > 2 && lowPoint && (
          <div
            className={`facilityStat facilityWaterOutlook${
              emptyAllYear ? " facilityWaterOutlookEmpty" : ""
            }`}
          >
            <Typography variant="caption" color="textSecondary" component="dt">
              <ManualLink
                entry={MANUAL_ENTRY.HYDROPOWER}
                label={
                  emptyAllYear && fleet
                    ? "reservoir forecast for all your dams, next 12 months: no refill expected"
                    : "reservoir forecast"
                }
              >
                {fleet ? "All your dams, next 12 months" : "Next 12 months"}
                {emptyAllYear && fleet && ": no refill expected"}
              </ManualLink>
            </Typography>
            <dd>
              {!emptyAllYear && (
                <InteractiveSparkline
                  className="facilityTrend"
                  captionClassName="facilityWaterOutlookLabels"
                  label={
                    fleet
                      ? "Monthly reservoir forecast for all your dams"
                      : "Monthly reservoir forecast"
                  }
                  defaultIndex={lowIndex}
                  defaultCaption={outlookLabels.map((label) => (
                    <span key={label}>{label}</span>
                  ))}
                  caption={(index) => {
                    const point = outlook![index];
                    return (
                      <>
                        <span>
                          {index === 0 ? "Now · " : ""}
                          {MONTHS[point.monthNumber - 1]} {point.year}
                        </span>{" "}
                        <span>
                          {formatForecastPercent(values[index])} full
                          {index > 0 ? " · month end" : ""}
                        </span>
                      </>
                    );
                  }}
                  values={values}
                  domain={[0, 1]}
                  width={144}
                  height={28}
                  fill
                  baseline
                  lowMarker
                  stretch
                  ariaLabel={`Reservoir forecast for the next ${values.length - 1} months: now ${formatPercent(values[0])}, lowest in ${MONTH_NAMES[lowPoint.monthNumber - 1]} at ${formatForecastPercent(lowPoint.fraction)}.`}
                />
              )}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
