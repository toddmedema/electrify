import { MeshBuilder } from "./MeshBuilder";
import type { MapModel } from "./Types";

// Only ground meshes receive projected shadows. Buildings draw in the opaque
// pass so ownership borders and selection rings stay beneath the architecture.
export function landmark(
  key: string,
  height: number,
  body: MeshBuilder,
  lamps?: MeshBuilder,
): MapModel {
  return {
    key,
    height,
    footprint: 1,
    terminals: [],
    parts: [
      { mesh: body.build(), castsShadow: true },
      ...(lamps
        ? [{ mesh: lamps.build(), material: "city-window" as const }]
        : []),
    ],
  };
}
