import { CAMERA_COS, CAMERA_SIN } from "./Projection";
import { FOOTHILL_RIM_ELEVATION } from "./HillModels";
import { STRUCTURE_FINISH } from "./StructureFinishes";

export const TERRAIN_SURFACE_MATERIAL = 14;
export const FRESHWATER_GROUND_MATERIAL = 13;
export const FACILITY_SURFACE_MATERIAL = 15;
export const GRID_CONDUCTOR_MATERIAL = 16;
export const CLOUD_SHADOW_PERIOD = 32;

/** High uses the same geometry and simulated sky as Standard. Frequencies are in tile units. */
export const HIGH_QUALITY_SURFACE = `
uniform float uSurfaceRain;
uniform float uWaterPhase;
uniform vec3 uCloudShadow; // broad attenuation, broken-cloud contrast, travel
const vec3 surfaceView = vec3(0.0, ${CAMERA_SIN.toFixed(8)}, ${CAMERA_COS.toFixed(8)});

float resolvedDetail(float footprint, float frequency) {
  return 1.0 - smoothstep(0.23, 0.65, footprint * frequency);
}

// Cubic value noise with its analytic slope paired with the sample.
vec3 materialNoise(vec2 point) {
  vec2 cell = floor(point);
  vec2 edge = fract(point);
  vec2 blend = edge * edge * (3.0 - 2.0 * edge);
  vec2 slope = 6.0 * edge * (1.0 - edge);
  float a = surfaceGrain(cell), b = surfaceGrain(cell + vec2(1.0, 0.0));
  float c = surfaceGrain(cell + vec2(0.0, 1.0)), d = surfaceGrain(cell + 1.0);
  float twist = a - b - c + d;
  return vec3(
    mix(mix(a, b, blend.x), mix(c, d, blend.x), blend.y),
    slope.x * (b - a + twist * blend.y),
    slope.y * (c - a + twist * blend.x)
  );
}

// Long dry shoulders broken up by narrower, greener swales. Bend the
// bands in world space so they cross hex edges without following the grid.
float groundCover(vec2 world, float footprint) {
  vec2 along = mat2(0.8, -0.6, 0.6, 0.8) * world;
  float bend = surfaceNoise(along * 1.7 + 13.0) - 0.5;
  vec2 slope = along * vec2(1.9, 3.7) + bend * vec2(-0.75, 1.4);
  float broad = surfaceNoise(slope);
  vec2 crossSlope = mat2(0.6, 0.8, -0.8, 0.6) * slope;
  float broken = surfaceNoise(crossSlope * 2.6 + 29.0) - 0.5;
  float drainage = abs(broad - 0.5 + broken * 0.24 * resolvedDetail(footprint, 10.0));
  return smoothstep(0.01, 0.35, drainage + bend * 0.18);
}

float twilightWarmth() {
  float lowSun = 1.0 - smoothstep(0.13, 0.37, uLight.y);
  float sunlight = smoothstep(0.06, 0.56, 1.0 - uNight);
  return lowSun * sunlight * (1.0 - 0.68 * uWeather.x);
}

// A broad, world-space cloud field follows the same wind over terrain and models.
float movingCloudCover(vec2 world) {
  const vec2 downwind = vec2(0.966, 0.259);
  vec2 axes = vec2(dot(world, downwind), dot(world, vec2(-downwind.y, downwind.x)));
  // The longer axis follows the wind and is the only axis that advances and wraps.
  vec2 point = axes * vec2(0.17, 0.34) + vec2(23.0 - uCloudShadow.z, 8.0);
  vec2 cell = floor(point);
  vec2 blend = smoothstep(vec2(0.0), vec2(1.0), fract(point));
  cell.x = mod(cell.x, ${CLOUD_SHADOW_PERIOD}.0);
  float nextX = mod(cell.x + 1.0, ${CLOUD_SHADOW_PERIOD}.0);
  float nearEdge = mix(surfaceGrain(cell), surfaceGrain(vec2(nextX, cell.y)), blend.x);
  float farEdge = mix(surfaceGrain(cell + vec2(0.0, 1.0)),
                      surfaceGrain(vec2(nextX, cell.y + 1.0)), blend.x);
  return smoothstep(0.32, 0.56, mix(nearEdge, farEdge, blend.y));
}

vec3 naturalSurfaceLit(vec3 base, vec3 normal, float footprint) {
  float material = vMaterial.z;
  bool mountain = material == 3.0;
  bool canopy = material == 9.0;
  bool ground = mountain || material == 10.0 ||
    material == ${FRESHWATER_GROUND_MATERIAL}.0 || material == ${TERRAIN_SURFACE_MATERIAL}.0;
  bool earth = ground || canopy;
  bool painted = material == ${STRUCTURE_FINISH.paintedMetal}.0;
  bool masonry = material == ${STRUCTURE_FINISH.masonry}.0;
  bool glass = material == ${STRUCTURE_FINISH.glass}.0;
  bool metal = painted || material == ${FACILITY_SURFACE_MATERIAL}.0;
  vec3 position = vSurfacePosition;
  vec2 site = position.xz + position.y * vec2(0.33, -0.51);
  float cloud = uWeather.x;
  float wet = uSurfaceRain * smoothstep(-0.05, 0.9, normal.y);
  float luma = dot(base, vec3(0.2126, 0.7152, 0.0722));
  float meadow = ground
    ? smoothstep(0.022, 0.068, base.g - base.r) * smoothstep(0.42, 0.90, normal.y)
    : 0.0;
  if (earth) {
    // Grade, slopes, and exposed banks use one world-space ground texture.
    // Rock strata and the canopy's needle pattern are separate surface details.
    float mottle = canopy ? surfaceNoise(site * 5.5) : groundCover(position.xz, footprint);
    float rockFace = mountain ? smoothstep(${FOOTHILL_RIM_ELEVATION}, 0.38, position.y) *
      smoothstep(0.08, 0.53, 1.0 - normal.y) : 0.0;
    float texture = (mottle - 0.5) * (canopy ? 0.38 : mix(0.10, 0.06, meadow));
    // Reserve granular highlights for needles and exposed rock.
    if (canopy || rockFace > 0.0) {
      float frequency = canopy ? 30.0 : 36.0;
      float detail = resolvedDetail(footprint, frequency) * (canopy ? 1.0 : rockFace);
      vec3 fleck = materialNoise((canopy ? site : position.xz) * frequency + 7.0);
      texture += (fleck.x - 0.5) * detail * (canopy ? 0.38 : 0.23);
      normal = normalize(normal - vec3(fleck.y, 0.0, fleck.z) * detail *
        (canopy ? 0.20 : 0.08));
    }
    if (rockFace > 0.0) {
      float face = dot(normal.xz, vec2(0.64, -0.77));
      float fracture = surfaceNoise(site * vec2(4.7, 2.1) + 36.0);
      float bedding = position.y * 37.0 + dot(position.xz, vec2(8.1, -7.0)) +
        fracture * 3.8;
      float broken = smoothstep(0.31, 0.73, fracture + face * 0.28);
      float ridgeFade = 1.0 - smoothstep(0.47, 0.88, position.y);
      float seam = smoothstep(0.57, 0.92, sin(bedding));
      float exposure = smoothstep(-0.67, 0.64, face + mottle - 0.47);
      texture += rockFace * (0.17 * (exposure - 0.5) -
        0.17 * seam * broken * ridgeFade * resolvedDetail(footprint, 12.0));
    }

    // Temperate turf shifts toward olive and sun-dried grass. Neutral snow
    // and the original regional dry/desert colors need little or no shift.
    float turf = smoothstep(0.015, 0.10, base.g - base.r);
    float ochre = canopy ? smoothstep(0.28, 0.72, mottle) : mottle;
    vec3 grassy = luma * mix(vec3(0.80, 0.85, 0.55), vec3(0.99, 0.89, 0.64), ochre);
    vec3 meadowTint = luma * mix(vec3(0.72, 0.93, 0.59), vec3(0.97, 1.0, 0.68), ochre);
    vec3 muted = mix(base, grassy, turf * (canopy ? 0.23 : 0.71));
    base = mix(muted, mix(base, meadowTint, 0.66), meadow);
    vec3 bedrock = mix(vec3(0.34, 0.32, 0.29), vec3(0.74, 0.71, 0.64), luma);
    base = mix(base, bedrock, rockFace * 0.32) * (1.0 + texture);
  } else {
    base = mix(base, vec3(luma), 0.11);
    if (masonry) {
      float weathering = surfaceNoise(site * vec2(10.0, 14.0)) - 0.5;
      base *= vec3(1.105, 1.015, 0.87) *
        (1.0 + weathering * 0.13 * resolvedDetail(footprint, 13.0));
    }
  }

  // Cool light from the sky and warmer upwelling light under the models.
  float hemi = 0.5 + 0.5 * normal.y;
  vec3 fill = mix(vec3(0.72, 0.67, 0.60), vec3(0.91, 1.02, 1.10), hemi);
  fill = mix(fill, vec3(0.66, 0.76, 1.0), uNight * 0.48);
  float sky = uAmbient * mix(0.63, 0.90, hemi);
  float sun = max(dot(normal, uLight), 0.0);
  float localShadow = 0.0;
  if (uCloudShadow.y > 0.0) localShadow = uCloudShadow.y * movingCloudCover(position.xz);
  float cloudShade = 1.0 - uCloudShadow.x - localShadow;
  // Apply broken-cloud shadow to direct glints and retain the existing overcast response.
  float directSpecular = sun * (1.0 - localShadow) * mix(1.0, 0.48, cloud);
  float key = (0.97 - uAmbient * 0.49) * sun * cloudShade;
  vec3 sunColor = mix(uLightColor, uLightColor * vec3(1.22, 0.92, 0.62), twilightWarmth());
  vec3 lit = base * (fill * sky + sunColor * key);
  lit *= 1.0 - wet * mix(earth ? 0.24 : 0.13, 0.15, meadow);
  float reflectedLight = max(dot(normal, uWaterHalfVector), 0.0);
  float glossy = mix(0.008, metal ? 0.10 : 0.058, wet);
  glossy += metal ? 0.024 : 0.0;
  float falloff = mix(15.0, 42.0, wet);
  if (painted) {
    // A broad satin highlight rather than a mirror finish on painted steel.
    falloff = mix(9.0, 24.0, wet);
    glossy += 0.046;
    lit = lit * 0.94 + fill * (0.029 + cloud * 0.036) * hemi * hemi * (1.0 - 0.78 * uNight);
  } else if (masonry) {
    falloff = mix(6.0, 16.0, wet);
    glossy *= 0.25;
  } else if (glass) {
    // Solar coatings keep the cells dark while reflecting cool sky at an angle.
    float grazing = 1.0 - clamp(dot(normal, surfaceView), 0.0, 1.0);
    vec3 reflection = mix(vec3(0.26, 0.48, 0.69), vec3(0.43, 0.54, 0.63), cloud);
    reflection *= mix(1.0, 0.18, uNight);
    vec3 cells = lit * vec3(0.53, 0.65, 0.81);
    lit = mix(cells, reflection, 0.13 + (0.50 * grazing + cloud * 0.09) * grazing);
    falloff = 48.0;
    glossy += 0.24;
  }
  lit += sunColor * pow(reflectedLight, falloff) * glossy * directSpecular;
  if (material == ${GRID_CONDUCTOR_MATERIAL}.0)
    lit = max(lit, base * uNight * vec3(0.59, 0.69, 0.85));
  return lit;
}

// Two wind-stretched swells and a fine crossing ripple. Each component has
// an integer phase multiplier so the CPU clock can wrap without a jump.
vec3 waveSurface(vec2 world, float footprint, float strength) {
  vec2 longWave = vec2(6.4, 14.7);
  vec2 shortWave = vec2(-16.1, 24.2);
  vec2 windRipple = vec2(34.7, 55.4);
  float swell = surfaceNoise(world * vec2(0.77, 0.44));
  float crossSea = surfaceNoise(world * vec2(0.63, 1.17) + 19.0);
  float longPhase = dot(world, longWave) + swell * 16.0 - uWaterPhase;
  float shortPhase = dot(world, shortWave) + crossSea * 18.0 - 3.0 * uWaterPhase;
  float finePhase = dot(world, windRipple) + (swell + crossSea) * 19.0 + 5.0 * uWaterPhase;
  float fine = resolvedDetail(footprint, 11.0);
  vec2 slope =
    longWave * cos(longPhase) * mix(0.004, 0.015, crossSea) * resolvedDetail(footprint, 2.6) +
    shortWave * cos(shortPhase) * mix(0.001, 0.006, swell) * resolvedDetail(footprint, 4.8) +
    windRipple * cos(finePhase) * 0.0015 * fine;
  return normalize(vec3(-slope.x * strength, 1.0, -slope.y * strength));
}

float stormWater() {
  return max(uSurfaceRain, 0.58 * smoothstep(0.43, 0.95, uWeather.x));
}

vec3 waterReflection(vec3 water, vec3 normal, float foam, float clarity) {
  vec3 reflection = reflect(-surfaceView, normal);
  float twilight = twilightWarmth();
  vec3 sunHorizon = mix(vec3(0.39, 0.57, 0.67), uLightColor, 0.36);
  sunHorizon = mix(sunHorizon, vec3(0.78, 0.52, 0.29), twilight * 0.71);
  vec3 zenith = mix(vec3(0.24, 0.46, 0.67), vec3(0.55, 0.63, 0.67), uWeather.x);
  vec3 sky = mix(sunHorizon, zenith, smoothstep(0.05, 0.92, reflection.y));
  sky = mix(vec3(0.32, 0.37, 0.40), sky, clarity);
  sky = mix(sky, vec3(0.18, 0.29, 0.48), uNight);
  float facing = 1.0 - clamp(dot(normal, surfaceView), 0.0, 1.0);
  float fresnel = 0.065 + (0.25 + 0.40 * clarity) * facing * facing * facing;
  float gloss = max(dot(normal, uWaterHalfVector), 0.0);
  float shine = pow(gloss, 26.0) * 0.095 + pow(gloss, 98.0) * 0.075;
  vec3 lit = mix(water, sky, fresnel * (1.0 - foam));
  vec3 sparkColor = mix(uLightColor, uLightColor * vec3(1.19, 0.91, 0.62), twilight);
  lit += sparkColor * shine * (1.0 - foam) * clarity * mix(1.0, 0.28, uNight);
  return mix(lit, vec3(0.89, 0.94, 0.92), foam);
}

vec3 freshWaterLit(vec3 base, vec3 slope, float footprint) {
  vec2 world = vSurfacePosition.xz;
  float current = surfaceNoise(world * vec2(5.0, 13.0));
  float detail = resolvedDetail(footprint, 14.0);
  float storm = stormWater();
  float clarity = 1.0 - storm * 0.86;
  float rippleStrength = (0.40 + uWeather.y * 0.42) * mix(0.48, 1.0, clarity);
  bool routed = vMaterial.z == 6.0 && vMaterial.w != 0.0;
  bool spillway = vMaterial.z == 12.0;
  // The two longitudinal frequencies repeat every eight routed steps, and
  // each phase multiplier is integral so the animation itself wraps cleanly.
  float streak = 0.0;
  float foam = 0.0;
  vec3 surface;
  if (routed || spillway) {
    float drift = vLocal.x * (spillway ? 78.0 : 13.351769) - uWaterPhase * (spillway ? 7.0 : 2.0);
    float thread = vLocal.y * (spillway ? 136.0 : 44.0) + sin(drift) * 0.62;
    float pulse = sin(vLocal.x * (spillway ? 117.0 : 27.488936) - 3.0 * uWaterPhase + thread * 0.1);
    float crest = cos(thread);
    float core = 1.0;
    if (routed) {
      core = 1.0 - smoothstep(0.019, 0.102, abs(vLocal.y));
      if (vMaterial.w < 0.0)
        core *= 1.0 - smoothstep(0.22, 1.0, vLocal.x - vMaterial.w - 1.0);
      streak = smoothstep(0.23, 0.88, crest) * max(0.0, pulse) * core;
    } else {
      float patches = crest * (0.59 + 0.41 * pulse);
      streak = patches;
      float aeration = 0.68 + 0.20 * current;
      foam = smoothstep(0.18, 0.72, patches + (current - 0.25) * 0.31) *
        aeration * core * detail;
    }
    surface = vec3(0.10 * cos(drift) * core, 1.0, streak * -0.17) * vec3(rippleStrength, 1.0, rippleStrength);
  } else {
    // Standing water has low-amplitude, slowly changing reflections.
    float pool = sin(dot(world, vec2(37.0, 28.0)) - uWaterPhase + current * 5.0);
    surface = vec3(pool * rippleStrength * 0.13 * detail, 1.0, pool * rippleStrength * 0.08 * detail);
  }
  // Only the near-dam plume disturbs the ordinary river shading. The bank
  // and outlet outside this envelope keep the same moving normals and tint.
  if (vTailwater.x > 0.117 && vTailwater.x < 0.258) {
    float reach = min((vTailwater.x - 0.117) / 0.113, 1.0);
    float crossflow = vTailwater.y - 0.034 * reach * reach;
    float width = mix(0.054, 0.128, reach);
    float flank = abs(crossflow) + 0.18 * crossflow;
    if (flank < width) {
      float core = smoothstep(0.117, 0.166, vTailwater.x) *
        (1.0 - smoothstep(0.199, 0.258, vTailwater.x)) *
        (1.0 - smoothstep(width * 0.41, width, flank));
      float drift = vTailwater.x * 78.0 - 7.0 * uWaterPhase;
      float thread = crossflow * 104.0 + sin(drift) * 0.62;
      float pulse = sin(vTailwater.x * 117.0 - 3.0 * uWaterPhase + thread * 0.1);
      float patches = mix(cos(thread) * (0.59 + 0.41 * pulse), pulse, 0.16);
      surface.xz = mix(surface.xz, vec2(0.10 * cos(drift), -0.17 * patches) * rippleStrength, core);
      streak = mix(streak, patches * 0.55, core);
      foam = smoothstep(0.18, 0.72, patches + (current - 0.25) * 0.31) *
        (0.75 + 0.20 * current) * core * detail;
    }
  }
  vec3 normal = normalize(surface + slope * 0.46);
  vec3 water = base * vec3(0.48, 0.73, 0.72) * (0.84 + current * 0.20);
  water = mix(water, vec3(0.10, 0.25, 0.30), 0.16);
  water = mix(water, vec3(0.13, 0.30, 0.37), uNight * 0.42);
  water = mix(water, water * 0.46 + vec3(0.037, 0.038, 0.027), storm * 0.82);
  vec3 streakTint = routed
    ? vec3(0.047, 0.066, 0.067) * mix(0.50, 1.0, clarity)
    : vec3(0.025, 0.037, 0.035) * clarity;
  water += streakTint * streak * detail;
  float rainRipple = sin(dot(world, vec2(65.0, -34.0)) + current * 14.0 - uWaterPhase * 7.0);
  water += vec3(0.009, 0.015, 0.017) * uSurfaceRain * rainRipple * detail;
  return waterReflection(water, normal, foam * mix(0.5, 1.0, clarity), clarity);
}
`;
