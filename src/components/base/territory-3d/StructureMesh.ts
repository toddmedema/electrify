import type { CitySizeType } from "../../../Types";
import { MeshBuilder } from "./MeshBuilder";
import { DEFAULT_FLOW_AMPLITUDE } from "./MotionClock";
import { PALETTE as P } from "./Palette";
import type { MapModel, ModelPart, RGB, StructureKind, Vec3 } from "./Types";

/** A closed roof prism, rather than a screen-facing roof silhouette. */
export function gable(
  mesh: MeshBuilder,
  [x, y, z]: Vec3,
  [width, rise, depth]: Vec3,
  eave: RGB,
  ridge = eave,
): void {
  const left = x - width / 2,
    right = x + width / 2,
    back = z - depth / 2,
    front = z + depth / 2;
  mesh
    .triangle(
      [left, y, front],
      [right, y, front],
      [x, y + rise, front],
      eave,
      eave,
      ridge,
    )
    .triangle(
      [right, y, back],
      [left, y, back],
      [x, y + rise, back],
      eave,
      eave,
      ridge,
    )
    .quad(
      [left, y, back],
      [left, y, front],
      [x, y + rise, front],
      [x, y + rise, back],
      eave,
      eave,
      ridge,
      ridge,
    )
    .quad(
      [x, y + rise, back],
      [x, y + rise, front],
      [right, y, front],
      [right, y, back],
      ridge,
      ridge,
      eave,
      eave,
    )
    .quad(
      [left, y, back],
      [right, y, back],
      [right, y, front],
      [left, y, front],
      eave,
    );
}

export function base(mesh: MeshBuilder, width = 0.64, depth = 0.4): void {
  mesh.box([0, 0.018, 0], [width, 0.036, depth], P.steelShade);
}

/** Cap centers on the four ground edges. Conductors attach to the nearest one. */
export function edgeTerminals(mesh: MeshBuilder, y = 0.036): Vec3[] {
  const bounds = mesh.groundExtents();
  if (!bounds)
    return [
      [-0.12, y, 0],
      [0.12, y, 0],
      [0, y, -0.1],
      [0, y, 0.1],
    ];
  const midX = (bounds.minX + bounds.maxX) / 2;
  const midZ = (bounds.minZ + bounds.maxZ) / 2;
  const margin = 0.006;
  return [
    [bounds.minX - margin, y, midZ],
    [bounds.maxX + margin, y, midZ],
    [midX, y, bounds.minZ - margin],
    [midX, y, bounds.maxZ + margin],
  ];
}

/** Draw the posts whose cap centers are the exported conductor endpoints. */
export function feederPosts(
  mesh: MeshBuilder,
  terminals: readonly Vec3[],
  bottom = 0,
): readonly Vec3[] {
  for (const [x, y, z] of terminals) {
    const base = Math.min(bottom, y - 0.016);
    mesh
      .cylinder([x, base, z], 0.01, 0.01, y - base - 0.006, P.steelShade)
      .cylinder([x, y - 0.006, z], 0.008, 0.008, 0.006, P.cream);
  }
  return terminals;
}

export function windows(
  mesh: MeshBuilder,
  x: number,
  y: number,
  z: number,
  width: number,
): ModelPart {
  const glazing = new MeshBuilder().box(
    [x, y, z],
    [width, 0.039, 0.006],
    P.steelShade,
  );
  for (let i = -1; i <= 1; i++)
    mesh.box(
      [x + (i * width) / 4, y, z + 0.004],
      [0.006, 0.039, 0.004],
      P.cream,
    );
  return {
    mesh: glazing.build(),
    material: "facility-window",
    castsShadow: false,
  };
}

/** Include the renderer's entire motion envelope in terrain clearance and culling. */
export function model(
  kind: string,
  body: MeshBuilder,
  terminals: readonly Vec3[],
  moving: ModelPart[] = [],
): MapModel {
  const parts: ModelPart[] = [
    { mesh: body.build(), castsShadow: true },
    ...moving,
  ];
  let radius = 0,
    height = 0;
  for (const part of parts) {
    const [px, py, pz] = part.position ?? [0, 0, 0];
    const [flowX, flowY, flowZ] =
      part.motion === "flow"
        ? (part.flowAmplitude ?? DEFAULT_FLOW_AMPLITUDE)
        : [0, 0, 0];
    const positions = part.mesh.positions;
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i],
        y = positions[i + 1],
        z = positions[i + 2];
      if (
        part.motion === "tracker" ||
        part.motion === "rotor" ||
        part.motion === "sway"
      ) {
        // Full rotation is a conservative bound for the wing's gentle sway too.
        const reach = Math.hypot(x, y);
        radius = Math.max(
          radius,
          Math.hypot(
            Math.abs(
              px +
                (part.mesh.trackerAxes?.[i] ?? 0) +
                (part.trackerSkew ?? 0) * z,
            ) + reach,
            pz + z,
          ),
        );
        height = Math.max(
          height,
          py + reach + (part.mesh.trackerAxes?.[i + 1] ?? 0),
        );
      } else if (part.motion === "steam") {
        radius = Math.max(
          radius,
          Math.hypot(
            Math.abs(px) + Math.abs(x) * 1.3,
            Math.abs(pz) + Math.abs(z) * 1.3,
          ),
        );
        height = Math.max(height, py + Math.max(y * 0.65, y * 1.3) + 0.28);
      } else {
        radius = Math.max(
          radius,
          Math.hypot(
            Math.abs(px + x) + Math.abs(flowX),
            Math.abs(pz + z) + Math.abs(flowZ),
          ),
        );
        height = Math.max(
          height,
          py +
            y +
            Math.abs(flowY) +
            (part.waterLevelRange ? Math.max(...part.waterLevelRange) : 0),
        );
      }
    }
  }
  return {
    key: `structure:${kind}`,
    parts,
    terminals,
    footprint: radius * 2 + 0.002,
    height: height + 0.002,
  };
}

export type FacilityStructureKind = Exclude<
  StructureKind,
  `city-${CitySizeType}` | "tower"
>;

export function facilityModel(
  kind: FacilityStructureKind,
  body: MeshBuilder,
  terminals: readonly Vec3[],
  details: ModelPart[] = [],
  contactFootprint?: MapModel["contactFootprint"],
): MapModel {
  const result = model(kind, body, terminals, details);
  return {
    ...result,
    ...(contactFootprint && { contactFootprint }),
    parts: result.parts.map((part) => ({
      ...part,
      material: part.material ?? "facility-surface",
    })),
  };
}
