import { HEX_WIDTH } from "../TerritoryHexGeometry";
import {
  HAIL_MODEL_KEY,
  HAILSTONE_LIMIT,
  hailstoneAge,
  hailstoneRise,
} from "./Hailstones";
import { interpolateMapLighting } from "./Lighting";
import { PALETTE } from "./Palette";
import { DRY_CANOPY, PARCHED_CANOPY } from "./TerrainWeatherMaterials";
import {
  CLOUD_SHADOW_PERIOD,
  FACILITY_SURFACE_MATERIAL,
  FRESHWATER_GROUND_MATERIAL,
  GRID_CONDUCTOR_MATERIAL,
  HIGH_QUALITY_SURFACE,
  TERRAIN_SURFACE_MATERIAL,
} from "./HighQualitySurface";
import { createMapProgram } from "./MapProgram";
import {
  NIGHT_LIGHT_POOL_MATERIAL,
  NIGHT_LIGHT_POOL_PART,
  NIGHT_LIGHT_TWILIGHT,
} from "./NightLightPools";
import {
  HIGH_QUALITY_OCEAN_FRAGMENT,
  OCEAN_FALLBACK_FRAGMENT,
  OCEAN_FRAGMENT,
  OCEAN_WATER_MATERIAL,
} from "./OceanShader";
import {
  DEFAULT_FLOW_AMPLITUDE,
  FacilityMotionClock,
  usesMotionClock,
  MOTION_CYCLE,
} from "./MotionClock";
import {
  CAMERA_COS,
  CAMERA_SIN,
  GROUND_HEX_CORNERS,
  projectPoint,
  projectionMatrix,
} from "./Projection";
import {
  HEX_FLANK_X,
  HEX_FLANK_Z,
  RESERVOIR_CORNER_ROUNDING,
  RESERVOIR_DAM_CUT,
  RESERVOIR_EDGE_BLEND,
  RESERVOIR_FULL_HEIGHT,
  RESERVOIR_WALL_BLEND,
  RESERVOIR_WALL_REACH,
  WATERSHED_LEVEL_OFFSETS,
  reservoirLift,
  waterLevelOffset,
} from "./WaterSurface";
import { rotorAngle } from "./RotorPose";
import { RIVER_CURRENT_VERTEX, TAILWATER_BEARING_OFFSET } from "./RiverCurrent";
import { WildfireParticles } from "./WildfireParticles";
import type {
  GraphicsQuality,
  MapCanvas,
  MapFrame,
  MapInstance,
  MapLighting,
  MapMesh,
  MapModel,
  ModelPart,
  RendererDiagnostics,
  RendererSceneInstance,
  Vec3,
} from "./Types";

const INSTANCE_FLOATS = 24;
const SOFTWARE_RENDERER =
  /swiftshader|llvmpipe|softpipe|lavapipe|microsoft basic render/i;

function softwareWebGL(gl: WebGL2RenderingContext): boolean {
  if (typeof gl.getExtension !== "function") return false;
  const debug = gl.getExtension("WEBGL_debug_renderer_info") as {
    UNMASKED_RENDERER_WEBGL: number;
  } | null;
  if (!debug) return false;
  const name = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
  return typeof name === "string" && SOFTWARE_RENDERER.test(name);
}

// Antialiasing is fixed when a context is created, so ask a spare one first.
// A software rasterizer spends about half of a High frame on multisampling.
function softwareRendered(document: Document): boolean {
  const spare = document.createElement("canvas").getContext("webgl2");
  if (!spare) return false;
  const software = softwareWebGL(spare);
  spare.getExtension?.("WEBGL_lose_context")?.loseContext();
  return software;
}
const RETAINED_MESHES = 64;
const MAX_PIXELS = 2500000;
const HIGH_MAX_PIXELS = 4000000;
// Software rasterization shares CPU time with input, co-op and forecast workers.
const SOFTWARE_MAX_PIXELS = 650000;
// A High frame can take ~100 ms on SwiftShader. Leave CPU headroom for input
// and the rest of the page between decorative draws.
const SOFTWARE_HIGH_FRAME_MS = 100;
const SOFTWARE_HIGH_MAX_YIELD_MS = 1000;
const CAMERA_OVERSCAN = HEX_WIDTH / 2;
const MAX_SHADOW_REACH = 3;
const MIN_LIGHT_HEIGHT = 0.25;
const SHADOW_PLANE = 0.003;
const FOG_MIX = [0, 0.07, 0.14, 0.22];
const FOG_SATURATION = [1, 0.9, 0.78, 0.66];
const MAP_BORDER_MATERIAL = 4;
const CITY_WINDOW_MATERIAL = 5;
const CITY_AVENUE_MATERIAL = 22;
const RIVER_WATER_MATERIAL = 6;
// The river route slot uses zero for standing water and positive values for routed current.
const RIVER_FIXED_HEIGHT = -1;
const MAP_BORDER_GLOW_MATERIAL = 8;
const FOREST_CANOPY_MATERIAL = 9;
const HILL_MATERIAL = 10;
const RESERVOIR_WATER_MATERIAL = 11;
const SPILLWAY_WATER_MATERIAL = 12;
const CONTACT_SHADOW_MATERIAL = 21;
const isRiverWater = (material: ModelPart["material"]) =>
  material === "river-water" || material === "reservoir-water";
const hasReservoirLevel = (part: ModelPart) =>
  !!part.waterLevelRange || part.material === "reservoir-water";
const usesWatershedLevel = (part: ModelPart, instance: MapInstance) =>
  part.material === "watershed-water" &&
  (part.waterLevelRange === undefined || instance.waterLevel === undefined);
const rippleSurface = (material: ModelPart["material"]) =>
  material === "water" ||
  material === "watershed-water" ||
  material === "ocean-water" ||
  material === "spillway-water" ||
  isRiverWater(material);
const NIGHT_BACKGROUND: Vec3 = [0.022, 0.032, 0.047];
const GROUND_FOG_CORNERS = GROUND_HEX_CORNERS.map(
  ([x, z]) => `vec2(${x.toFixed(8)}, ${z.toFixed(8)})`,
).join(", ");
const GROUND_FOG_STYLES = FOG_MIX.map(
  (fog, index) =>
    `vec2(${fog.toFixed(2)}, ${FOG_SATURATION[index].toFixed(2)})`,
).join(", ");
// Ground edge weights use only the two shared corners. Connected reservoirs get
// their height from the transform, and raised headwaters shape only dry channels.
// Ocean shore masks follow world-axis ring order around the instance origin.
const vertex = (hasOcean: boolean, high = false) => `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in ${high ? "vec4" : "vec3"} aColor;
layout(location=3) in mat4 aTransform;
layout(location=7) in vec4 aStyle;
layout(location=8) in vec4 aMaterial;
layout(location=9) in vec3 aTracker;
uniform mat4 uProjection;
uniform vec3 uLight;
uniform bool uShadow;
uniform vec4 uWeather;
uniform float uCityService;
uniform float uGroundDryness;
uniform float uNight;
out vec3 vNormal;
out vec3 vColor;
out vec4 vStyle;
flat out vec4 vMaterial;
out vec3 vSurfacePosition;
${hasOcean || high ? "out vec2 vLocal;\n" : ""}
${high ? "out vec2 vTailwater;\n" + RIVER_CURRENT_VERTEX : ""}
const vec2 groundCorners[6] = vec2[6](${GROUND_FOG_CORNERS});
const vec2 fogStyles[4] = vec2[4](${GROUND_FOG_STYLES});
vec2 groundCornerStyle(uint samples, int corner) {
  float level = float((samples >> uint(corner * 4)) & 15u) / 5.0;
  int lower = int(level);
  return mix(fogStyles[lower], fogStyles[min(3, lower + 1)], fract(level));
}
float crossGround(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
vec2 cornerFogStyle(vec2 local, uint samples, vec2 center) {
  if (dot(local, local) < 1e-8) return center;
  float diagonal = abs(local.x) * 0.577350269;
  int a = local.x >= 0.0
    ? (local.y <= -diagonal ? 0 : local.y < diagonal ? 1 : 2)
    : (local.y >= diagonal ? 3 : local.y > -diagonal ? 4 : 5);
  int b = (a + 1) % 6;
  vec2 p = groundCorners[a], q = groundCorners[b];
  vec2 weights = vec2(crossGround(local, q), crossGround(p, local)) / crossGround(p, q);
  return center * (1.0 - weights.x - weights.y)
    + groundCornerStyle(samples, a) * weights.x
    + groundCornerStyle(samples, b) * weights.y;
}
void main() {
  // The affine matrix's last row carries the part offset for fog only.
  vec4 world = vec4((aTransform * vec4(aPosition, 1.0)).xyz, 1.0);
  world.xy += aTracker.xy;
  bool reservoir = aMaterial.z == ${RESERVOIR_WATER_MATERIAL}.0;
  bool river = aMaterial.z == ${RIVER_WATER_MATERIAL}.0 || reservoir;
  bool fixedWaterHeight = aMaterial.z == ${RIVER_WATER_MATERIAL}.0 && aMaterial.x == ${RIVER_FIXED_HEIGHT}.0;
  if ((aMaterial.z == 2.0 || river) && !fixedWaterHeight) {
    world.y += mix(${WATERSHED_LEVEL_OFFSETS[0]}, ${WATERSHED_LEVEL_OFFSETS[1]}, uWeather.z);
  }
  if (river) world.y -= aPosition.y * (fixedWaterHeight ? aMaterial.y : uWeather.z);
  if (reservoir) {
    vec2 local = abs(aPosition.xz);
    float hexEdge = max(local.x, dot(local, vec2(${HEX_FLANK_X}, ${HEX_FLANK_Z})));
    float edge = max(hexEdge, length(local) * ${RESERVOIR_CORNER_ROUNDING});
    vec2 facing = vec2(sin(aMaterial.y), cos(aMaterial.y));
    float acrossWall = abs(dot(aPosition.xz, vec2(facing.y, -facing.x)));
    float downstream = dot(aPosition.xz, facing);
    float edgeFade = 1.0 - smoothstep(${0.5 - RESERVOIR_EDGE_BLEND}, 0.5, edge);
    float wallFade = 1.0 - smoothstep(${RESERVOIR_WALL_BLEND[0]}, ${RESERVOIR_WALL_BLEND[1]}, acrossWall);
    float fartherUpstream = 1.0 - smoothstep(${RESERVOIR_DAM_CUT - RESERVOIR_WALL_REACH}, ${RESERVOIR_DAM_CUT}, downstream);
    float fill = aMaterial.x * edgeFade * mix(wallFade, 1.0, fartherUpstream);
    world.y = mix(world.y, aTransform[3].y + ${RESERVOIR_FULL_HEIGHT}, fill);
  }
  vSurfacePosition = world.xyz;
${
  hasOcean || high
    ? `  vLocal = world.xz - aTransform[3].xz;
