import { FacilityOperatingType, isStorage } from "../../Types";
import { AWAITING_TILE_CONNECTION } from "../../helpers/TerritoryConnections";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { facilityPermanentlyShutdown } from "../../helpers/Financials";
import {
  isUpgradingAt,
  retrofitOutputMultiplier,
  upgradeProgress,
} from "../../helpers/Hazards";
import type { TerritoryTileView } from "../../helpers/TerritoryMapState";
import { constructionFraction } from "./ConstructionProgress";
import type { FacilityConstructionStage } from "./territory-3d/Types";

export type FacilityMapStatusKind =
  | "construction"
  | "paused"
  | "producing"
  | "discharging"
  | "idle"
  | "charging"
  | "unknown";

export interface FacilityMapStatus {
  kind: FacilityMapStatusKind;
  label: string;
  progress?: number;
  monthsLeft?: number;
}

const constructionStages = [0, 1, 2, 3] as const;
export function facilityConstructionStage(
  facility: TerritoryTileView["facility"],
): FacilityConstructionStage | undefined {
  if (!facility || !(facility.yearsToBuildLeft > 0)) return undefined;
  const total = facility.yearsToBuild;
  if (total === undefined || !Number.isFinite(total) || total <= 0) return 0;
  const completed = Math.max(0, 1 - facility.yearsToBuildLeft / total);
  return constructionStages[
    Math.min(
      constructionStages.length - 1,
      Math.floor(completed * constructionStages.length),
    )
  ];
}

/** A charge level above which the display reads 100%; beyond it, charging is not reported. */
export const STORAGE_FULL_CHARGE_FRACTION = 0.99;

export function storageIsFull(facility: FacilityOperatingType): boolean {
  return (
    isStorage(facility) &&
    facility.currentWh / facility.peakWh > STORAGE_FULL_CHARGE_FRACTION
  );
}

/** Keep the existing buried route until a water site's switchgear is fitted. */
export function needsSubmergedCable({
  tile,
  facility,
}: Pick<TerritoryTileView, "tile" | "facility">): boolean {
  if (tile.city || !["lake", "ocean", "river"].includes(tile.terrain))
    return false;
  const stage = facilityConstructionStage(facility);
  return !facility || (stage !== undefined && stage < 3);
}

/** Share measured operating state between the map and the facility inspector. */
export function facilityOperatingStatus(
  facility: FacilityOperatingType,
  minute: number,
): FacilityMapStatus {
  const paused = facility.paused ? "; operation paused" : "";
  if (facility.yearsToBuildLeft > 0)
    return {
      kind: "construction",
      label:
        facility.yearsToBuildLeft === AWAITING_TILE_CONNECTION
          ? `Facility built · waiting for grid connection${paused}`
          : `Under construction${paused}`,
    };
  if (facilityPermanentlyShutdown(facility, minute))
    return { kind: "idle", label: "Permanently shut down" };
  const upgrading = isUpgradingAt(facility, minute);
  if (upgrading && retrofitOutputMultiplier(facility, minute) === 0)
    return { kind: "construction", label: `Retrofitting${paused}` };
  const retrofit = `${upgrading ? "; retrofit in progress" : ""}${facility.expansionInProgress ? "; capacity upgrade in progress" : ""}`;
  if (facility.paused)
    return { kind: "paused", label: `Operation paused${retrofit}` };
  if (facility.currentW > 0)
    return {
      // Storage delivers power to the grid; generators produce it.
      kind: isStorage(facility) ? "discharging" : "producing",
      label: `${isStorage(facility) ? "Discharging" : "Generating"}${retrofit}`,
    };
  // Past the full charge level a residual trickle of charging would display as
  // "100% charging", so the reading falls through to idle instead
  if (isStorage(facility) && facility.currentW < 0 && !storageIsFull(facility))
    return { kind: "charging", label: `Charging${retrofit}` };
  return { kind: "idle", label: `Idle${retrofit}` };
}

/** Peers disclose their construction state, but do not disclose measured operation. */
export function facilityMapStatus(
  view: TerritoryTileView,
  minute: number,
  includeConstruction = true,
): FacilityMapStatus | undefined {
  if (view.tile.city || !view.facility) return undefined;
  const facility = view.operatingFacility;
  if (facility) {
    const status = facilityOperatingStatus(facility, minute);
    if (facility.yearsToBuildLeft > 0)
      return {
        ...status,
        progress: constructionFraction(facility),
        monthsLeft:
          facility.yearsToBuildLeft === AWAITING_TILE_CONNECTION
            ? undefined
            : Math.ceil(facility.yearsToBuildLeft * 12),
      };
    if (status.kind === "construction" && facility.upgradeInProgress)
      return {
        ...status,
        progress: upgradeProgress(facility.upgradeInProgress, minute),
        monthsLeft: Math.max(
          1,
          Math.ceil(
            (facility.upgradeInProgress.completesMinute - minute) /
              MINUTES_PER_MONTH,
          ),
        ),
      };
    const expansion = facility.expansionInProgress;
    return includeConstruction && expansion
      ? {
          kind: "construction",
          label: status.label,
          progress: constructionFraction(expansion),
          monthsLeft: Math.ceil(expansion.yearsToBuildLeft * 12),
        }
      : status;
  }
  if (view.facility.yearsToBuildLeft > 0)
    return {
      kind: "construction",
      label: "Under construction",
      progress: constructionFraction(view.facility),
      monthsLeft:
        view.facility.yearsToBuildLeft === AWAITING_TILE_CONNECTION
          ? undefined
          : Math.ceil(view.facility.yearsToBuildLeft * 12),
    };
  return { kind: "unknown", label: "Operating status unavailable" };
}
