import { landmark } from "./LandmarkModel";
import { MeshBuilder } from "./MeshBuilder";
import { rgb } from "./Palette";
import type { Vec3 } from "./Types";
import { site } from "./Landmarks";
import type { Site } from "./Landmarks";

const colors = new Map(
  Object.entries({
    ivory: "fff1d6",
    stone: "c4aa8d",
    gold: "ffb629",
    brick: "ac4834",
    red: "e44732",
    steel: "74899e",
    slate: "354457",
    teal: "14998e",
    glass: "4385af",
    green: "388351",
    white: "fafafa",
    copper: "ba6b3c",
    sand: "edce96",
    black: "242733",
  }),
);
type Part =
  | [
      kind:
        | "box"
        | "hall"
        | "truss"
        | "shell"
        | "turfRoof"
        | "slope"
        | "arch"
        | "rock"
        | "oval"
        | "eaves"
        | "saddle"
        | "arcade",
      color: string,
      x: number,
      base: number,
      z: number,
      width: number,
      heightOrTopWidth: number,
      depthOrHeight: number,
    ]
  | [
      kind: "beam" | "drum",
      color: string,
      x: number,
      y: number,
      z: number,
      a: number,
      b: number,
      c: number,
      d: number,
    ]
  | [
      kind: "spire" | "dome",
      color: string,
      x: number,
      base: number,
      z: number,
      radiusOrWidth: number,
      height: number,
    ];
export type Blueprint = [
  id: string,
  city: string,
  setting: Site["setting"],
  q: number,
  r: number,
  parts: Part[],
];

