import { trackerGlassColor } from "./HighQualityStructureDetails";
import { MeshBuilder } from "./MeshBuilder";
import { PALETTE as P, rgb } from "./Palette";
import { STRUCTURE_FINISH, type StructureFinish } from "./StructureFinishes";
import { surfaceClearance, surfaceHeight } from "./SurfaceHeight";
import type {
  ContactFootprint,
  FacilitySize,
  MapMesh,
  MapModel,
  ModelPart,
  RGB,
  Vec3,
} from "./Types";

export const shatteredBacking = rgb("#192b38");
export const fracturedGlass = rgb("#8bbbd7");

const sections = new Map<string, MapMesh>();
// Articulated rows follow the local grade along Z. All sections rotate through
// the same angle across X, so both edges stay joined at every bearing.
const sectionHalfWidth = 0.047;
// Run the axles diagonally across the relief, keeping the glass edges east-west.
const trackerSkew = 0.285;
const trackerOffset = 0.056;
// Transform the ground once into row coordinates for rectangular clearance queries.
const trackerGrounds = new WeakMap<MapModel, MapModel>();
function trackerGround(terrain: MapModel) {
  const cached = trackerGrounds.get(terrain);
  if (cached) return cached;
  const ground = {
    ...terrain,
    parts: terrain.parts.map((part) => {
      const positions = part.mesh.positions.slice();
      for (let i = 0; i < positions.length; i += 3)
        positions[i] -= trackerSkew * positions[i + 2];
      return { ...part, mesh: { ...part.mesh, positions } };
    }),
  };
  trackerGrounds.set(terrain, ground);
  return ground;
}
// Cover the entire sweep, including the bottom edge of the frame.
const sweptRadius = Math.hypot(sectionHalfWidth, 0.008);
function trackerProfile(
  terrain: MapModel,
  x: number,
  length: number,
  count: number,
) {
  const step = length / count;
  const z = (i: number) => i * step - length / 2 + trackerOffset;
  const samples = Array.from({ length: count + 1 }, (_, i) =>
    surfaceClearance(terrain, x, z(i), sweptRadius, 0.001),
  );
  // Ease sharp changes of grade, then lift only the bearings beside a crest.
  const curve = samples.map(
    (h, i) => ((samples[i - 1] ?? h) + 2 * h + (samples[i + 1] ?? h)) / 4,
  );
  const lift = curve.map(() => 0);
  for (let i = 0; i < count; i++) {
    const grade = (curve[i + 1] - curve[i]) / step;
    const required = surfaceClearance(
      terrain,
      x,
      z(i + 0.5),
      sweptRadius,
      step / 2,
      0,
      grade,
    );
    const gap = required - (curve[i] + curve[i + 1]) / 2;
    lift[i] = Math.max(lift[i], gap);
    lift[i + 1] = Math.max(lift[i + 1], gap);
  }
  const profile = curve.map((h, i) => h + lift[i] + sweptRadius + 0.005);
  // Keep the backs of the rows visible from the fixed map camera.
  for (let i = count - 1; i >= 0; i--)
    profile[i] = Math.max(profile[i], profile[i + 1] - 0.95 * step);
  return profile;
}

