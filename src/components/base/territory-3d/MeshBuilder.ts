import { CAMERA_COS, CAMERA_SIN } from "./Projection";
import type { MapMesh, RGB, Vec3 } from "./Types";
import type { StructureFinish } from "./StructureFinishes";

const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const rotate = ([x, y, z]: Vec3, [rx, ry, rz]: Vec3): Vec3 => {
  const cy = Math.cos(rx),
    sy = Math.sin(rx);
  const y1 = y * cy - z * sy,
    z1 = y * sy + z * cy;
  const cx = Math.cos(ry),
    sx = Math.sin(ry);
  const x2 = x * cx + z1 * sx,
    z2 = -x * sx + z1 * cx;
  const cz = Math.cos(rz),
    sz = Math.sin(rz);
  return [x2 * cz - y1 * sz, x2 * sz + y1 * cz, z2];
};

/** Shared solid primitives, built once and cached by the terrain/model factories. */
export class MeshBuilder {
  // Use only on upright static boxes. Keep both sides for oblique shadows.
  constructor(private readonly boxes: "closed" | "open-bottom" = "closed") {}
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private finishes?: number[];

  withFinish(
    finish: StructureFinish | undefined,
    addFaces: (mesh: this) => void,
  ): this {
    const start = this.positions.length / 3;
    addFaces(this);
    const end = this.positions.length / 3;
    if (finish === undefined || start === end) return this;

    const finishes = (this.finishes ??= []);
    for (let vertex = start; vertex < end; vertex++) finishes[vertex] = finish;
    return this;
  }