// Dimensions are in hundredths of a hex. All foundations use the bottom
// elevation so stacking floors does not depend on the mesh's pivot.
function architecture(id: string, parts: Part[], offshore: boolean) {
  const body = new MeshBuilder();
  const glass = rgb("253f54");
  const signs = [-1, 1];
  const stone = rgb("b6aa93");
  const naturalBase = parts.some(([shape]) => shape === "rock");
  if (offshore && !naturalBase) body.cylinder([0, -5, 0], 31, 27, 5, stone, 9);

  for (const part of parts) {
    const [kind, tint, x, y, z, a, b, c, d] = part;
    const color = rgb(colors.get(tint) ?? tint);
    switch (kind) {
      case "box":
      case "hall":
        body.box([x, y + b / 2, z], [a, b, c], color);
        if (kind === "hall") {
          for (let h = 3; h < b - 1; h += 6)
            body.box([x, y + h, z], [a + 0.4, 2, c + 0.4], glass);
          body.box([x, y + b - 0.5, z], [a + 1, 1, c + 1], color);
        }
        break;
      case "drum":
        body.cylinder([x, y, z], a, b, c, color, d);
        break;
      case "beam":
        body.beam([x, y, z], [a, b, c], d, color, 6);
        break;
      case "dome":
        for (let i = 0; i < 6; i++) {
          const t = (i * Math.PI) / 12,
            u = ((i + 1) * Math.PI) / 12;
          body.cylinder(
            [x, y + b * Math.sin(t), z],
            a * Math.cos(t),
            i === 5 ? 0 : a * Math.cos(u),
            b * (Math.sin(u) - Math.sin(t)),
            color,
            16,
          );
        }
        break;
      case "spire":
        for (const side of signs) {
          body.triangle(
            [x - (side * a) / 2, y, z + (side * a) / 2],
            [x + (side * a) / 2, y, z + (side * a) / 2],
            [x, y + b, z],
            color,
          );
          body.triangle(
            [x + (side * a) / 2, y, z + (side * a) / 2],
            [x + (side * a) / 2, y, z - (side * a) / 2],
            [x, y + b, z],
            color,
          );
        }
        break;
      case "shell": {
        // Swept concrete roof. Fan ribs radiate from the rear spring point
        // to the curved, cantilevered edge above the glass facade.
        const heel: Vec3 = [x - a, y, z];
        const edge = (i: number): Vec3 => {
          const angle = (i * Math.PI) / 12;
          const rise = Math.sin(angle);
          return [
            x + a * (0.35 + 0.65 * rise),
            y + b * rise,
            z + c * Math.cos(angle),
          ];
        };
        for (let i = 0; i < 12; i++) {
          const left = edge(i),
            right = edge(i + 1);
          body.triangle(heel, left, right, color);
          body.triangle([x + a * 0.35, y, z], right, left, glass);
        }
        break;
      }
      case "turfRoof":
      case "slope": {
        // A signed rise selects the high side without a second orientation flag.
        const x0 = x - a / 2,
          x1 = x + a / 2,
          high = y + Math.abs(b);
        const left = b < 0 ? high : y,
          right = b < 0 ? y : high;
        const front = z + c / 2,
          back = z - c / 2;
        body.quad(
          [x0, left, front],
          [x1, right, front],
          [x1, right, back],
          [x0, left, back],
          kind === "turfRoof" ? rgb("538651") : color,
        );
        const end = b < 0 ? x0 : x1;
        for (const face of [front, back]) {
          const u = face === front ? x0 : x1,
            v = face === front ? x1 : x0;
          body.triangle([u, y, face], [v, y, face], [end, high, face], color);
        }
        const near = b < 0 ? back : front,
          far = b < 0 ? front : back;
        body.quad(
          [end, y, near],
          [end, y, far],
          [end, high, far],
          [end, high, near],
          color,
        );
        break;
      }
      case "rock":
      case "oval": {
        // A crag has an uneven skirt and a flat crown for the structure.
        const rock = kind === "rock";
        const point = (step: number, top: boolean): Vec3 => {
          const theta = (step * Math.PI) / 12;
          const scale = rock
            ? (top ? 0.44 : 1) * (0.91 + 0.09 * Math.sin(theta * 7))
            : 1;
          return [
            x + a * scale * Math.cos(theta),
            top ? y + b : y,
            z + c * scale * Math.sin(theta),
          ];
        };
        for (let j = 0; j < 24; j++) {
          const u = point(j, true),
            v = point(j + 1, true);
          body.quad(point(j + 1, false), point(j, false), u, v, color);
          body.triangle([x, y + b, z], v, u, color);
        }
        break;
      }
      case "arch": {
        // Pass-through opening with a curved soffit under a flat lintel.
        const radius = a * 0.34,
          spring = y + b - radius - 2;
        const edge = (i: number, face: number): Vec3 => [
          x - radius * Math.cos((i * Math.PI) / 12),
          spring + radius * Math.sin((i * Math.PI) / 12),
          z + (face * c) / 2,
        ];
        for (const side of signs)
          body.box(
            [x + side * a * 0.42, y + b / 2, z],
            [a * 0.16, b, c],
            color,
          );
        for (let i = 0; i < 12; i++) {
          const left = edge(i, 1),
            right = edge(i + 1, 1);
          const up = ([px, , pz]: Vec3): Vec3 => [px, y + b, pz];
          body.quad(left, right, up(right), up(left), color);
          const rearLeft = edge(i, -1),
            rearRight = edge(i + 1, -1);
          body.quad(rearRight, rearLeft, up(rearLeft), up(rearRight), color);
          body.quad(rearLeft, rearRight, right, left, color);
          body.quad(
            up(left),
            up(right),
            up(edge(i + 1, -1)),
            up(edge(i, -1)),
            color,
          );
        }
        break;
      }
      case "eaves": {
        // Swept corners, low central eaves and a tiled ridge.
        for (const side of signs) {
          const tip: Vec3 = [x + (side * a) / 2, y + b * 0.4, z + c / 2];
          const rear: Vec3 = [tip[0], tip[1], z - c / 2];
          const peak: Vec3 = [x + (side * a) / 4, y + b, z];
          if (side === 1) body.triangle(rear, peak, tip, color);
          else body.triangle(tip, peak, rear, color);
          for (const face of signs) {
            const mid: Vec3 = [x, y, z + (face * c) / 2];
            const corner = face === 1 ? tip : rear;
            const center: Vec3 = [x, y + b, z];
            if (face * side === 1) body.quad(mid, corner, peak, center, color);
            else body.quad(corner, mid, center, peak, color);
            body.beam(mid, corner, 0.7, rgb("e1ac55"));
          }
        }
        body.box([x, y + b, z], [a * 0.58, 1.6, 2], color);
        break;
      }
      case "arcade": {
        // Elliptical amphitheater. The surviving outer wall rises above the
        // inner bowl only around part of the perimeter.
        const at = (i: number, h: number, inset = 0): Vec3 => {
          const t = (Math.PI * i) / 14;
          return [
            x + (a - inset) * Math.cos(t),
            y + h,
            z + (c - inset) * Math.sin(t),
          ];
        };
        for (let j = 0; j < 28; j++) {
          const levels = j >= 15 && j <= 25 ? 4 : j === 14 || j === 26 ? 3 : 2;
          const storey = b / 4;
          body.beam(at(j, 0), at(j, levels * storey), 1.8, color);
          for (let k = 1; k <= levels; k++) {
            const top = k * storey;
            body.beam(at(j, top), at(j + 1, top), 1.35, color);
            for (let part = 0; part < 4; part++) {
              const curve = (u: number) =>
                at(j + u, top - 3 + 2 * Math.sin(u * Math.PI));
              body.beam(curve(part / 4), curve((part + 1) / 4), 0.9, color);
            }
          }
          body.quad(
            at(j + 1, 0, 3),
            at(j, 0, 3),
            at(j, levels * storey, 3),
            at(j + 1, levels * storey, 3),
            rgb("805a43"),
          );
          body.beam(
            at(j, levels * storey, 1),
            at(j + 1, levels * storey, 1),
            2,
            color,
          );
        }
        break;
      }
      case "saddle": {
        const rim = (i: number): Vec3 => {
          const t = (i * Math.PI) / 16;
          return [
            x + a * Math.cos(t),
            y + b * Math.cos(t) * Math.cos(t),
            z + c * Math.sin(t),
          ];
        };
        for (let i = 0; i < 32; i++) {
          const start = rim(i),
            end = rim(i + 1);
          body.triangle([x, y, z], end, start, color);
          body.quad(
            [end[0], y, end[2]],
            [start[0], y, start[2]],
            start,
            end,
            glass,
          );
          body.beam(start, end, 1, color);
        }
        break;
      }
      case "truss": {
        const point = (sx: number, sz: number, t: number): Vec3 => {
          const radius = (a + (b - a) * t) / 2;
          return [x + sx * radius, y + t * c, z + sz * radius];
        };
        for (const sx of signs)
          for (const sz of signs) {
            body.beam(point(sx, sz, 0), point(sx, sz, 1), 1.4, color);
            for (let level = 0; level < 4; level++) {
              const start = point(sx, sz, level / 4);
              body.beam(start, point(-sx, sz, (level + 1) / 4), 0.65, color);
              body.beam(start, point(sx, -sz, (level + 1) / 4), 0.65, color);
            }
          }
        break;
      }
    }
  }
  const mesh = body.build();
  // Reserve only the ground occupied by the building. A spire or
  // overhanging canopy should not flatten the whole hill beneath it.
  let width = 12,
    depth = 12;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    if (mesh.positions[i + 1] > 3) continue;
    width = Math.max(width, Math.abs(mesh.positions[i]) + 3);
    depth = Math.max(depth, Math.abs(mesh.positions[i + 2]) + 3);
  }
  const scaled = new MeshBuilder().merge(
    mesh,
    undefined,
    undefined,
    [0.01, 0.01, 0.01],
  );
  if (!offshore && !naturalBase)
    scaled.box([0, -0.004, 0], [width / 50, 0.011, depth / 50], rgb("d5cab3"));
  let height = 0;
  for (let i = 1; i < mesh.positions.length; i += 3)
    height = Math.max(height, mesh.positions[i]);
  return {
    ...landmark(id, height / 100, scaled),
    footprint: Math.max(width, depth) / 50,
  };
}