`
    : ""
}${
  high
    ? `  float riverProfile = 0.0;
  vTailwater = vec2(0.0);
  if (aMaterial.z == ${RIVER_WATER_MATERIAL}.0) {
    if (aMaterial.x > 0.0) {
      vec3 route = riverCoordinates(aPosition.xz, int(aMaterial.x) - 1);
      vLocal = route.xy;
      riverProfile = route.z;
    }
    if (aMaterial.y < 0.0) {
      vTailwater = spillwayCoordinates(aPosition.xz, aMaterial.y + ${TAILWATER_BEARING_OFFSET}.0);
      vTailwater.x -= ${RESERVOIR_DAM_CUT.toFixed(6)};
    }
  }
  if (aMaterial.z == ${SPILLWAY_WATER_MATERIAL}.0) {
    vLocal = spillwayCoordinates(aPosition.xz, aMaterial.x);
    vLocal.x -= aPosition.y * 0.65;
  }
`
    : ""
}  if (uShadow) {
    vec2 reach = -uLight.xz * max(0.0, world.y - ${SHADOW_PLANE}) / max(${MIN_LIGHT_HEIGHT}, uLight.y);
    float distance = length(reach);
    if (distance > ${MAX_SHADOW_REACH}.0) reach *= ${MAX_SHADOW_REACH}.0 / distance;
    world.xz += reach;
    world.y = ${SHADOW_PLANE};
  }
  gl_Position = uProjection * world;
  // Only tracker sections have a Z grade. Apply the inverse transpose
  // of that shear after rotation so the glass is lit along its tilted face.
  vec3 normal = mat3(aTransform) * aNormal;
  normal.x -= aTransform[2].x * aNormal.z;
  normal.z -= dot(vec2(aTransform[2].x, aTracker.z), normal.xy);
  vNormal = normalize(normal);
  vColor = aColor.rgb;
  if (aMaterial.z == ${FOREST_CANOPY_MATERIAL}.0 && uGroundDryness > 0.25 &&
      ${
        high
          ? "aColor.g - max(aColor.r, aColor.b) > 0.035"
          : `(distance(aColor, vec3(${PALETTE.forest.join(", ")})) < 0.00001 ||
       distance(aColor, vec3(${PALETTE.forestLight.join(", ")})) < 0.00001)`
      }) {
    float dry = smoothstep(0.25, 0.55, uGroundDryness);
    float parched = smoothstep(0.48, 0.84, uGroundDryness);
    vec3 tint = mix(vec3(${DRY_CANOPY.join(", ")}),
      vec3(${PARCHED_CANOPY.join(", ")}), parched);
${high ? "    tint *= mix(0.77, 1.0, smoothstep(0.31, 0.60, aColor.g));\n" : ""}    vColor = mix(aColor.rgb, tint, dry * mix(0.63, 0.83, parched));
  }
  vStyle = aStyle;
  if (aStyle.z < 0.0) {
    vec2 tileLocal = aPosition.xz + vec2(aTransform[0].w, aTransform[2].w);
    vStyle.xw = cornerFogStyle(tileLocal, uint(-aStyle.z) - 1u, aStyle.xw);
    vStyle.z = 0.0;
  }
  vMaterial = aMaterial;
${high ? "  if (aColor.a > 1.0) vMaterial.z = aColor.a;\n" : ""}  if (reservoir) vMaterial.xy = vec2(0.0, 1.0);
  if (aMaterial.z == ${RIVER_WATER_MATERIAL}.0) {
    ${high ? "vMaterial.w = riverProfile;" : ""}
    vMaterial.xy = vec2(0.0, 1.0);
  }
  // After unpacking water bearings, y is the brightness multiplier.
  // Recover more of plant and landmark silhouettes under moonlight.
  if (vMaterial.y > 1.0) {
    vMaterial.y = mix(vMaterial.y, 1.5, uNight);
    // Urban landmarks have no avenue lighting. Fill their shaded faces
    // against the dark city blocks, leaving daylight and bridge lamps alone.
    if (aMaterial.z == 0.0) vStyle.z += 0.16 * uNight;
  }
  if (aMaterial.z == ${SPILLWAY_WATER_MATERIAL}.0) vMaterial.x = 0.0;
  if (aMaterial.z == ${CITY_WINDOW_MATERIAL}.0) {
    float service = mix(1.0, uCityService, aMaterial.x);
    vMaterial.x = step(aColor.r, service) * (1.0 - aColor.g);
  }
  if (aMaterial.z == ${CITY_AVENUE_MATERIAL}.0)
    vMaterial.x = mix(0.55, uCityService, aMaterial.x);
}`;
// The mountain apron blends into the ground, so its lowest triangles must
// leave the edge and shadow stencil clear. Continuous lighting softens ridges
// while snow follows the slope and ice stays anchored to the landscape.
// Ocean shading handles night separately. Keep river water blue-green before fog.
const fragment = (ocean = "", high = false) => `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vColor;
in vec4 vStyle;
flat in vec4 vMaterial;
in vec3 vSurfacePosition;
${ocean || high ? "in vec2 vLocal;\n" : ""}${high ? "in vec2 vTailwater;\n" : ""}uniform vec3 uLight;
uniform vec3 uWaterHalfVector;
uniform vec4 uWeather;
uniform vec3 uLightColor;
uniform vec3 uBackground;
uniform float uAmbient;
uniform float uNight;
${high ? "uniform float uCityService;\n" : ""}uniform float uShadowAlpha;
uniform bool uShadow;
out vec4 color;
float surfaceGrain(vec2 point) {
  vec3 hash = fract(vec3(point.xyx) * 0.1031);
  hash += dot(hash, hash.yzx + 33.33);
  return fract((hash.x + hash.y) * hash.z);
}
float surfaceNoise(vec2 point) {
  vec2 cell = floor(point);
  vec2 edge = fract(point);
  edge = edge * edge * (3.0 - 2.0 * edge);
  return mix(
    mix(surfaceGrain(cell), surfaceGrain(cell + vec2(1.0, 0.0)), edge.x),
    mix(surfaceGrain(cell + vec2(0.0, 1.0)), surfaceGrain(cell + 1.0), edge.x),
    edge.y
  );
}
${high ? HIGH_QUALITY_SURFACE : ""}
${ocean}
void main() {
  float fog = vStyle.x;
  if (uShadow) {
    float opacity = uShadowAlpha * (1.0 - fog * 0.65);
${
  high
    ? `    if (vMaterial.z == 3.0) {
      float apron = smoothstep(0.008, 0.075, vSurfacePosition.y);
      if (apron <= 0.0) discard;
      opacity *= apron;
    }
`
    : ""
}    color = vec4(0.08, 0.13, 0.17, opacity);
    return;
  }
${
  high
    ? `  if (vMaterial.z == ${CONTACT_SHADOW_MATERIAL}.0) {
    float falloff = 1.0 - smoothstep(0.06, 1.0, dot(vColor.xy, vColor.xy));
    float light = mix(1.0, 0.72, uWeather.x) * mix(1.0, 0.65, uNight);
    float opacity = vColor.z * falloff * falloff * (1.0 - fog * 0.85) * light;
    color = vec4(0.10, 0.115, 0.112, opacity);
    return;
  }
`
    : ""
}  if (vMaterial.z == ${MAP_BORDER_MATERIAL}.0) {
    color = vec4(vColor, 1.0);
    return;
  }
  if (vMaterial.z == ${MAP_BORDER_GLOW_MATERIAL}.0) {
    float opacity = 0.42 * (1.0 - smoothstep(0.0, 1.0, vColor.r));
    color = vec4(1.0, 1.0, 1.0, opacity);
    return;
  }
${
  high
    ? `  if (vMaterial.z == ${NIGHT_LIGHT_POOL_MATERIAL}.0) {
    vec2 radius = vColor.rg * vColor.rg;
    float shoulder = max(0.0, 1.0 - radius.x - radius.y);
    float core = max(0.0, 1.0 - dot(radius, vec2(3.25, 5.25)));
    float darkness = smoothstep(${NIGHT_LIGHT_TWILIGHT}, 0.96, uNight);
    float service = mix(1.0, uCityService, vMaterial.x);
    vec3 lamp = mix(vec3(1.0, 0.71, 0.42), vec3(1.0, 0.62, 0.31), vMaterial.x);
    float coreWeight = core * core;
    vec3 pavement = vec3(0.92, 0.78, 0.65) + uSurfaceRain * vec3(0.032, 0.052, 0.063);
    vec3 tint = mix(pavement, lamp, coreWeight);
    float spread = 0.34 * coreWeight + 0.66 * shoulder * shoulder * (3.0 - 2.0 * shoulder);
    color = vec4(tint, 0.29 * vStyle.y * spread * darkness * service);
    return;
  }
  float footprint = length(fwidth(vSurfacePosition));
