import type { MapMesh } from "./Types";
import { rgb } from "./Palette";

export const DRY_CANOPY = rgb("#a99560");
export const PARCHED_CANOPY = rgb("#976943");

const ashes = new WeakMap<MapMesh, MapMesh>();
const charcoal = rgb("#484649");
const ashEdge = rgb("#797d75");

/** Share the scar geometry across tiles, with remnants of their original ground color. */
export function scorchTerrainMesh(mesh: MapMesh): MapMesh {
  const cached = ashes.get(mesh);
  if (cached) return cached;
  const colors = mesh.colors.slice();
  for (let i = 0; i < colors.length; i += 3) {
    const x = mesh.positions[i];
    const z = mesh.positions[i + 2];
    const center = Math.max(0, 1 - Math.hypot(x + z * 0.19, z - 0.035) * 1.95);
    const target = center > 0.12 ? charcoal : ashEdge;
    const blend = 0.63 + 0.29 * center;
    for (let channel = 0; channel < 3; channel++)
      colors[i + channel] =
        colors[i + channel] * (1 - blend) + target[channel] * blend;
  }
  const result = { ...mesh, colors };
  ashes.set(mesh, result);
  return result;
}
