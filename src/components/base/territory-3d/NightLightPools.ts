import { MeshBuilder } from "./MeshBuilder";
import type { ModelPart } from "./Types";

export const NIGHT_LIGHT_POOL_MATERIAL = 20;
export const NIGHT_LIGHT_TWILIGHT = 0.28;

// The color attribute carries normalized coordinates for the soft radial falloff.
// All city and facility lights can be drawn as instances of the same two triangles.
const lightPoolMesh = new MeshBuilder()
  .triangle(
    [-1, 0, -1],
    [-1, 0, 1],
    [1, 0, 1],
    [-1, -1, 0],
    [-1, 1, 0],
    [1, 1, 0],
  )
  .triangle(
    [-1, 0, -1],
    [1, 0, 1],
    [1, 0, -1],
    [-1, -1, 0],
    [1, 1, 0],
    [1, -1, 0],
  )
  .build();

export const NIGHT_LIGHT_POOL_PART: ModelPart = { mesh: lightPoolMesh };