`
    : ""
}  vec3 normal = normalize(vNormal);
  float incidence = max(0.0, dot(normal, uLight));
  float band = 0.48 + 0.28 * smoothstep(0.14, 0.36, incidence)
    + 0.24 * smoothstep(0.58, 0.82, incidence);
  bool cityWindow = vMaterial.z == ${CITY_WINDOW_MATERIAL}.0;
  bool cityAvenue = vMaterial.z == ${CITY_AVENUE_MATERIAL}.0;
${ocean ? `  bool ocean = vMaterial.z == ${OCEAN_WATER_MATERIAL}.0;\n` : ""}  vec3 base = cityWindow
    ? mix(vec3(0.22, 0.33, 0.37), vec3(0.39, 0.69, 0.66), vMaterial.x)
    : mix(vColor, vec3(1.0, 0.71, 0.32), cityAvenue ? 0.0 : vMaterial.x);
  bool riverWater = vMaterial.z == ${RIVER_WATER_MATERIAL}.0 ||
    vMaterial.z == ${RESERVOIR_WATER_MATERIAL}.0 ||
    vMaterial.z == ${SPILLWAY_WATER_MATERIAL}.0;
  vec3 lit;
${
  ocean
    ? `  if (ocean) {
    lit = ${high ? "highOceanLit(footprint)" : "oceanLit(band)"};
  } else {
`
    : ""
}    if (vMaterial.z == 3.0) {
      float snowLine = mix(0.75, 0.25, uWeather.w);
      float cap = smoothstep(snowLine, snowLine + 0.13, vSurfacePosition.y);
      base = mix(base, vec3(0.88, 0.93, 0.98),
        cap * smoothstep(0.0, 0.18, uWeather.w) * (0.52 + 0.48 * normal.y));
    }
    if (vMaterial.z == 3.0 || vMaterial.z == ${HILL_MATERIAL}.0) {
      float flatBand = uLight.y < 0.25 ? 0.48 : (uLight.y < 0.7 ? 0.76 : 1.0);
      band = max(0.38, flatBand + 0.92 * (incidence - uLight.y));
    }
    if (vMaterial.z == ${FRESHWATER_GROUND_MATERIAL}.0 && vSurfacePosition.y < 0.0 && normal.y > 0.18) {
      vec2 shore = vSurfacePosition.xz;
      float patches = surfaceNoise(shore * 9.0);
      float grains = surfaceNoise(shore * 27.0 + 1.7);
      float sediment = patches * 0.74 + grains * 0.26 - 0.5;
      base += sediment * vec3(0.112, 0.087, 0.052);
    }
    if (!riverWater && vMaterial.w > 0.0 && normal.y > 0.08) {
      vec2 surface = vSurfacePosition.xz + vSurfacePosition.y * vec2(0.22, -0.37);
      float exposure = smoothstep(0.08, 0.76, normal.y);
      float patches = surfaceNoise(surface * vec2(7.0, 10.0));
      vec2 crystal = surface * vec2(28.0, 37.0);
      float grain = surfaceGrain(floor(crystal));
      vec2 facet = fract(crystal) - 0.5;
      float facetEdge = abs(facet.x + facet.y * 0.7) + abs(facet.y) * 0.55;
      float crystals = (1.0 - smoothstep(0.18, 0.39, facetEdge))
        * smoothstep(0.55, 0.86, grain) * smoothstep(0.33, 0.58, patches);
      float crust = smoothstep(0.42, 0.75, patches + (grain - 0.5) * 0.14);
      float deposit = exposure * (0.12 + 0.61 * crust + 0.26 * crystals);
      base = mix(base, vec3(0.88, 0.96, 0.99), deposit);
    }
${
  high
    ? `    bool water = vMaterial.z == 1.0 || vMaterial.z == 2.0 || riverWater;
    lit = water ? freshWaterLit(base, normal, footprint) : naturalSurfaceLit(base, normal, footprint);
`
    : `    lit = base * (uAmbient + (1.0 - uAmbient) * band);
    lit *= mix(vec3(1.0), uLightColor, 0.65);
    if (vMaterial.z == 1.0 || vMaterial.z == 2.0 || riverWater) {
      float cloud = uWeather.x;
      vec3 sky = mix(uLightColor * uAmbient, uBackground, 0.35 + cloud * 0.35);
      float ripple = sin(dot(vSurfacePosition.xz, vec2(17.0, 43.0)));
      float gloss = clamp(dot(normal, uWaterHalfVector) + ripple * (0.03 + 0.06 * uWeather.y), 0.0, 1.0);
      float glossSquared = gloss * gloss;
      float glint = glossSquared * glossSquared;
      glint *= glint;
      lit = mix(lit, sky, 0.15) + uLightColor * glint * mix(0.16, 0.028, cloud);
    }
`
}
${
  ocean
    ? `  }
  if (!ocean) `
    : "  "
}lit *= mix(1.0, ${
  high
    ? "(riverWater || vMaterial.z == 1.0 || vMaterial.z == 2.0 ? 0.68 : 0.56)"
    : "0.40"
}, uNight);
${
  high
    ? ""
    : `  if (riverWater) {
    float current = surfaceNoise(vSurfacePosition.xz * 7.0);
    lit += vec3(0.036, 0.106, 0.138) * uNight;
    lit += vec3(0.024, 0.044, 0.054) * (current - 0.42);
  }
`
}  if (cityWindow) {
    lit = mix(lit, vec3(1.0, 0.78, 0.40), vMaterial.x * (0.10 + uNight * 0.83));
  } else if (cityAvenue) {
    lit += vec3(0.14, 0.095, 0.052) * smoothstep(0.12, 0.9, uNight) * vMaterial.x;
  } else {
    lit += base * (vStyle.z + vMaterial.x * 0.42);
  }
  lit *= vMaterial.y;
  float saturation = vStyle.w;
  lit = mix(vec3(dot(lit, vec3(0.2126, 0.7152, 0.0722))), lit, saturation);
  color = vec4(mix(lit, uBackground, fog), vStyle.y);
}`;
interface GpuMesh {
  vao: WebGLVertexArrayObject;
  vertices: WebGLBuffer;
  instances: WebGLBuffer;
  count: number;
  capacity: number;
  uploadedData?: Float32Array;
  uploadedRevision?: number;
}
interface RenderItem {
  instance: MapInstance;
  part: ModelPart;
  pose: Float32Array;
}
interface Batch {
  mesh: GpuMesh;
  items: RenderItem[];
  data: Float32Array;
  animated: boolean;
  hasOcean: boolean;
  revision: number;
}
interface Passes {
  receivers: Batch[];
  water: Batch[];
  relief: Batch[];
  opaque: Batch[];
  borderGlow: Batch[];
  borders: Batch[];
  shadows: Batch[];
  contacts: Batch[];
  nightLights: Batch[];
  transparent: Batch[];
}
const emptyPasses = (): Passes => ({
  receivers: [],
  water: [],
  relief: [],
  opaque: [],
  borderGlow: [],
  borders: [],
  shadows: [],
  contacts: [],
  nightLights: [],
  transparent: [],
});
type State = RendererDiagnostics["state"];
type Uniforms = Record<
  | "projection"
  | "light"
  | "lightColor"
  | "weather"
  | "dryness"
  | "surfaceRain"
  | "cloudShadow"
  | "waterPhase"
  | "waterHalfVector"
  | "background"
  | "ambient"
  | "night"
  | "cityService"
  | "shadowAlpha"
  | "shadow",
  WebGLUniformLocation | null
>;

interface MapShader {
  program: WebGLProgram;
  uniforms: Uniforms;
}
interface MapShaders {
  quality: NonNullable<MapFrame["graphicsQuality"]>;
  primary: MapShader;
  // Link on the first land batch. Null caches a rejection until restoration.
  land?: MapShader | null;
}
function linkMapShader(
  gl: WebGL2RenderingContext,
  vert: string,
  frag: string,
): MapShader {
  const program = createMapProgram(gl, vert, frag);
  return {
    program,
    uniforms: {
      projection: gl.getUniformLocation(program, "uProjection"),
      light: gl.getUniformLocation(program, "uLight"),
      lightColor: gl.getUniformLocation(program, "uLightColor"),
      weather: gl.getUniformLocation(program, "uWeather"),
      dryness: gl.getUniformLocation(program, "uGroundDryness"),
      surfaceRain: gl.getUniformLocation(program, "uSurfaceRain"),
      cloudShadow: gl.getUniformLocation(program, "uCloudShadow"),
      waterPhase: gl.getUniformLocation(program, "uWaterPhase"),
      waterHalfVector: gl.getUniformLocation(program, "uWaterHalfVector"),
      background: gl.getUniformLocation(program, "uBackground"),
      ambient: gl.getUniformLocation(program, "uAmbient"),
      night: gl.getUniformLocation(program, "uNight"),
      cityService: gl.getUniformLocation(program, "uCityService"),
      shadowAlpha: gl.getUniformLocation(program, "uShadowAlpha"),
      shadow: gl.getUniformLocation(program, "uShadow"),
    },
  };
}

function sameProjection(a: MapFrame, b?: MapFrame): boolean {
  return (
    a.width === b?.width &&
    a.height === b.height &&
    a.scale === b.scale &&
    a.cameraX === b.cameraX &&
    a.cameraY === b.cameraY
  );
}

// Cache in tile widths. Part offsets matter for shared forest edges and
// mountain supports. Dynamic geometry keeps the original full shadow margin.
interface StaticBounds {
  radius: number;
  casterTop: number;
}
const boundsCache = new WeakMap<MapModel, StaticBounds | null>();
function staticBounds(model: MapModel): StaticBounds | null {
  const cached = boundsCache.get(model);
  if (cached !== undefined) return cached;
  if (
    model.nightLights ||
    model.parts.some(
      // Border presence controls whether opaque geometry draws before or after shadows.
      (p) =>
        p.motion ||
        p.waterLevelRange ||
        rippleSurface(p.material) ||
        p.material === "map-border" ||
        p.material === "map-border-glow",
    )
  ) {
    boundsCache.set(model, null);
    return null;
  }
  let radius = 0,
    casterTop = -Infinity;
  for (const part of model.parts) {
    const [x, y, z] = part.position ?? [0, 0, 0];
    const v = part.mesh.positions;
    for (let i = 0; i < v.length; i += 3) {
      const height = y + v[i + 1];
      radius = Math.max(
        radius,
        Math.abs(x + v[i]),
        Math.abs(z + v[i + 2]) * CAMERA_SIN + Math.abs(height) * CAMERA_COS,
      );
      if (part.castsShadow) casterTop = Math.max(casterTop, height);
    }
  }
  const bounds = { radius, casterTop };
  boundsCache.set(model, bounds);
  return bounds;
}

function cullRadius({ model, position }: MapInstance, fallback: number) {
  const bounds = staticBounds(model);
  if (!bounds) return fallback;
  if (bounds.casterTop === -Infinity) return bounds.radius;
  // The vertex shader projects onto the ground. Bound every light direction
  // so sunrise and sunset never invalidate a cached camera batch.
  const reach = Math.max(0, position[1] + bounds.casterTop) / MIN_LIGHT_HEIGHT;
  return (
    bounds.radius +
    Math.abs(position[1] - SHADOW_PLANE) * CAMERA_COS +
    Math.min(MAX_SHADOW_REACH, reach)
  );
}

/** Only batch membership is cached; the shader always gets the latest projection. */
function needsSceneCull(
  frame: MapFrame,
  previous: MapFrame | undefined,
  hasHail: boolean,
): boolean {
  if (
    !previous ||
    previous.width !== frame.width ||
    previous.height !== frame.height
  )
    return true;

  const dx = Math.abs(previous.cameraX - frame.cameraX);
  const dy = Math.abs(previous.cameraY - frame.cameraY);
  if (previous.scale === frame.scale)
    return dx >= CAMERA_OVERSCAN || dy >= CAMERA_OVERSCAN;

  // A newly visible hailstone competes for a capped particle budget. Keep
  // the existing cull cadence for those selections.
  if (hasHail || !frame.scale || !previous.scale) return true;

  // The same model-specific margin applies to both views, so only the
  // change in projected world-space half extents consumes the overscan.
  const scaleDelta = 1 / Math.abs(frame.scale) - 1 / Math.abs(previous.scale);
  const halfWidthDelta = (frame.width * scaleDelta) / 2;
  const halfHeightDelta = (frame.height * scaleDelta) / 2;
  return (
    dx + halfWidthDelta >= CAMERA_OVERSCAN ||
    dy + halfHeightDelta >= CAMERA_OVERSCAN ||
    // Don't keep a substantially wider old batch when zooming far in.
    Math.min(halfWidthDelta, halfHeightDelta) <= -CAMERA_OVERSCAN
  );
}