const lengths = new Map(
  Object.entries({
    beam: 9,
    drum: 9,
    hall: 8,
    truss: 8,
    shell: 8,
    slope: 8,
    turfRoof: 8,
    arch: 8,
    rock: 8,
    oval: 8,
    eaves: 8,
    saddle: 8,
    arcade: 8,
    box: 8,
    spire: 7,
    dome: 7,
  }),
);
function validPart(part: unknown): part is Part {
  if (!Array.isArray(part) || lengths.get(part[0]) !== part.length)
    return false;
  const [kind, tint, ...values] = part;
  return (
    typeof tint === "string" &&
    (colors.has(tint) || /^[0-9a-f]{6}$/i.test(tint)) &&
    values.every((v) => Number.isFinite(v) && Math.abs(v) <= 200) &&
    (kind !== "drum" ||
      (Number.isInteger(part[8]) && part[8] >= 3 && part[8] <= 24))
  );
}

function validBlueprint(value: unknown): value is Blueprint {
  if (!Array.isArray(value) || value.length !== 6) return false;
  const [id, city, setting, q, r, parts] = value;
  return (
    typeof id === "string" &&
    typeof city === "string" &&
    [
      "block",
      "coast",
      "upland",
      "forest",
      "plains",
      "offshore",
      "river",
      "lake",
    ].includes(setting) &&
    Number.isInteger(q) &&
    Number.isInteger(r) &&
    Array.isArray(parts) &&
    parts.length > 0 &&
    parts.every(validPart)
  );
}

export function district(data: unknown) {
  if (!Array.isArray(data) || !data.every(validBlueprint))
    throw new Error("Invalid landmark data");
  return data.map(([id, city, setting, q, r, parts]) =>
    site(
      id,
      setting,
      [q, r],
      () => architecture(id, parts, setting === "offshore"),
      city,
    ),
  );
}
