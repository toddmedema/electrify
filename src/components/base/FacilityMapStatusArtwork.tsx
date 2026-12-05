import * as React from "react";
import type { FacilityMapStatusKind } from "./FacilityMapStatus";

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

function ConstructionClock({ progress }: { progress?: number }) {
  return (
    <>
      <g fill="var(--warning-dot)" stroke="#422d15" strokeWidth={6}>
        <rect x={-22} y={-88} width={44} height={25} rx={9} />
        <circle cy={8} r={67} />
        <circle r={67} />
      </g>
      <circle
        r={58}
        fill="color-mix(in srgb, var(--dialog-paper) 86%, var(--warning-fill))"
      />
      <g fill="none" strokeWidth={10}>
        <circle
          r={49}
          stroke="color-mix(in srgb, var(--font-color-primary) 25%, transparent)"
          strokeDasharray={progress === undefined ? "7 8.4" : undefined}
        />
        {progress !== undefined && progress > 0 && (
          <circle
            r={49}
            pathLength={1}
            transform="rotate(-90)"
            stroke="var(--warning-icon)"
            strokeDasharray={`${progress} 1`}
          />
        )}
        <path
          d="M0 0V-31"
          transform={`rotate(${progress === undefined ? 45 : progress * 360})`}
          stroke="var(--font-color-primary)"
          strokeLinecap="round"
        />
      </g>
      <circle r={8} fill="var(--font-color-primary)" />
    </>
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
  return (
    <g
      className="facilityMapStatusArtwork"
      transform={
        kind === "construction" ? "translate(250 145)" : "translate(424 345)"
      }
      pointerEvents="none"
      aria-hidden="true"
      fill="#000"
      stroke="none"
    >
      {kind === "construction" ? (
        <ConstructionClock progress={progress} />
      ) : (
        <>
          <circle r={42} fill="#FFF8E1" stroke="#000" strokeWidth={12} />
          {glyph(kind)}
        </>
      )}
    </g>
  );
}