function sameVector(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function sameLighting(a: MapLighting, b: MapLighting): boolean {
  return (
    a === b ||
    (a.ambient === b.ambient &&
      a.night === b.night &&
      a.shadow === b.shadow &&
      sameVector(a.direction, b.direction) &&
      sameVector(a.color, b.color))
  );
}

function sameShaderWeather(
  a: MapFrame["weather"],
  b: MapFrame["weather"],
): boolean {
  return (
    a?.cloud === b?.cloud &&
    a?.wind === b?.wind &&
    a?.waterLevel === b?.waterLevel &&
    a?.snowpack === b?.snowpack &&
    a?.dryness === b?.dryness
  );
}

interface PaintedAtmosphere {
  lighting: MapLighting;
  cloud: number;
  wind: number;
  waterLevel: number;
  snowpack: number;
  dryness: number;
  rain: number;
}

function cloudShadowStrength({ cloud, lighting }: PaintedAtmosphere) {
  const smooth = (low: number, high: number) => {
    const t = Math.max(0, Math.min(1, (cloud - low) / (high - low)));
    return t * t * (3 - 2 * t);
  };
  const cover = smooth(0.1, 0.45);
  const contrast = 0.52 * cover * (1 - smooth(0.78, 1)) * (1 - lighting.night);
  // Broken cloud concentrates the attenuation in the shadow, opening sunnier gaps.
  // Solid overcast retains its uniform direct-light attenuation.
  return [0.29 * cover - 0.55 * contrast, contrast] as const;
}

/** Bounded solid-mesh WebGL2 presentation; owns no game state or React updates. */
export class MapRenderer {
  private gl: WebGL2RenderingContext | null = null;
  private software = false;
  private standardShaders: MapShaders | undefined;
  // Link High on demand. Null caches a rejection until restoration.
  private highShaders: MapShaders | null | undefined;
  private graphicsQuality: MapShaders["quality"] = "standard";
  private hasLandBatch = false;
  private hasFacilityNightLights = false;
  private meshes = new Map<MapMesh, GpuMesh>();
  private passes = emptyPasses();
  private motionItems: RenderItem[] = [];
  private trackerBatches: Batch[] = [];
  private trackerAngle = 0;
  private waterBatches: Batch[] = [];
  private surfaceWater: MapInstance[] = [];
  private surfaceWaterVisible = false;
  private waterPhase = 0;
  private waterTimestamp: number | undefined;
  private cloudTravel = 0;
  private cloudTimestamp: number | undefined;
  private projection: Float32Array = new Float32Array(16);
  private instances: readonly MapInstance[] = [];
  private frame: MapFrame | undefined;
  private projectionFrame: MapFrame | undefined;
  private sceneFrame: MapFrame | undefined;
  private sceneHasHail = false;
  private sceneInstances: readonly MapInstance[] | undefined;
  private clock = new FacilityMotionClock();
  private wildfire = new WildfireParticles();
  private raf: number | undefined;
  private animationFence: WebGLSync | null = null;
  private state: State = "unavailable";
  private disposed = false;
  private readyPending = false;
  private storageAllocated = false;
  private frames = 0;
  private drawCalls = 0;
  private triangles = 0;
  private sceneInstanceCount = 0;
  private instanceCount = 0;
  private poseRevision = 0;
  private paintedAtmosphere: PaintedAtmosphere | undefined;
  private paintedAtmosphereAt: number | undefined;
  private softwareHighResumeAt = 0;
  private softwareHighPending = false;
  private paintedFrame: MapFrame | undefined;
  private heldAtmosphere: PaintedAtmosphere | undefined;
  private atmosphereTransition:
    { from: PaintedAtmosphere; started: number; duration: number } | undefined;
  // CPU time for scene preparation and draw submission.
  private frameMs = 0;
  private sampleDiagnostics = (includeScene = false) =>
    this.diagnostics(includeScene);

  constructor(
    private canvas: MapCanvas,
    private onState?: (state: State) => void,
    private readonly contextQuality: GraphicsQuality = "standard",
  ) {
    Object.defineProperty(canvas, "map3DDiagnostics", {
      value: this.sampleDiagnostics,
      configurable: true,
      writable: false,
    });
    canvas.addEventListener("webglcontextlost", this.contextLost);
    canvas.addEventListener("webglcontextrestored", this.contextRestored);
    canvas.ownerDocument.addEventListener(
      "visibilitychange",
      this.visibilityChanged,
    );
    this.initialize();
  }

  update(instances: readonly MapInstance[], frame: MapFrame): void {
    if (this.disposed) return;
    const previous = this.frame;
    const atmosphereChanged =
      !previous ||
      !sameLighting(frame.lighting, previous.lighting) ||
      !sameShaderWeather(frame.weather, previous.weather) ||
      (frame.graphicsQuality === "high" &&
        frame.weather?.rain !== previous.weather?.rain);
    const changed =
      !previous ||
      instances !== this.instances ||
      !sameProjection(frame, previous) ||
      atmosphereChanged ||
      frame.dpr !== previous.dpr ||
      frame.graphicsQuality !== previous.graphicsQuality ||
      frame.cityService !== previous.cityService ||
      frame.visible !== previous.visible ||
      frame.motionAllowed !== previous.motionAllowed ||
      frame.prefersReducedMotion !== previous.prefersReducedMotion ||
      frame.playbackRate !== previous.playbackRate ||
      frame.lightingTransitionMs !== previous.lightingTransitionMs ||
      !sameVector(frame.background, previous.background);
    if (!changed) return;

    this.instances = instances;
    this.frame = frame;
    const duration = frame.motionAllowed
      ? frame.lightingTransitionMs
      : undefined;
    if (atmosphereChanged) {
      this.heldAtmosphere = undefined;
      // Rapid simulation updates can all arrive just before a paint. Retargeting
      // from that paint keeps the blend moving between consecutive updates.
      this.atmosphereTransition =
        duration &&
        this.paintedAtmosphere &&
        previous?.visible &&
        this.isVisible()
          ? {
              from: this.paintedAtmosphere,
              started:
                (this.atmosphereTransition && this.paintedAtmosphereAt) ??
                performance.now(),
              duration,
            }
          : undefined;
    } else if (!duration && this.atmosphereTransition) {
      // Freeze the painted sky on pause. Reduced motion instead uses the current static sky.
      this.heldAtmosphere = frame.prefersReducedMotion
        ? undefined
        : this.paintedAtmosphere;
      this.atmosphereTransition = undefined;
    } else if (frame.prefersReducedMotion) {
      this.heldAtmosphere = undefined;
    }
    if (!frame.motionAllowed || frame.playbackRate <= 0) {
      this.clock.resetTimestamp();
      this.wildfire.resetTimestamp();
      this.waterTimestamp = undefined;
      this.cloudTimestamp = undefined;
    }
    if (this.isVisible()) this.schedule();
    else this.cancelFrame();
  }

  private prepareScene(frame: MapFrame): void {
    const projectionChanged = !sameProjection(frame, this.projectionFrame);
    if (projectionChanged) {
      this.projection = projectionMatrix(frame);
      this.projectionFrame = frame;
    }
    const viewChanged = needsSceneCull(
      frame,
      this.sceneFrame,
      this.sceneHasHail,
    );
    const instancesChanged = this.sceneInstances !== this.instances;
    if (projectionChanged || instancesChanged)
      this.wildfire.prepare(this.instances, frame);
    const waterOnly =
      instancesChanged &&
      !viewChanged &&
      this.updateReservoirLevels(this.instances);
    if (instancesChanged && !waterOnly) this.clock.sync(this.instances);
    if (viewChanged || (instancesChanged && !waterOnly)) this.buildScene(frame);
    if (projectionChanged || instancesChanged) {
      this.surfaceWaterVisible = this.surfaceWater.some(
        ({ position, model }) => {
          const { x, y } = projectPoint(position, frame);
          const bound =
            Math.max(model.footprint, model.height) * HEX_WIDTH * frame.scale;
          return (
            x >= -bound &&
            x <= frame.width + bound &&
            y >= -bound &&
            y <= frame.height + bound
          );
        },
      );
    }
    this.sceneInstances = this.instances;
  }

  diagnostics(includeScene = false): RendererDiagnostics {
    return {
      frames: this.frames,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
      meshCount: this.meshes.size,
      instanceCount: this.instanceCount,
      frameMs: this.frameMs,
      cpuFrameMs: this.frameMs,
      phases: this.clock.snapshot(),
      light: this.paintedAtmosphere
        ? [...this.paintedAtmosphere.lighting.direction]
        : [0, 1, 0],
      lightColor: this.paintedAtmosphere
        ? [...this.paintedAtmosphere.lighting.color]
        : [0, 0, 0],
      state: this.state,
      graphicsQuality: this.graphicsQuality,
      playbackRate: this.frame?.playbackRate ?? 0,
      motionAllowed: this.frame?.motionAllowed ?? false,
      visible: this.isVisible(),
      wildfire: this.wildfire.diagnostics(),
      ...(includeScene ? { scene: this.sceneDiagnostics() } : {}),
    };
  }

  private sceneDiagnostics(): RendererSceneInstance[] {
    // Inspect the submitted passes, including their actual fog/pose data. This never rebuilds
    // the scene or reads game state, and the ordinary cheap sample never scans these vertices.
    const instances = new Map<string, RenderItem[]>();
    for (const batch of [
      ...this.passes.receivers,
      ...this.passes.water,
      ...this.passes.relief,
      ...this.passes.opaque,
      ...this.passes.borderGlow,
      ...this.passes.borders,
      ...this.passes.transparent,
    ])
      for (const item of batch.items) {
        const items = instances.get(item.instance.id) ?? [];
        items.push(item);
        instances.set(item.instance.id, items);
      }
    return Array.from(instances.values(), (items) => {
      const { instance } = items[0];
      const min: [number, number, number] = [Infinity, Infinity, Infinity],
        max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
      let triangles = 0;
      const waterSurfaceY: number[] = [];
      for (const { part, pose } of items) {
        const vertices = part.mesh.positions;
        triangles += vertices.length / 9;
        const river = isRiverWater(part.material);
        const reservoir = part.material === "reservoir-water";
        const watershed = river || usesWatershedLevel(part, instance);
        const waterLevel = this.paintedAtmosphere?.waterLevel;
        const riverRiseFade =
          pose[22] === RIVER_WATER_MATERIAL && pose[20] === RIVER_FIXED_HEIGHT
            ? pose[21]
            : river || pose[22] === RIVER_WATER_MATERIAL
              ? waterLevelOffset([0, 1], waterLevel)
              : 0;
        const surfaceOffset = watershed
          ? waterLevelOffset(WATERSHED_LEVEL_OFFSETS, waterLevel)
          : 0;
        const offsetAt = (i: number) => {
          const y = vertices[i + 1];
          const ambient = surfaceOffset - y * riverRiseFade;
          if (!reservoir) return ambient;
          const fill = reservoirLift(
            vertices[i],
            vertices[i + 2],
            pose[20],
            pose[21],
          );
          return ambient + (RESERVOIR_FULL_HEIGHT - y - ambient) * fill;
        };
        if (
          river ||
          part.material === "watershed-water" ||
          part.material === "water" ||
          part.material === "ocean-water"
        )
          waterSurfaceY.push(
            reservoir
              ? vertices.reduce(
                  (highest, y, i) =>
                    i % 3 === 1
                      ? Math.max(highest, pose[13] + y + offsetAt(i - 1))
                      : highest,
                  -Infinity,
                )
              : pose[13] + vertices[1] + offsetAt(0),
          );
        for (let i = 0; i < vertices.length; i += 3)
          for (let axis = 0; axis < 3; axis++) {
            const value =
              pose[axis] * vertices[i] +
              pose[axis + 4] * vertices[i + 1] +
              pose[axis + 8] * vertices[i + 2] +
              pose[axis + 12] +
              (axis < 2 ? (part.mesh.trackerAxes?.[i + axis] ?? 0) : 0) +
              (axis === 1 ? offsetAt(i) : 0);
            min[axis] = Math.min(min[axis], value);
            max[axis] = Math.max(max[axis], value);
          }
      }
      return {
        id: instance.id,
        modelKey: instance.model.key,
        fog: instance.fog,
        fogMix: items[0].pose[16],
        saturation: items[0].pose[19],
        active: instance.active,
        producing: instance.producing ?? false,
        motionKey: instance.motionKey,
        triangles,
        min,
        max,
        ...(waterSurfaceY.length ? { waterSurfaceY } : {}),
        ...(instance.model.terminals.length
          ? {
              terminals: instance.model.terminals.map(([x, y, z]): Vec3 => [
                x + instance.position[0],
                y + instance.position[1],
                z + instance.position[2],
              ]),
            }
          : {}),
        ...(instance.model.connections
          ? {
              connections: instance.model.connections.map((wire) => ({
                ...wire,
                start: [...wire.start] as Vec3,
                end: [...wire.end] as Vec3,
              })),
            }
          : {}),
      };
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelFrame();
    this.canvas.removeEventListener("webglcontextlost", this.contextLost);
    this.canvas.removeEventListener(
      "webglcontextrestored",
      this.contextRestored,
    );
    this.canvas.ownerDocument.removeEventListener(
      "visibilitychange",
      this.visibilityChanged,
    );
    this.releaseResources(this.state !== "lost");
    this.instances = [];
    this.motionItems = [];
    this.trackerBatches = [];
    if (this.canvas.map3DDiagnostics === this.sampleDiagnostics)
      delete this.canvas.map3DDiagnostics;
  }

  private setState(state: State): void {
    this.state = state;
    this.onState?.(state);
  }

  private initialize(): void {
    try {
      this.gl = this.canvas.getContext("webgl2", {
        alpha: false,
        antialias:
          this.contextQuality === "high" &&
          !softwareRendered(this.canvas.ownerDocument),
        depth: true,
        stencil: true,
        powerPreference: "high-performance",
      });
      const gl = this.gl;
      if (!gl || gl.getContextAttributes()?.stencil === false)
        throw new Error("Map requires WebGL2 with a stencil buffer");
      this.software = softwareWebGL(gl);
      this.standardShaders = {
        quality: "standard",
        primary: this.createStandardProgram(gl),
      };
      this.wildfire.prepareProgram(gl);
    } catch (_error) {
      this.fail();
      return;
    }
    // Notify the host after the first draw so pointer picking uses a painted frame.
    this.state = "ready";
    this.readyPending = true;
    this.schedule();
  }

  private createStandardProgram(gl: WebGL2RenderingContext): MapShader {
    const coastalVertex = vertex(true);
    // A software renderer can compile the shoreline shader and then stall every
    // frame at TV resolution. Draw the flat sea there, and fall back to it if a
    // GPU rejects the full shader.
    const ocean = this.software ? OCEAN_FALLBACK_FRAGMENT : OCEAN_FRAGMENT;
    try {
      return linkMapShader(gl, coastalVertex, fragment(ocean));
    } catch (error) {
      if (ocean === OCEAN_FALLBACK_FRAGMENT) throw error;
      return linkMapShader(
        gl,
        coastalVertex,
        fragment(OCEAN_FALLBACK_FRAGMENT),
      );
    }
  }

  private shadersForFrame(gl: WebGL2RenderingContext): MapShaders {
    const wantsHigh = this.frame?.graphicsQuality === "high";
    if (wantsHigh && this.highShaders === undefined) {
      try {
        this.highShaders = {
          quality: "high",
          primary: linkMapShader(
            gl,
            vertex(true, true),
            fragment(HIGH_QUALITY_OCEAN_FRAGMENT, true),
          ),
        };
      } catch {
        this.highShaders = null;
      }
    }
    const shaders = (wantsHigh && this.highShaders) || this.standardShaders!;
    if (shaders.land === undefined && this.hasLandBatch) {
      try {
        shaders.land = linkMapShader(
          gl,
          vertex(false, shaders.quality === "high"),
          fragment("", shaders.quality === "high"),
        );
      } catch {
        // The working coastal program can render every material.
        shaders.land = null;
      }
    }
    return shaders;
  }

  private contextLost = (event: Event): void => {
    event.preventDefault();
    this.loseContext();
  };

  private loseContext(): void {
    if (this.state === "lost") return;
    this.cancelFrame();
    this.releaseResources(false);
    this.readyPending = false;
    this.setState("lost");
  }

  private contextRestored = (): void => {
    if (!this.disposed) this.initialize();
  };

  private visibilityChanged = (): void => {
    this.cancelFrame();
    if (this.isVisible()) this.schedule();
  };

  private isVisible(): boolean {
    return (
      !!this.frame?.visible &&
      this.frame.width > 0 &&
      this.frame.height > 0 &&
      !this.canvas.ownerDocument.hidden
    );
  }

  private allowsMotion(): boolean {
    return (
      this.isVisible() &&
      !!this.frame?.motionAllowed &&
      Number.isFinite(this.frame?.playbackRate) &&
      (this.frame?.playbackRate ?? 0) > 0
    );
  }

  private schedule(): void {
    if (
      this.raf === undefined &&
      !this.disposed &&
      this.state === "ready" &&
      this.isVisible()
    )
      this.raf = this.canvas.ownerDocument.defaultView?.requestAnimationFrame(
        this.animate,
      );
  }

  private cancelFrame(): void {
    if (this.raf !== undefined)
      this.canvas.ownerDocument.defaultView?.cancelAnimationFrame(this.raf);
    this.raf = undefined;
    this.softwareHighResumeAt = 0;
    this.softwareHighPending = false;
    this.clock.resetTimestamp();
    this.wildfire.resetTimestamp();
    this.waterTimestamp = undefined;
    this.cloudTimestamp = undefined;
  }

  private shouldPaint(gl: WebGL2RenderingContext, timestamp: number): boolean {
    const changed =
      this.frame !== this.paintedFrame ||
      this.instances !== this.sceneInstances;
    const paintedAt = this.paintedAtmosphereAt;
    const paced =
      this.software &&
      this.graphicsQuality === "high" &&
      paintedAt !== undefined;
    const due =
      !paced ||
      (timestamp >= paintedAt + SOFTWARE_HIGH_FRAME_MS &&
        timestamp >= this.softwareHighResumeAt);
    // Check the previous draw before the pacing delay can hide a busy GPU.
    // Once the draw finishes, callbacks skipped for pacing aren't slow draws.
    if (!changed && !this.softwareHighPending && !due) return false;
    if (
      !changed &&
      this.animationFence &&
      gl.clientWaitSync(this.animationFence, 0, 0) === gl.TIMEOUT_EXPIRED
    ) {
      if (paced)
        this.softwareHighResumeAt = Math.max(
          this.softwareHighResumeAt,
          paintedAt + 2 * SOFTWARE_HIGH_FRAME_MS,
        );
      return false;
    }
    if (paced && this.softwareHighPending) {
      this.softwareHighPending = false;
      const elapsed = timestamp - paintedAt;
      if (elapsed >= 2 * SOFTWARE_HIGH_FRAME_MS) {
        // A forced game or camera paint still occupies the software renderer.
        // Carry interrupted recovery across consecutive late frames.
        const remaining = changed
          ? Math.max(0, this.softwareHighResumeAt - paintedAt)
          : 0;
        this.softwareHighResumeAt =
          timestamp + Math.min(remaining + elapsed, SOFTWARE_HIGH_MAX_YIELD_MS);
        return changed;
      }
    }
    return changed || due;
  }

  private animate = (timestamp: number): void => {
    this.raf = undefined;
    if (!this.isVisible() || this.disposed || this.state !== "ready") return;
    const started = performance.now();
    try {
      const gl = this.gl!;
      if (!this.shouldPaint(gl, timestamp)) {
        this.schedule();
        return;
      }
      if (this.animationFence) {
        gl.deleteSync(this.animationFence);
        this.animationFence = null;
      }
      this.storageAllocated = false;
      // Camera and simulation updates can arrive before the same paint. Only
      // prepare the scene that will actually be submitted, including on reveal.
      this.prepareScene(this.frame!);
      if (this.state !== "ready") return;
      const shaders = this.shadersForFrame(gl);
      const allowed = this.allowsMotion();
      const moving = allowed && this.motionItems.length > 0;
      const waterMoves =
        allowed && shaders.quality === "high" && this.surfaceWaterVisible;
      const playbackRate = this.frame!.playbackRate;
      this.clock.tick(timestamp, moving, playbackRate);
      this.wildfire.tick(timestamp, allowed, playbackRate);
      if (waterMoves && this.waterTimestamp !== undefined) {
        const elapsed = Math.max(0, timestamp - this.waterTimestamp);
        this.waterPhase =
          (this.waterPhase + elapsed * 0.0016 * Math.min(2, playbackRate)) %
          MOTION_CYCLE;
      }
      this.waterTimestamp = waterMoves ? timestamp : undefined;
      const atmosphere = this.atmosphereAt(timestamp);
      const cloudShadow =
        shaders.quality === "high" && this.hasLandBatch
          ? cloudShadowStrength(atmosphere)
          : undefined;
      const cloudMoves =
        allowed &&
        !!cloudShadow &&
        cloudShadow[1] > 0.005 &&
        atmosphere.wind > 0;
      if (cloudMoves && this.cloudTimestamp !== undefined) {
        const elapsed = Math.max(0, timestamp - this.cloudTimestamp);
        this.cloudTravel =
          (this.cloudTravel +
            elapsed * 0.0004 * atmosphere.wind * Math.min(2, playbackRate)) %
          CLOUD_SHADOW_PERIOD;
      }
      this.cloudTimestamp = cloudMoves ? timestamp : undefined;
      this.draw(moving, atmosphere, shaders, cloudShadow);
      this.paintedAtmosphereAt = timestamp;
      this.frameMs = performance.now() - started;
      if (this.readyPending) {
        this.readyPending = false;
        this.setState("ready");
      }
      if (
        moving ||
        waterMoves ||
        cloudMoves ||
        (allowed && this.wildfire.count) ||
        this.atmosphereTransition
      ) {
        this.softwareHighPending = this.software && shaders.quality === "high";
        if (!this.softwareHighPending) this.softwareHighResumeAt = 0;
        this.animationFence =
          gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? null;
        if (this.animationFence) gl.flush();
        this.schedule();
      } else {
        this.softwareHighResumeAt = 0;
      }
    } catch (_error) {
      this.fail();
    }
  };

  private atmosphereAt(timestamp: number): PaintedAtmosphere {
    const { lighting, weather } = this.frame!;
    const target = {
      lighting,
      cloud: weather?.cloud ?? 0,
      wind: weather?.wind ?? 0,
      waterLevel: weather?.waterLevel ?? 0.5,
      snowpack: weather?.snowpack ?? 0,
      dryness: weather?.dryness ?? 0,
      rain: weather?.rain ?? 0,
    };
    const transition = this.atmosphereTransition;
    if (!transition) return this.heldAtmosphere ?? target;
    const fraction =
      Math.max(0, timestamp - transition.started) / transition.duration;
    if (fraction >= 1) {
      this.atmosphereTransition = undefined;
      return target;
    }
    const from = transition.from;
    const blend = (start: number, end: number) =>
      start + (end - start) * fraction;
    return {
      lighting: interpolateMapLighting(from.lighting, lighting, fraction),
      cloud: blend(from.cloud, target.cloud),
      wind: blend(from.wind, target.wind),
      waterLevel: blend(from.waterLevel, target.waterLevel),
      snowpack: blend(from.snowpack, target.snowpack),
      dryness: blend(from.dryness, target.dryness),
      rain: blend(from.rain, target.rain),
    };
  }

  private createMesh(mesh: MapMesh): GpuMesh {
    const gl = this.gl!;
    let vao: WebGLVertexArrayObject | null = null;
    let vertices: WebGLBuffer | null = null;
    let instances: WebGLBuffer | null = null;
    try {
      vao = gl.createVertexArray();
      vertices = gl.createBuffer();
      instances = gl.createBuffer();
      if (!vao || !vertices || !instances)
        throw new Error("Map mesh allocation failed");
      const count = mesh.positions.length / 3;
      const finishes = mesh.finishes;
      const colorSize = finishes ? 4 : 3;
      const axes = mesh.trackerAxes;
      const stride = 6 + colorSize + (axes ? 3 : 0);
      const data = new Float32Array(count * stride);
      for (let vertex = 0; vertex < count; vertex++) {
        const offset = vertex * 3;
        const start = vertex * stride;
        data.set(mesh.positions.subarray(offset, offset + 3), start);
        data.set(mesh.normals.subarray(offset, offset + 3), start + 3);
        data.set(mesh.colors.subarray(offset, offset + 3), start + 6);
        if (finishes) data[start + 9] = finishes[vertex];
        if (axes)
          data.set(axes.subarray(offset, offset + 3), start + 6 + colorSize);
      }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      this.storageAllocated = true;
      for (let attribute = 0; attribute < 3; attribute++) {
        gl.enableVertexAttribArray(attribute);
        gl.vertexAttribPointer(
          attribute,
          attribute === 2 ? colorSize : 3,
          gl.FLOAT,
          false,
          stride * 4,
          attribute * 12,
        );
      }
      if (axes) {
        gl.enableVertexAttribArray(9);
        gl.vertexAttribPointer(
          9,
          3,
          gl.FLOAT,
          false,
          stride * 4,
          (6 + colorSize) * 4,
        );
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      for (let column = 0; column < 6; column++) {
        const attribute = 3 + column;
        gl.enableVertexAttribArray(attribute);
        gl.vertexAttribPointer(
          attribute,
          4,
          gl.FLOAT,
          false,
          INSTANCE_FLOATS * 4,
          column * 16,
        );
        gl.vertexAttribDivisor(attribute, 1);
      }
      gl.bindVertexArray(null);
      return { vao, vertices, instances, count, capacity: 0 };
    } catch (error) {
      if (vao) gl.deleteVertexArray(vao);
      if (vertices) gl.deleteBuffer(vertices);
      if (instances) gl.deleteBuffer(instances);
      throw error;
    }
  }

  private updateReservoirLevels(instances: readonly MapInstance[]): boolean {
    const scene = this.sceneInstances;
    if (!scene || instances.length !== scene.length) return false;
    const updates = new Map<string, MapInstance>();
    for (let index = 0; index < instances.length; index++) {
      const previous = scene[index];
      const next = instances[index];
      if (previous === next) continue;
      if (
        previous.id !== next.id ||
        previous.model !== next.model ||
        previous.position !== next.position ||
        previous.fog !== next.fog ||
        previous.active !== next.active ||
        previous.frost !== next.frost ||
        previous.producing !== next.producing ||
        previous.onPlayerGrid !== next.onPlayerGrid ||
        previous.motionKey !== next.motionKey ||
        previous.shore !== next.shore ||
        previous.cornerFog !== next.cornerFog ||
        previous.riverCurrent !== next.riverCurrent ||
        previous.spillwayActive !== next.spillwayActive ||
        previous.wildfire !== next.wildfire
      )
        return false;
      if (previous.waterLevel !== next.waterLevel) updates.set(next.id, next);
    }
    if (updates.size === 0) return true;

    // Keep the static geometry and its GPU buffers when only reservoir fill changes.
    for (const batch of this.waterBatches) {
      let data: Float32Array | undefined;
      for (let index = 0; index < batch.items.length; index++) {
        const item = batch.items[index];
        if (!hasReservoirLevel(item.part)) continue;
        const updated = updates.get(item.instance.id);
        if (!updated) continue;
        item.instance = updated;
        this.pose(item);
        data ??= batch.data.slice();
        data.set(item.pose, index * INSTANCE_FLOATS);
      }
      if (data) batch.data = data;
    }
    return true;
  }

  private buildScene(frame: MapFrame): void {
    this.sceneFrame = frame;
    this.sceneHasHail = false;
    const used = new Set<MapMesh>();
    const nightLights: RenderItem[] = [];
    this.hasFacilityNightLights = false;
    const grouped = {
      receivers: new Map<MapMesh, RenderItem[]>(),
      water: new Map<MapMesh, RenderItem[]>(),
      relief: new Map<MapMesh, RenderItem[]>(),
      opaque: new Map<MapMesh, RenderItem[]>(),
      borderGlow: new Map<MapMesh, RenderItem[]>(),
      borders: new Map<MapMesh, RenderItem[]>(),
      shadows: new Map<MapMesh, RenderItem[]>(),
      contacts: new Map<MapMesh, RenderItem[]>(),
      nightLights: new Map<MapMesh, RenderItem[]>(),
      transparent: new Map<MapMesh, RenderItem[]>(),
    };
    this.motionItems = [];
    this.trackerBatches = [];
    this.waterBatches = [];
    this.surfaceWater = [];
    this.sceneInstanceCount = 0;
    let hailBudget: number =
      frame.width <= 600 ? HAILSTONE_LIMIT.mobile : HAILSTONE_LIMIT.desktop;
    try {
      for (const instance of this.instances) {
        const hail = instance.model.key === HAIL_MODEL_KEY;
        this.sceneHasHail ||= hail;
        if (hail && hailBudget === 0) continue;
        const center = projectPoint(instance.position, frame);
        // Keep first-use ordering inside the original batch window. Dropping
        // the first copy of a shared mesh must not reorder coplanar pixels.
        const windowRadius = hail
          ? 1.25
          : MAX_SHADOW_REACH +
            Math.max(instance.model.height, instance.model.footprint);
        const outside = Math.max(
          -center.x,
          center.x - frame.width,
          -center.y,
          center.y - frame.height,
        );
        const scale = Math.abs(frame.scale);
        if (outside > (windowRadius * HEX_WIDTH + CAMERA_OVERSCAN) * scale)
          continue;
        const visible =
          hail ||
          // Match TerritoryHexMap's mounted artwork during a pan: one hex,
          // plus a quarter each for the cull buffer and camera travel.
          outside <= (HEX_WIDTH + CAMERA_OVERSCAN) * scale ||
          outside <=
            (cullRadius(instance, windowRadius) * HEX_WIDTH + CAMERA_OVERSCAN) *
              scale;
        if (visible) this.sceneInstanceCount++;
        let hasSurfaceWater = false;
        for (const part of instance.model.parts) {
          if (hail) {
            if (hailBudget === 0) break;
            hailBudget--;
          }
          if (part.hideWhenInactive && !instance.active) continue;
          hasSurfaceWater ||= rippleSurface(part.material);
          let item: RenderItem | undefined;
          if (visible) {
            item = { instance, part, pose: new Float32Array(INSTANCE_FLOATS) };
            this.pose(item);
            if (usesMotionClock(part) && instance.active)
              this.motionItems.push(item);
          }
          const add = (pass: Map<MapMesh, RenderItem[]>) => {
            let items = pass.get(part.mesh);
            if (!items) {
              items = [];
              pass.set(part.mesh, items);
            }
            if (item) items.push(item);
          };
          if (part.material === "map-border-glow") add(grouped.borderGlow);
          else if (part.material === "map-border") add(grouped.borders);
          else if (part.material === "contact-shadow") add(grouped.contacts);
          else if (part.motion === "steam") add(grouped.transparent);
          else if (part.receivesShadow)
            add(
              rippleSurface(part.material) ? grouped.water : grouped.receivers,
            );
          else if (part.terrainRelief) add(grouped.relief);
          else add(grouped.opaque);
          if (part.castsShadow && part.motion !== "steam") add(grouped.shadows);
        }
        if (hasSurfaceWater) this.surfaceWater.push(instance);
        const lights = instance.model.nightLights;
        if (lights && instance.fog === 0) {
          const city = lights.source === "city";
          // A motion key exists only for facilities with disclosed operating data.
          const powered = city
            ? instance.onPlayerGrid
            : instance.active && instance.motionKey;
          if (powered)
            for (const [position, radiusX, radiusZ, strength] of lights.pools) {
              const pose = new Float32Array(INSTANCE_FLOATS);
              pose[0] = radiusX;
              pose[5] = 1;
              pose[10] = radiusZ;
              pose[12] = instance.position[0] + position[0];
              pose[13] = instance.position[1] + position[1];
              pose[14] = instance.position[2] + position[2];
              pose[15] = 1;
              pose[17] = strength;
              pose[20] = city ? 1 : 0;
              pose[22] = NIGHT_LIGHT_POOL_MATERIAL;
              nightLights.push({ instance, part: NIGHT_LIGHT_POOL_PART, pose });
              this.hasFacilityNightLights ||= !city;
            }
        }
      }
      if (nightLights.length)
        grouped.nightLights.set(NIGHT_LIGHT_POOL_PART.mesh, nightLights);
      const shared = new Map<GpuMesh, Batch[]>();
      this.hasLandBatch = false;
      for (const name of Object.keys(grouped) as (keyof Passes)[]) {
        const batches: Batch[] = [];
        for (const [source, items] of grouped[name]) {
          if (!items.length) continue;
          let mesh = this.meshes.get(source);
          if (!mesh) {
            mesh = this.createMesh(source);
            this.meshes.set(source, mesh);
          }
          used.add(source);
          const candidates = shared.get(mesh) ?? [];
          const existing = candidates.find(
            (batch) =>
              batch.items.length === items.length &&
              batch.items.every((item, index) => item === items[index]),
          );
          if (existing) {
            batches.push(existing);
            continue;
          }
          const data = new Float32Array(items.length * INSTANCE_FLOATS);
          for (let index = 0; index < items.length; index++)
            data.set(items[index].pose, index * INSTANCE_FLOATS);
          const batch: Batch = {
            mesh,
            items,
            data,
            hasOcean: items.some(
              (item) => item.part.material === "ocean-water",
            ),
            animated: items.some(
              ({ part, instance }) => usesMotionClock(part) && instance.active,
            ),
            revision: this.poseRevision,
          };
          if (items[0].part.motion === "tracker")
            this.trackerBatches.push(batch);
          if (items.some((item) => hasReservoirLevel(item.part)))
            this.waterBatches.push(batch);
          if (!batch.hasOcean) this.hasLandBatch = true;
          candidates.push(batch);
          shared.set(mesh, candidates);
          batches.push(batch);
        }
        this.passes[name] = batches;
      }
      // Bound the warm cache, without discarding any mesh needed by the visible scene.
      let unused = this.meshes.size - used.size;
      for (const [key, mesh] of this.meshes) {
        if (unused <= RETAINED_MESHES) break;
        if (!used.has(key)) {
          this.deleteMesh(mesh);
          this.meshes.delete(key);
          unused--;
        }
      }
    } catch (_error) {
      this.fail();
    }
  }

  private pose(item: RenderItem): void {
    const { instance, part, pose } = item;
    const phase =
      this.clock.phase(instance.motionKey ?? instance.id) +
      (part.phaseOffset ?? 0) * MOTION_CYCLE;
    let angle = 0,
      scale = 1,
      shiftX = 0,
      rise = 0,
      shiftZ = 0,
      alpha = 1,
      glow = 0;
    switch (part.motion) {
      case "tracker":
        angle = this.trackerAngle;
        break;
      case "rotor":
        angle = rotorAngle(phase);
        break;
      case "sway":
        angle = Math.sin(phase) * 0.045;
        break;
      case "steam": {
        const cycle = (((phase / MOTION_CYCLE) % 1) + 1) % 1;
        scale = 0.65 + cycle * 0.65;
        rise = cycle * 0.28;
        alpha = (1 - cycle) * 0.65;
        break;
      }
      case "flow": {
        const [x, y, z] = part.flowAmplitude ?? DEFAULT_FLOW_AMPLITUDE;
        const wave = Math.sin(phase);
        shiftX = x * wave;
        rise = y * wave;
        shiftZ = z * wave;
        break;
      }
      case "pulse":
        glow = (1 + Math.sin(phase)) * 0.07;
        break;
      case "hail": {
        const age = hailstoneAge(phase);
        angle = phase * 5;
        rise = hailstoneRise(age);
        // Shrink into the air on spawning and into the ground after settling.
        scale = Math.min(1, age / 0.05, (1 - age) / 0.125);
        glow = 0.26;
        break;
      }
    }
    const c = Math.cos(angle) * scale,
      s = Math.sin(angle) * scale;
    pose.fill(0);
    pose[0] = c;
    pose[1] = s;
    pose[4] = -s;
    pose[5] = c;
    pose[8] = part.trackerSkew ?? 0;
    pose[10] = scale;
    pose[15] = 1;
    pose[12] = instance.position[0] + (part.position?.[0] ?? 0) + shiftX;
    const watershed = usesWatershedLevel(part, instance);
    const sharedReservoir =
      part.material === "watershed-water" && part.waterLevelRange !== undefined;
    const waterOffset =
      part.waterLevelRange && !watershed
        ? waterLevelOffset(part.waterLevelRange, instance.waterLevel)
        : 0;
    pose[13] =
      instance.position[1] + (part.position?.[1] ?? 0) + rise + waterOffset;
    pose[14] = instance.position[2] + (part.position?.[2] ?? 0) + shiftZ;
    pose[16] = FOG_MIX[instance.fog];
    pose[17] = alpha;
    // Terrain has no glow. Negative values carry six packed corner samples
    // without widening the instance buffer or displacing frost/shore masks.
    if (instance.cornerFog && part.position) {
      pose[3] = part.position[0];
      pose[11] = part.position[2];
    }
    pose[18] = instance.cornerFog ? -instance.cornerFog : glow;
    const facility =
      part.material === "facility-surface" ||
      part.material === "facility-window";
    const cityWindow = part.material === "city-window";
    const cityAvenue = part.material === "city-avenue";
    // The Golden Gate span uses avenue lighting. Leave its headlands and
    // the service-dependent lamps on all landmarks at normal brightness.
    const landmark =
      instance.id.startsWith("landmark:") && !part.terrainRelief && !cityWindow;
    const highlight = landmark || (facility && instance.active);
    // Fog still caps saturation outside the clear owned foreground.
    const saturation = highlight
      ? instance.fog === 0
        ? 1.3
        : 1
      : facility
        ? 0.78
        : 1;
    pose[19] = FOG_SATURATION[instance.fog] * saturation;
    pose[20] = (
      cityWindow || cityAvenue
        ? instance.onPlayerGrid
        : part.material === "facility-window" && instance.producing
    )
      ? 1
      : 0;
    if (part.material === "reservoir-water")
      pose[20] = instance.waterLevel ?? 0;
    if (part.material === "river-water") pose[20] = instance.riverCurrent ?? 0;
    if (part.material === "spillway-water")
      pose[20] = part.spillwayBearing ?? 0;
    pose[21] =
      part.material === "river-water" &&
      part.spillwayBearing !== undefined &&
      instance.spillwayActive
        ? part.spillwayBearing - TAILWATER_BEARING_OFFSET
        : (part.reservoirBearing ?? (highlight ? 1.14 : 1));
    if (sharedReservoir && !watershed) {
      pose[20] = RIVER_FIXED_HEIGHT;
      // Shared basins have no spillway bearing. Use that slot to fade
      // the stream's dry-water relief with storage instead of the weather.
      pose[21] = waterLevelOffset([0, 1], instance.waterLevel);
    }
    pose[22] =
      part.material === "water"
        ? 1
        : part.material === "watershed-water"
          ? sharedReservoir
            ? RIVER_WATER_MATERIAL
            : 2
          : part.material === "mountain"
            ? 3
            : part.material === "map-border"
              ? MAP_BORDER_MATERIAL
              : part.material === "map-border-glow"
                ? MAP_BORDER_GLOW_MATERIAL
                : cityWindow
                  ? CITY_WINDOW_MATERIAL
                  : part.material === "river-water"
                    ? RIVER_WATER_MATERIAL
                    : part.material === "ocean-water"
                      ? OCEAN_WATER_MATERIAL
                      : part.material === "reservoir-water"
                        ? RESERVOIR_WATER_MATERIAL
                        : part.material === "spillway-water"
                          ? SPILLWAY_WATER_MATERIAL
                          : part.material === "freshwater-ground"
                            ? FRESHWATER_GROUND_MATERIAL
                            : part.material === "forest-canopy"
                              ? FOREST_CANOPY_MATERIAL
                              : part.material === "hill"
                                ? HILL_MATERIAL
                                : facility
                                  ? FACILITY_SURFACE_MATERIAL
                                  : instance.id.startsWith("terrain:") ||
                                      instance.id.startsWith("coast:")
                                    ? TERRAIN_SURFACE_MATERIAL
                                    : instance.id.startsWith("wires:")
                                      ? GRID_CONDUCTOR_MATERIAL
                                      : 0;
    if (part.material === "contact-shadow") pose[22] = CONTACT_SHADOW_MATERIAL;
    if (cityAvenue) pose[22] = CITY_AVENUE_MATERIAL;
    // Water reuses the frost slot for shoreline data.
    pose[23] =
      pose[22] === OCEAN_WATER_MATERIAL
        ? (instance.shore ?? 0)
        : isRiverWater(part.material) || sharedReservoir
          ? 0
          : instance.frost &&
              pose[22] !== 1 &&
              pose[22] !== 2 &&
              pose[22] !== SPILLWAY_WATER_MATERIAL
            ? 1
            : 0;
  }

  private draw(
    moving: boolean,
    atmosphere: PaintedAtmosphere,
    { quality, primary, land }: MapShaders,
    cloudShadow: readonly [attenuation: number, contrast: number] | undefined,
  ): void {
    const { lighting } = atmosphere;
    const gl = this.gl!,
      frame = this.frame!;
    if (moving) {
      for (const item of this.motionItems) this.pose(item);
      this.poseRevision++;
    }
    // Follow painted sunlight, including transitions, without scheduling any frames.
    // The mirrored moon arc must not turn the panels at night.
    if (this.trackerBatches.length) {
      const [x, y] = lighting.direction;
      const limit = Math.PI / 3;
      const angle =
        Math.max(-limit, Math.min(limit, Math.atan2(-x, y))) *
        (1 - lighting.night);
      if (angle !== this.trackerAngle) {
        this.trackerAngle = angle;
        // All rows share the rotation. Keep translations and material data intact.
        const c = Math.cos(angle),
          s = Math.sin(angle);
        for (const batch of this.trackerBatches) {
          for (const [index, { pose }] of batch.items.entries()) {
            pose[0] = pose[5] = c;
            pose[1] = s;
            pose[4] = -s;
            batch.data.set(pose, index * INSTANCE_FLOATS);
          }
          batch.revision++;
        }
      }
    }
    // Keep compact Low maps at CSS resolution. The DOM controls and camera
    // projection still use the same CSS coordinates, independent of GL pixels.
    const compactLow =
      frame.graphicsQuality !== "high" &&
      Math.min(frame.width, frame.height) <= 600;
    const maxDpr = compactLow ? 1 : frame.width <= 600 ? 1.5 : 2;
    const deviceDpr = Math.max(0.25, Math.min(frame.dpr || 1, maxDpr));
    const maxPixels = this.software
      ? SOFTWARE_MAX_PIXELS
      : quality === "high"
        ? HIGH_MAX_PIXELS
        : MAX_PIXELS;
    const budgetDpr = Math.sqrt(maxPixels / (frame.width * frame.height));
    const dpr = Math.min(deviceDpr, budgetDpr);
    const width = Math.max(1, Math.floor(frame.width * dpr)),
      height = Math.max(1, Math.floor(frame.height * dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      if (this.canvas.width !== width) this.canvas.width = width;
      if (this.canvas.height !== height) this.canvas.height = height;
      this.storageAllocated = true;
    }
    gl.viewport(0, 0, width, height);
    const background: Vec3 = [
      frame.background[0] +
        (NIGHT_BACKGROUND[0] - frame.background[0]) * lighting.night,
      frame.background[1] +
        (NIGHT_BACKGROUND[1] - frame.background[1]) * lighting.night,
      frame.background[2] +
        (NIGHT_BACKGROUND[2] - frame.background[2]) * lighting.night,
    ];
    gl.clearColor(...background, 1);
    gl.clearDepth(1);
    gl.clearStencil(0);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.stencilMask(0xff);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    const prepare = (program: MapShader) => {
      const { uniforms } = program;
      gl.useProgram(program.program);
      gl.uniformMatrix4fv(uniforms.projection, false, this.projection);
      gl.uniform3f(uniforms.light, ...lighting.direction);
      gl.uniform3f(uniforms.lightColor, ...lighting.color);
      gl.uniform4f(
        uniforms.weather,
        atmosphere.cloud,
        atmosphere.wind,
        atmosphere.waterLevel,
        atmosphere.snowpack,
      );
      gl.uniform1f(uniforms.dryness, atmosphere.dryness);
      if (quality === "high") {
        gl.uniform1f(uniforms.surfaceRain, atmosphere.rain);
        gl.uniform1f(uniforms.waterPhase, this.waterPhase);
        if (cloudShadow)
          gl.uniform3f(uniforms.cloudShadow, ...cloudShadow, this.cloudTravel);
      }
      const [lx, ly, lz] = lighting.direction;
      const halfY = ly + CAMERA_SIN,
        halfZ = lz + CAMERA_COS;
      const halfLength = Math.hypot(lx, halfY, halfZ) || 1;
      gl.uniform3f(
        uniforms.waterHalfVector,
        lx / halfLength,
        halfY / halfLength,
        halfZ / halfLength,
      );
      gl.uniform3f(uniforms.background, ...background);
      gl.uniform1f(uniforms.ambient, lighting.ambient);
      gl.uniform1f(uniforms.night, lighting.night);
      gl.uniform1f(uniforms.cityService, frame.cityService);
      gl.uniform1f(uniforms.shadowAlpha, lighting.shadow);
    };
    prepare(primary);
    if (land) prepare(land);
    let bound = land ?? primary;
    let boundShadow: boolean | undefined;
    const bind = (batch: Batch, shadow: boolean) => {
      const program = batch.hasOcean ? primary : (land ?? primary);
      if (bound !== program) {
        gl.useProgram(program.program);
        bound = program;
        boundShadow = undefined;
      }
      if (shadow !== boundShadow) {
        gl.uniform1i(program.uniforms.shadow, shadow ? 1 : 0);
        boundShadow = shadow;
      }
    };
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.enable(gl.STENCIL_TEST);
    gl.stencilFunc(gl.ALWAYS, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    this.drawCalls = 0;
    this.triangles = 0;
    this.drawBatches(this.passes.receivers, bind, false);
    if (this.passes.water.length) {
      // A flat shadow projection crosses the lowered water at the wrong
      // height, outlining banks and dams as the sun moves. Water still
      // reflects the sky while its shaded silhouette stays on the geometry.
      if (quality === "high") gl.stencilFunc(gl.ALWAYS, 0, 0xff);
      this.drawBatches(this.passes.water, bind, false);
    }
    gl.stencilMask(0);
    this.drawBatches(this.passes.relief, bind, false);
    const hasBorders =
      this.passes.borders.length || this.passes.borderGlow.length;
    if (!hasBorders) this.drawBatches(this.passes.opaque, bind, false);
    // Receiver value 1 becomes 2 on the first visible shadow fragment. Further
    // casters fail the stencil test: overlap never compounds the shadow alpha.
    gl.stencilMask(0xff);
    gl.stencilFunc(gl.EQUAL, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    this.drawBatches(this.passes.shadows, bind, true);
    gl.disable(gl.STENCIL_TEST);
    if (quality === "high") this.drawBatches(this.passes.contacts, bind, false);
    if (hasBorders) {
      // Borders mark the same ground hexes used for picking. Paint them on the
      // terrain image, not at an arbitrary height that could hide foreground
      // objects. Keep the terrain depth so objects still meet the land normally.
      gl.disable(gl.DEPTH_TEST);
      this.drawBatches(this.passes.borderGlow, bind, false);
      this.drawBatches(this.passes.borders, bind, false);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      this.drawBatches(this.passes.opaque, bind, false);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
    }
    if (
      quality === "high" &&
      lighting.night > NIGHT_LIGHT_TWILIGHT &&
      this.passes.nightLights.length &&
      (frame.cityService > 0 || this.hasFacilityNightLights)
    ) {
      // Keep building depth so the light cannot paint over walls or roofs.
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      this.drawBatches(this.passes.nightLights, bind, false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    this.drawBatches(this.passes.transparent, bind, false);
    if (this.wildfire.count) {
      if (this.wildfire.draw(gl, frame, this.projection))
        this.storageAllocated = true;
      this.drawCalls++;
      this.triangles += this.wildfire.count * 2;
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    // Check new GPU storage before publishing the paint. An instance update
    // fits in its existing buffer, and polling errors there would synchronize
    // with the GPU on every animated frame.
    if (
      (this.readyPending || this.storageAllocated) &&
      gl.getError() !== gl.NO_ERROR
    )
      throw new Error("Map GPU buffer upload or draw failed");
    this.frames++;
    this.graphicsQuality = quality;
    this.paintedAtmosphere = atmosphere;
    if (frame.width !== this.paintedFrame?.width)
      this.canvas.style.width = `${frame.width}px`;
    if (frame.height !== this.paintedFrame?.height)
      this.canvas.style.height = `${frame.height}px`;
    this.paintedFrame = frame;
    this.instanceCount = this.sceneInstanceCount;
  }

  private drawBatches(
    batches: readonly Batch[],
    bind: (batch: Batch, shadow: boolean) => void,
    shadow: boolean,
  ): void {
    const gl = this.gl!;
    for (const batch of batches) {
      bind(batch, shadow);
      const { mesh, items, data } = batch;
      if (batch.animated && batch.revision !== this.poseRevision) {
        for (let index = 0; index < items.length; index++)
          data.set(items[index].pose, index * INSTANCE_FLOATS);
        batch.revision = this.poseRevision;
      }
      gl.bindVertexArray(mesh.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.instances);
      if (mesh.capacity < items.length) {
        mesh.capacity = Math.max(1, mesh.capacity);
        while (mesh.capacity < items.length) mesh.capacity *= 2;
        gl.bufferData(
          gl.ARRAY_BUFFER,
          mesh.capacity * INSTANCE_FLOATS * 4,
          gl.DYNAMIC_DRAW,
        );
        this.storageAllocated = true;
      }
      if (
        mesh.uploadedData !== data ||
        mesh.uploadedRevision !== batch.revision
      ) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, data.length);
        mesh.uploadedData = data;
        mesh.uploadedRevision = batch.revision;
      }
      gl.drawArraysInstanced(gl.TRIANGLES, 0, mesh.count, items.length);
      this.drawCalls++;
      this.triangles += (mesh.count / 3) * items.length;
    }
  }

  private deleteMesh(mesh: GpuMesh): void {
    this.gl?.deleteVertexArray(mesh.vao);
    this.gl?.deleteBuffer(mesh.vertices);
    this.gl?.deleteBuffer(mesh.instances);
  }

  private fail(): void {
    if (this.gl?.isContextLost()) {
      this.loseContext();
      return;
    }
    this.cancelFrame();
    this.releaseResources(true);
    this.readyPending = false;
    this.setState("unavailable");
  }

  private releaseResources(deleteGpu: boolean): void {
    this.wildfire.release(this.gl, deleteGpu);
    if (deleteGpu && this.animationFence)
      this.gl?.deleteSync(this.animationFence);
    this.animationFence = null;
    if (deleteGpu) {
      for (const mesh of this.meshes.values()) this.deleteMesh(mesh);
      for (const shaders of [this.standardShaders, this.highShaders]) {
        if (shaders) {
          this.gl?.deleteProgram(shaders.primary.program);
          if (shaders.land) this.gl?.deleteProgram(shaders.land.program);
        }
      }
    }
    this.meshes.clear();
    this.paintedFrame = undefined;
    this.sceneFrame = undefined;
    this.sceneInstances = undefined;
    this.standardShaders = undefined;
    this.highShaders = undefined;
    this.passes = emptyPasses();
    this.motionItems = [];
    this.trackerBatches = [];
    this.waterBatches = [];
    this.surfaceWater = [];
    this.surfaceWaterVisible = false;
  }
}
