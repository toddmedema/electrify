import * as React from "react";
import type { FacilityMapStatusKind } from "./FacilityMapStatus";

// The lower center sits just below the project's ground anchor.
const constructionRing = { x: 250, y: 380, radius: 51, strokeWidth: 14 };
const operatingBadge = { x: 424, y: 345, radius: 42, strokeWidth: 12 };

type OperatingKind = Exclude<FacilityMapStatusKind, "construction" | "unknown">;

function glyph(kind: OperatingKind) {
  switch (kind) {
    case "paused":
      return <path d="M-20-24H-7V24H-20ZM7-24H20V24H7Z" />;
    case "producing":
      return <path fill="#2E7D32" d="M-24-6H-6V-24H6V-6H24V6H6V24H-6V6H-24Z" />;
    case "charging":
      return <path d="M0-27L25-2H9V25H-9V-2H-25Z" transform="rotate(180)" />;
    case "idle":
      return <path fill="#C62828" d="M-25-6H25V6H-25Z" />;
  }
}

function ConstructionProgressRing({ progress }: { progress?: number }) {
  return (
    <g fill="none" strokeWidth={constructionRing.strokeWidth}>
      <circle
        r={constructionRing.radius}
        stroke="#d7dbe1"
        strokeOpacity={0.55}
      />
      {progress !== undefined && (
        <circle
          r={constructionRing.radius}
          pathLength={1}
          transform="rotate(-90)"
          stroke="var(--warning-dot)"
          strokeDasharray={`${progress} 1`}
        />
      )}
    </g>
  );
}

/** Decorative map badge in a uniformly scaled 500-unit canvas. */
export default function FacilityMapStatusArtwork({
  kind,
  progress,
}: {
  kind: FacilityMapStatusKind;
  progress?: number;
}) {
  if (kind === "unknown") return null;
  const isConstruction = kind === "construction";
  const { x, y } = isConstruction ? constructionRing : operatingBadge;
  return (
    <g
      className="facilityMapStatusArtwork"
      transform={`translate(${x} ${y})`}
      pointerEvents="none"
      aria-hidden="true"
      fill="#000"
      stroke="none"
    >
      {isConstruction ? (
        <ConstructionProgressRing progress={progress} />
      ) : (
        <>
          <circle
            r={operatingBadge.radius}
            fill="#FFF8E1"
            stroke="#000"
            strokeWidth={operatingBadge.strokeWidth}
          />
          {glyph(kind)}
        </>
      )}
    </g>
  );
}