  triangle(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    color: RGB,
    colorB = color,
    colorC = color,
  ): this {
    const normal = unit(
      cross(
        [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
        [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
      ),
    );
    for (const point of [a, b, c]) {
      this.positions.push(...point);
      this.normals.push(...normal);
    }
    this.colors.push(...color, ...colorB, ...colorC);
    return this;
  }

  quad(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    d: Vec3,
    color: RGB,
    colorB = color,
    colorC = color,
    colorD = color,
  ): this {
    return this.triangle(a, b, c, color, colorB, colorC).triangle(
      a,
      c,
      d,
      color,
      colorC,
      colorD,
    );
  }

  box(center: Vec3, size: Vec3, color: RGB, rotation: Vec3 = [0, 0, 0]): this {
    const [x, y, z] = size.map((n) => n / 2);
    const mesh = new MeshBuilder().quad(
      [-x, y, -z],
      [-x, y, z],
      [x, y, z],
      [x, y, -z],
      color,
    );
    if (this.boxes === "closed" || rotation[0] || rotation[2])
      mesh.quad([-x, -y, z], [-x, -y, -z], [x, -y, -z], [x, -y, z], color);
    const solid = mesh
      .quad([-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z], color)
      .quad([x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z], color)
      .quad([-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z], color)
      .quad([x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z], color)
      .build();
    return this.merge(solid, center, rotation);
  }

  /** Extend a footing to the local ground plane while preserving its bearing surface. */
  groundedBox(
    [x, top, z]: Vec3,
    [width, depth]: readonly [number, number],
    color: RGB,
  ): this {
    return this.box([x, top / 2, z], [width, top, depth], color);
  }

  cylinder(
    base: Vec3,
    bottomRadius: number,
    topRadius: number,
    height: number,
    color: RGB,
    sides = 6,
    shading: "flat" | "smooth" = "flat",
  ): this {
    const [x, y, z] = base;
    const smooth = shading === "smooth" && height > 0;
    const rise = bottomRadius - topRadius;
    const normalLength = smooth ? Math.hypot(height, rise) : 1;
    for (let i = 0; i < sides; i++) {
      const a = (i * Math.PI * 2) / sides,
        b = ((i + 1) * Math.PI * 2) / sides;
      const lowA: Vec3 = [
        x + Math.cos(a) * bottomRadius,
        y,
        z + Math.sin(a) * bottomRadius,
      ];
      const lowB: Vec3 = [
        x + Math.cos(b) * bottomRadius,
        y,
        z + Math.sin(b) * bottomRadius,
      ];
      const highA: Vec3 = [
        x + Math.cos(a) * topRadius,
        y + height,
        z + Math.sin(a) * topRadius,
      ];
      const highB: Vec3 = [
        x + Math.cos(b) * topRadius,
        y + height,
        z + Math.sin(b) * topRadius,
      ];
      if (bottomRadius === 0) this.triangle(lowB, highA, highB, color);
      else if (topRadius === 0) this.triangle(lowB, lowA, highA, color);
      else {
        const sideStart = this.normals.length;
        this.quad(lowB, lowA, highA, highB, color);
        if (smooth) {
          // Use the radial normal of the unsegmented surface. The end caps
          // keep their flat normals where they meet the sloped sides.
          for (let i = sideStart; i < this.normals.length; i += 3) {
            const radius =
              this.positions[i + 1] === y ? bottomRadius : topRadius;
            const radial = height / (normalLength * radius);
            this.normals[i] = (this.positions[i] - x) * radial;
            this.normals[i + 1] = rise / normalLength;
            this.normals[i + 2] = (this.positions[i + 2] - z) * radial;
          }
        }
      }
      if (bottomRadius > 0) this.triangle([x, y, z], lowA, lowB, color);
      if (topRadius > 0) this.triangle([x, y + height, z], highB, highA, color);
    }
    return this;
  }

  // The orthographic map pans and zooms without rotating. Share both edges
  // at each bend so adjacent segments cannot open a crack.
  ribbon(points: readonly Vec3[], radius: number, color: RGB): this {
    let left: Vec3 | undefined, right: Vec3 | undefined;
    for (let i = 0; i < points.length; i++) {
      const a = points[Math.max(0, i - 1)],
        b = points[Math.min(points.length - 1, i + 1)];
      const [x, y, z] = points[i];
      const [dx, dy, dz] = unit(
        cross(
          [0, CAMERA_SIN, CAMERA_COS],
          [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
        ),
      );
      const l: Vec3 = [x - dx * radius, y - dy * radius, z - dz * radius];
      const r: Vec3 = [x + dx * radius, y + dy * radius, z + dz * radius];
      if (left && right) this.quad(left, l, r, right, color);
      left = l;
      right = r;
    }
    return this;
  }

  beam(a: Vec3, b: Vec3, radius: number, color: RGB, sides = 4): this {
    const direction = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const u = unit(
      cross(direction, Math.abs(direction[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]),
    );
    const v = cross(direction, u);
    const ring = (center: Vec3, index: number): Vec3 => {
      const angle = (index * Math.PI * 2) / sides;
      const c = radius * Math.cos(angle),
        s = radius * Math.sin(angle);
      return [
        center[0] + u[0] * c + v[0] * s,
        center[1] + u[1] * c + v[1] * s,
        center[2] + u[2] * c + v[2] * s,
      ];
    };
    for (let i = 0; i < sides; i++)
      this.quad(ring(a, i), ring(a, i + 1), ring(b, i + 1), ring(b, i), color);
    return this;
  }

  merge(
    mesh: MapMesh,
    position: Vec3 = [0, 0, 0],
    rotation: Vec3 = [0, 0, 0],
    scale: Vec3 = [1, 1, 1],
  ): this {
    if (mesh.finishes) {
      const start = this.positions.length / 3;
      const finishes = (this.finishes ??= []);
      for (let vertex = 0; vertex < mesh.finishes.length; vertex++)
        finishes[start + vertex] = mesh.finishes[vertex];
    }
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const point = rotate(
        [
          mesh.positions[i] * scale[0],
          mesh.positions[i + 1] * scale[1],
          mesh.positions[i + 2] * scale[2],
        ],
        rotation,
      );
      const normal = unit(
        rotate(
          [
            mesh.normals[i] / scale[0],
            mesh.normals[i + 1] / scale[1],
            mesh.normals[i + 2] / scale[2],
          ],
          rotation,
        ),
      );
      this.positions.push(
        point[0] + position[0],
        point[1] + position[1],
        point[2] + position[2],
      );
      this.normals.push(...normal);
      this.colors.push(mesh.colors[i], mesh.colors[i + 1], mesh.colors[i + 2]);
    }
    return this;
  }

  /** Horizontal reach of geometry at or below `maxY`, ignoring towers and rotors. */
  groundExtents(
    maxY = 0.25,
  ): { minX: number; maxX: number; minZ: number; maxZ: number } | undefined {
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity,
      found = false;
    for (let i = 0; i < this.positions.length; i += 3) {
      if (this.positions[i + 1] > maxY) continue;
      found = true;
      const x = this.positions[i],
        z = this.positions[i + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    return found ? { minX, maxX, minZ, maxZ } : undefined;
  }

  build(): MapMesh {
    const mesh: MapMesh = {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colors: new Float32Array(this.colors),
    };
    if (this.finishes) {
      mesh.finishes = new Uint8Array(this.positions.length / 3);
      mesh.finishes.set(this.finishes);
    }
    return mesh;
  }
}

// Only use on static, unrotated details. The top and front are the two
// visible faces of an axis-aligned box in the fixed map projection.
export class FacadeBuilder extends MeshBuilder {
  override box(center: Vec3, size: Vec3, color: RGB, rotation?: Vec3): this {
    if (rotation) return super.box(center, size, color, rotation);
    return this.facade(center, size, color);
  }

  // For a centered flat roof, span the wall and eave with the same two
  // side quads. The front and top keep their authored dimensions.
  facade(center: Vec3, size: Vec3, color: RGB, roofTop?: Vec3): this {
    const [x, y, z] = center,
      [w, h, d] = size;
    const l = x - w / 2,
      r = x + w / 2,
      t = y + h / 2,
      b = y - h / 2,
      f = z + d / 2,
      k = z - d / 2;
    // Keep the sides on raised buildings for morning and evening shadows.
    if (h > 0.01) {
      const [width, top, depth] = roofTop ?? [w, t, d];
      const left = x - width / 2,
        right = x + width / 2,
        front = z + depth / 2,
        back = z - depth / 2;
      this.quad(
        [l, b, k],
        [l, b, f],
        [left, top, front],
        [left, top, back],
        color,
      ).quad(
        [r, b, f],
        [r, b, k],
        [right, top, back],
        [right, top, front],
        color,
      );
    }
    return this.quad([l, t, k], [l, t, f], [r, t, f], [r, t, k], color).quad(
      [l, b, f],
      [r, b, f],
      [r, t, f],
      [l, t, f],
      color,
    );
  }
}
