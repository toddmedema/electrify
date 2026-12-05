import type { MapModel, Vec3 } from "./Types";

/** Highest upward solid face at an X/Z point in model-local space. */
export function surfaceHeight(
  model: MapModel,
  x: number,
  z: number,
  groundOnly = false,
): number {
  let height = 0;
  const parts = model.parts;
  for (const part of parts) {
    if (part.motion || (groundOnly && !part.receivesShadow)) continue;
    const { normals, positions } = part.mesh;
    const [ox, oy, oz] = part.position ?? [0, 0, 0];
    const px = x - ox;
    const pz = z - oz;
    for (let i = 0; i < positions.length; i += 9) {
      if (normals[i + 1] <= 0.001) continue;
      const ax = positions[i],
        az = positions[i + 2];
      const bx = positions[i + 3],
        bz = positions[i + 5];
      const cx = positions[i + 6],
        cz = positions[i + 8];
      const area = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(area) < 1e-8) continue;
      const a = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / area;
      const b = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / area;
      const c = 1 - a - b;
      if (Math.min(a, b, c) < -1e-6) continue;
      height = Math.max(
        height,
        oy + a * positions[i + 1] + b * positions[i + 4] + c * positions[i + 7],
      );
    }
  }
  return height;
}

/** Lowest center elevation at which a plane clears a rectangular patch of terrain. */
export function surfaceClearance(
  model: MapModel,
  x: number,
  z: number,
  halfWidth: number,
  halfDepth: number,
  slopeX = 0,
  slopeZ = 0,
): number {
  const bounds = [
    [0, x - halfWidth, -1],
    [0, x + halfWidth, 1],
    [2, z - halfDepth, -1],
    [2, z + halfDepth, 1],
  ] as const;
  let height = 0;
  for (const part of model.parts) {
    if (part.motion) continue;
    const { positions, normals } = part.mesh;
    const [ox, oy, oz] = part.position ?? [0, 0, 0];
    for (let i = 0; i < positions.length; i += 9) {
      if (normals[i + 1] <= 0.001) continue;
      const face: Vec3[] = [];
      for (let v = i; v < i + 9; v += 3)
        face.push([
          positions[v] + ox,
          positions[v + 1] + oy,
          positions[v + 2] + oz,
        ]);
      let overlap = face;
      for (const [axis, boundary, sign] of bounds) {
        overlap = clipSurfaceFace(overlap, axis, boundary, sign);
        if (!overlap.length) break;
      }
      for (const [px, py, pz] of overlap)
        height = Math.max(height, py - (px - x) * slopeX - (pz - z) * slopeZ);
    }
  }
  return height;
}

/** Keep the side of a convex face whose signed distance to the plane is nonpositive. */
export function clipSurfaceFace(
  face: readonly Vec3[],
  axis: 0 | 2,
  boundary: number,
  sign: number,
): Vec3[] {
  const clipped: Vec3[] = [];
  let a = face[face.length - 1];
  for (const b of face) {
    const da = (a[axis] - boundary) * sign;
    const db = (b[axis] - boundary) * sign;
    const aInside = da <= 0;
    const bInside = db <= 0;
    if (aInside !== bInside) {
      const t = da / (da - db);
      clipped.push([
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
    }
    if (bInside) clipped.push(b);
    a = b;
  }
  return clipped;
}
