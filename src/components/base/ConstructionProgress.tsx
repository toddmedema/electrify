import * as React from "react";
import type { FacilityOperatingType } from "../../Types";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { isUpgradingAt, upgradeProgress } from "../../helpers/Hazards";

export function constructionFraction({
  yearsToBuild,
  yearsToBuildLeft,
}: {
  yearsToBuild?: number;
  yearsToBuildLeft: number;
}): number | undefined {
  if (!yearsToBuild || yearsToBuild < 0 || !Number.isFinite(yearsToBuild))
    return undefined;
  return Math.max(
    0,
    Math.min(1, (yearsToBuild - yearsToBuildLeft) / yearsToBuild),
  );
}

/** Work on an existing facility follows its own clock, independent of output and pause. */
export function facilityUpgradeWork(
  facility: FacilityOperatingType,
  minute: number,
) {
  if (facility.yearsToBuildLeft > 0) return undefined;
  const retrofit = facility.upgradeInProgress;
  if (retrofit && isUpgradingAt(facility, minute)) {
    return {
      label: "Retrofit progress",
      progress: upgradeProgress(retrofit, minute),
      monthsLeft: Math.ceil(
        (retrofit.completesMinute - minute) / MINUTES_PER_MONTH,
      ),
    };
  }
  const expansion = facility.expansionInProgress;
  if (expansion && expansion.yearsToBuildLeft > 0) {
    const progress = constructionFraction(expansion);
    if (progress !== undefined) {
      return {
        label: "Capacity upgrade progress",
        progress,
        monthsLeft: Math.ceil(expansion.yearsToBuildLeft * 12),
      };
    }
  }
}

/**
 * What a row in the facilities list says while it is still being built. Plants and interties
 * both read from here, so the two rows can never word the same state differently.
 */
export function constructionStatus(
  builtFraction: number,
  yearsToBuildLeft: number,
): { reading: string; detail: string; label: string } {
  const monthsLeft = Math.ceil(yearsToBuildLeft * 12);
  const reading = `Building ${Math.round(builtFraction * 100)}%`;
  const detail = `${monthsLeft} ${monthsLeft === 1 ? "month" : "months"} left`;
  // The two halves as one phrase, for a row's accessible name
  return { reading, detail, label: `${reading} · ${detail}` };
}

/**
 * The full-width meter along the bottom edge of a row that is being built or upgraded. It
 * anchors to the row header (see `.facilityRowHeader`), not to the text beside it. The
 * percentage is already in the status text, so this only makes it glanceable and stays hidden
 * from assistive technology. While the clock is paused the sweep over the fill stops too.
 */
export default function ConstructionProgressBar(props: {
  builtFraction: number;
  paused: boolean;
}): React.JSX.Element {
  return (
    <span
      className="constructionProgress"
      data-paused={props.paused}
      aria-hidden
    >
      <span
        className="constructionProgressFill"
        style={{ width: `${props.builtFraction * 100}%` }}
      />
    </span>
  );
}