function trackerSection(
  length: number,
  high: boolean,
  stow?: { grade: number; broken: boolean },
) {
  const panel = new MeshBuilder();
  const angle = stow ? Math.PI / 3 : 0;
  const { grade = 0, broken = false } = stow ?? {};
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const point = (x: number, y: number, z: number): Vec3 => [
    x * c - y * s + (stow ? trackerSkew * z : 0),
    x * s + y * c + grade * z,
    z,
  ];
  const w = sectionHalfWidth,
    d = length / 2;
  // Only the two long rails are exposed between neighboring sections.
  if (high) {
    for (const side of [-1, 1]) {
      const x = side * w,
        end = side * d;
      panel.quad(
        point(x, 0, end),
        point(x, -0.008, end),
        point(x, -0.008, -end),
        point(x, 0, -end),
        P.steelShade,
      );
    }
    panel.quad(
      point(-w, -0.008, -d),
      point(w, -0.008, -d),
      point(w, -0.008, d),
      point(-w, -0.008, d),
      P.steelShade,
    );
  }
  // Tile the front face without a second coplanar backing beneath the glass.
  const face = (
    left: number,
    right: number,
    back: number,
    front: number,
    color: RGB,
    finish?: StructureFinish,
  ) =>
    panel.withFinish(finish, (m) =>
      m.quad(
        point(left, 0, back),
        point(left, 0, front),
        point(right, 0, front),
        point(right, 0, back),
        color,
      ),
    );
  if (!high) {
    face(-w, w, -d, -d + 0.003, P.steel);
    face(-w, w, -d + 0.003, d, broken ? shatteredBacking : P.solar);
  } else {
    face(-w, -w + 0.002, -d, d, P.steel);
    face(w - 0.002, w, -d, d, P.steel);
    face(-w + 0.002, w - 0.002, -d, -d + 0.003, P.steel);
    face(-0.001, 0.001, -d + 0.003, d, P.steel);
    for (const side of [-1, 1]) {
      const left = side < 0 ? -w + 0.002 : 0.001,
        right = side < 0 ? -0.001 : w - 0.002;
      const glass = broken ? shatteredBacking : trackerGlassColor(side + 1);
      face(
        left,
        right,
        -d + 0.003,
        d,
        glass,
        broken ? undefined : STRUCTURE_FINISH.glass,
      );
    }
  }
  if (broken)
    panel.triangle(
      point(-w, 0.002, -d),
      point(0, 0.005, d / 2),
      point(w, 0.002, -d / 2),
      fracturedGlass,
    );
  return panel.build();
}

export function fittedTrackers(
  body: MeshBuilder,
  parts: ModelPart[],
  terrain: MapModel,
  size: FacilitySize,
  rows: readonly number[],
  damaged: boolean,
  high: boolean,
): ContactFootprint {
  // Leave room for the central feeder and the diagonal tile edges.
  const width = { small: 0.26, medium: 0.5, large: 0.54 }[size];
  const count = 2 * Math.ceil(width / 0.15),
    step = width / count;
  const key = `section:${size}:${high}`;
  const mesh = sections.get(key) ?? trackerSection(step, high);
  const ground = trackerGround(terrain);
  sections.set(key, mesh);
  // One mesh per site. Vertices rotate about the origin before the shader
  // adds the local axle height. The profile stays in a static GPU buffer.
  const panels = new MeshBuilder();
  const axes: number[] = [];
  for (const [row, x] of rows.entries()) {
    const profile = trackerProfile(ground, x, width, count);
    for (let i = 0; i < count; i++) {
      const z = (i + 0.5) * step - width / 2 + trackerOffset;
      const y = (profile[i] + profile[i + 1]) / 2;
      const grade = (profile[i + 1] - profile[i]) / step;
      if (damaged)
        body.merge(
          trackerSection(step, high, {
            grade,
            broken: row % 2 === 1 && i === count / 2,
          }),
          [x + trackerSkew * z, y, z],
        );
      else {
        panels.merge(mesh, [0, 0, z]);
        for (let j = 2; j < mesh.positions.length; j += 3)
          axes.push(x, y + grade * mesh.positions[j], grade);
      }
      if (i % 2 === 0) {
        const bearingZ = z + step / 2,
          top = profile[i + 1] - (high ? 0.008 : 0);
        const bearingX = x + trackerSkew * bearingZ;
        const base = surfaceHeight(terrain, bearingX, bearingZ) - 0.009;
        if (!high)
          body.quad(
            [bearingX - 0.006, base, bearingZ],
            [bearingX + 0.006, base, bearingZ],
            [bearingX + 0.006, top, bearingZ],
            [bearingX - 0.006, top, bearingZ],
            P.steelShade,
          );
        else
          body.box(
            [bearingX, (base + top) / 2, bearingZ],
            [0.012, top - base, 0.012],
            P.steelShade,
          );
      }
    }
  }
  if (!damaged)
    parts.push({
      mesh: { ...panels.build(), trackerAxes: new Float32Array(axes) },
      trackerSkew,
      motion: "tracker",
      castsShadow: true,
    });
  return {
    x: 0,
    z: trackerOffset,
    rowCenters: rows.map((x) => x + trackerSkew * trackerOffset),
    skew: trackerSkew,
    halfWidth: 0.065,
    halfDepth: width / 2,
  };
}
