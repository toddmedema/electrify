import { usableStorageWh } from "../../helpers/Financials";
import { facilityReservoirLevel } from "../../helpers/TerritoryMapState";
import * as React from "react";
import { Avatar, ListItemAvatar } from "@mui/material";
import { ArrowUpIcon } from "@phosphor-icons/react/dist/csr/ArrowUp";
import { MinusIcon } from "@phosphor-icons/react/dist/csr/Minus";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { chartPalette, facilityColor } from "../../Theme";
import { FacilityOperatingType, isStorage } from "../../Types";
import { facilityIconSrc } from "../../helpers/FacilityIcon";
import { formatWattHoursOfPeak } from "../../helpers/SummaryFormat";
import AppIcon from "./AppIcon";
import ConceptIcon from "./ConceptIcon";

// The one-glance answer to "what is this thing doing right now", so the fleet can be read down
// the left edge without parsing any of the numbers next to it.
export type FacilityActivityType =
  | "BUILDING"
  | "UPGRADING"
  | "PAUSED"
  | "IDLE"
  | "RUNNING"
  | "CHARGING"
  | "DISCHARGING";

function activityIcon(activity: FacilityActivityType, color: string) {
  const style = { color };
  switch (activity) {
    case "BUILDING":
    case "UPGRADING":
      return <ConceptIcon concept="construction" style={style} />;
    case "PAUSED":
      return <ConceptIcon concept="pause" style={style} />;
    case "IDLE":
      return (
        <AppIcon
          glyph={MinusIcon}
          weight="bold"
          style={{ color: "var(--delta-bad)" }}
        />
      );
    case "CHARGING":
      return <AppIcon glyph={ArrowUpIcon} weight="bold" style={style} />;
    case "DISCHARGING":
    case "RUNNING":
      return (
        <AppIcon
          glyph={PlusIcon}
          weight="bold"
          style={{ color: "var(--delta-good)" }}
        />
      );
    default:
      return <ConceptIcon concept="supply" style={style} />;
  }
}

export function facilityStoredFraction(
  facility: FacilityOperatingType,
  minute: number,
) {
  if (isStorage(facility))
    return facility.currentWh / usableStorageWh(facility, minute);
  return facilityReservoirLevel(facility, minute) ?? null;
}

export default function FacilityRowIcon({
  facility,
  minute,
  activity,
  activityLabel,
  dimmed,
}: {
  facility: FacilityOperatingType;
  minute: number;
  activity: FacilityActivityType;
  activityLabel?: string;
  dimmed?: boolean;
}) {
  const accent = facilityColor(facility.fuel);
  const storage = isStorage(facility) ? facility : undefined;
  const capacityFraction =
    facility.yearsToBuildLeft > 0
      ? null
      : facilityStoredFraction(facility, minute);
  const percent =
    capacityFraction === null
      ? 0
      : Math.max(0, Math.min(1, capacityFraction)) * 100;
  // Keep whole percentages unless rounding would announce an incomplete charge as full.
  const meterValue =
    percent < 100 && Math.round(percent) === 100
      ? percent
      : Math.round(percent);
  return (
    <ListItemAvatar
      className="facilityRowIcon"
      sx={
        dimmed
          ? { opacity: (theme) => theme.palette.action.disabledOpacity }
          : undefined
      }
    >
      <div>
        <Avatar
          className={activity === "IDLE" ? "facilityIconIdle" : ""}
          alt={activityLabel ? facility.name : ""}
          src={facilityIconSrc(facility)}
        />
        {capacityFraction !== null && (
          <div
            className="capacityProgressBar"
            role={storage ? "meter" : undefined}
            aria-label={storage ? "Stored energy" : undefined}
            aria-valuemin={storage ? 0 : undefined}
            aria-valuemax={storage ? 100 : undefined}
            aria-valuenow={storage ? meterValue : undefined}
            aria-valuetext={
              storage
                ? formatWattHoursOfPeak(
                    storage.currentWh,
                    usableStorageWh(storage, minute),
                  )
                : undefined
            }
            aria-hidden={storage ? undefined : true}
          >
            <div
              className="capacityProgressBarFill"
              style={{
                transform: `scaleY(${capacityFraction})`,
                backgroundColor: storage ? chartPalette().storage : undefined,
              }}
            />
          </div>
        )}
        <div
          className="facilityActivity"
          role={activityLabel ? "img" : undefined}
          aria-label={activityLabel && `${facility.name} ${activityLabel}`}
          aria-hidden={activityLabel ? undefined : true}
        >
          {activityIcon(activity, accent)}
        </div>
      </div>
    </ListItemAvatar>
  );
}
