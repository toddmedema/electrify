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
      kind: "box" | "hall" | "truss" | "shell",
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
  if (offshore) body.cylinder([0, -5, 0], 31, 27, 5, stone, 9);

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
  if (!offshore)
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
