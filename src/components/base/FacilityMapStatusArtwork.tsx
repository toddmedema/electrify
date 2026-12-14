import * as React from "react";
import type { FacilityMapStatusKind } from "./FacilityMapStatus";

const CONSTRUCTION_RING_RADIUS = 51;

type OperatingKind = Exclude<FacilityMapStatusKind, "construction" | "unknown">;

// An upward arrow; the 180 degree rotation turns it into a downward one
const ARROW_PATH = "M0-27L25-2H9V25H-9V-2H-25Z";

function glyph(kind: OperatingKind) {
  switch (kind) {
    case "paused":
      return <path d="M-20-24H-7V24H-20ZM7-24H20V24H7Z" />;
    case "producing":
      return <path fill="#2E7D32" d="M-24-6H-6V-24H6V-6H24V6H6V24H-6V6H-24Z" />;
    case "discharging":
      // Storage feeding power into the grid; generators keep the plus
      return <path fill="#2E7D32" d={ARROW_PATH} transform="rotate(180)" />;
    case "charging":
      // Storage drawing power off the grid
      return <path d={ARROW_PATH} />;
    case "idle":
      return <path fill="#C62828" d="M-25-6H25V6H-25Z" />;
  }
}

function ConstructionProgressRing({
  progress,
  monthsLeft,
}: {
  progress?: number;
  monthsLeft?: number;
}) {
  const time = monthsLeft === undefined ? "–" : `${monthsLeft}m`;
  return (
    <g strokeWidth={14}>
      <circle r={CONSTRUCTION_RING_RADIUS} fill="#fff" stroke="#bfc5cd" />
      {progress !== undefined && (
        <circle
          r={CONSTRUCTION_RING_RADIUS}
          pathLength={1}
          transform="rotate(-90)"
          fill="none"
          stroke="#000"
          strokeDasharray={`${progress} 1`}
        />
      )}
      <text
        y={1}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={time.length > 3 ? 32 : 42}
        fontWeight={750}
      >
        {time}
      </text>
    </g>
  );
}

/** Decorative map badge in a uniformly scaled 500-unit canvas. */
export default function FacilityMapStatusArtwork({
  kind,
  progress,
  monthsLeft,
}: {
  kind: FacilityMapStatusKind;
  progress?: number;
  monthsLeft?: number;
}) {
  if (kind === "unknown") return null;
  return (
    <g
      className="facilityMapStatusArtwork"
      transform="translate(424 345)"
      pointerEvents="none"
      aria-hidden="true"
      fill="#000"
      stroke="none"
    >
      {kind === "construction" ? (
        <ConstructionProgressRing progress={progress} monthsLeft={monthsLeft} />
      ) : (
        <>
          <circle r={42} fill="#FFF8E1" stroke="#000" strokeWidth={12} />
          {glyph(kind)}
          {progress !== undefined && (
            <g transform="translate(-46 48)">
              <rect
                width={92}
                height={16}
                rx={4}
                fill="#fff"
                stroke="#000"
                strokeWidth={6}
              />
              <rect
                className="facilityMapUpgradeProgressFill"
                width={92 * progress}
                height={16}
                rx={4}
              />
            </g>
          )}
        </>
      )}
    </g>
  );
}
