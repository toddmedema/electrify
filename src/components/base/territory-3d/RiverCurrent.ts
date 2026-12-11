import { GROUND_HEX_CORNERS } from "./Projection";

/** Interior bends used by both the river mesh and the animated current. */
export const RIVER_BENDS = [
  [-0.18, 0.11, 0.043],
  [0.135, 0.12, 0.016],
  [0.19, -0.1, 0.035],
  [-0.11, -0.13, 0.024],
] as const;

const PORT_COUNT = GROUND_HEX_CORNERS.length;
const NO_INLET = PORT_COUNT;
const VARIANT_COUNT = RIVER_BENDS.length;
const CURRENT_PHASE_PERIOD = 8;
export const TAILWATER_PROFILE = 2;
// Shift the signed bearing below zero to distinguish it from packed river routes.
export const TAILWATER_BEARING_OFFSET = 4;
const DIRECTIONS = GROUND_HEX_CORNERS.map(([x, z], edge) => {
  const [nextX, nextZ] = GROUND_HEX_CORNERS[(edge + 1) % PORT_COUNT];
  return `vec2(${(x + nextX).toFixed(8)}, ${(z + nextZ).toFixed(8)})`;
}).join(", ");
const BENDS = RIVER_BENDS.map(
  ([bend, skew]) => `vec2(${bend.toFixed(3)}, ${skew.toFixed(3)})`,
).join(", ");

/** Encode one tile's route in the available river instance channel. */
export function packRiverCurrent(
  ports: readonly number[],
  outlet: number | undefined,
  stepsToOutlet: number,
  variant: number,
  standingOutlet: boolean,
): number {
  if (!ports.length || outlet === undefined) return 0;
  const opposite = (outlet + PORT_COUNT / 2) % PORT_COUNT;
  const inlet =
    (ports.includes(opposite)
      ? opposite
      : ports.find((edge) => edge !== outlet)) ?? NO_INLET;
  const route =
    inlet +
    (PORT_COUNT + 1) *
      (outlet +
        PORT_COUNT *
          (variant + VARIANT_COUNT * (stepsToOutlet % CURRENT_PHASE_PERIOD)));
  return 1 + route * 2 + Number(standingOutlet);
}

export const RIVER_CURRENT_VERTEX = `
const vec2 riverDirections[6] = vec2[6](${DIRECTIONS});
const vec2 riverBends[4] = vec2[4](${BENDS});

vec2 spillwayCoordinates(vec2 local, float bearing) {
  vec2 downhill = vec2(sin(bearing), cos(bearing));
  return vec2(dot(local, downhill), dot(local, vec2(-downhill.y, downhill.x)));
}

// Match distance and lateral orientation on the shared channel edge. One tile
// closer to the outlet means one phase unit gained, even through a bend.
vec3 riverCoordinates(vec2 local, int code) {
  bool mouth = code % 2 == 1;
  code /= 2;
  int inlet = code % ${PORT_COUNT + 1};
  code /= ${PORT_COUNT + 1};
  int outlet = code % ${PORT_COUNT};
  code /= ${PORT_COUNT};
  int variant = code % ${VARIANT_COUNT};
  int steps = code / ${VARIANT_COUNT};
  vec2 outDir = riverDirections[outlet];
  vec2 inDir = inlet == ${NO_INLET} ? -outDir : riverDirections[inlet];
  float from = 0.5 - dot(local, inDir);
  float to = 0.5 - dot(local, outDir);
  float along = clamp(from / max(from + to, 0.001), 0.0, 1.0);
  float across = mix(dot(local, inDir.yx * vec2(1.0, -1.0)),
    dot(local, outDir.yx * vec2(-1.0, 1.0)), along);
  if (dot(inDir, outDir) < -0.99) {
    // Follow the same meander as the bank mesh on opposite ports.
    vec2 axis = riverDirections[outlet % 3];
    float pos = dot(local, axis);
    float envelope = max(0.0, 1.0 - 4.0 * pos * pos);
    vec2 bend = riverBends[variant];
    across -= envelope * envelope * (bend.x + bend.y * 3.0 * pos) *
      dot(axis, outDir);
  }
  // A negative profile stores the phase at the inlet of a lake or coast reach.
  return vec3(along - float(steps), across, mouth ? -1.0 - float(steps) : 1.0);
}
`;
