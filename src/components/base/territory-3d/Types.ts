import type { RegionalGroundClimate } from "../../../data/RegionalGeography";
import type { TerrainType } from "../../../Types";
import type { MapWeather } from "./MapWeather";

export type Vec3 = readonly [number, number, number];
export type RGB = readonly [number, number, number];

/** Unindexed triangles in tile-width units; y is physical height. */
export interface MapMesh {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  /** Optional face finish on each vertex of an authored High Quality mesh. */
  finishes?: Uint8Array;
  /** Per vertex, the row X intercept, axle height and local grade along Z. */
  trackerAxes?: Float32Array;
}
export type MapMotion =
  "tracker" | "rotor" | "steam" | "flow" | "pulse" | "sway" | "hail";
export interface ModelPart {
  mesh: MapMesh;
  material?:
    | "facility-surface"
    | "facility-window"
    | "city-window"
    | "city-avenue"
    | "contact-shadow"
    | "water"
    | "ocean-water"
    | "watershed-water"
    | "river-water"
    | "reservoir-water"
    | "spillway-water"
    | "freshwater-ground"
    | "hill"
    | "mountain"
    | "forest-canopy"
    | "map-border"
    | "map-border-glow";
  /** Tile-width offsets at empty and full storage, respectively. */
  waterLevelRange?: readonly [empty: number, full: number];
  /** Wall bearing in radians, used to blend a reservoir around the abutments. */
  reservoirBearing?: number;
  /** Downhill bearing of a spillway or its receiving surface in radians. */
  spillwayBearing?: number;
  position?: Vec3;
  motion?: MapMotion;
  /** Horizontal offset per unit of Z along a tracker row. */
  trackerSkew?: number;
  /** Peak flow displacement along each model axis. */
  flowAmplitude?: Vec3;
  phaseOffset?: number;
  hideWhenInactive?: boolean;
  castsShadow?: boolean;
  receivesShadow?: boolean;
  /** Opaque land detail drawn beneath ground-aligned map outlines. */
  terrainRelief?: true;
}
export interface ContactFootprint {
  rowCenters?: readonly number[];
  skew?: number;
  x: number;
  z: number;
  halfWidth: number;
  halfDepth: number;
}
export type MapLightPool = readonly [
  position: Vec3,
  radiusX: number,
  radiusZ: number,
  strength: number,
];
export interface MapModel {
  key: string;
  parts: readonly ModelPart[];
  terminals: readonly Vec3[];
  footprint: number;
  height: number;
  /** Ground contact of the primary bearing structure, excluding its feeder yard. */
  contactFootprint?: ContactFootprint;
  /** Soft local lighting for High Quality. The pools do not change physical bounds. */
  nightLights?: {
    source: "city" | "facility";
    pools: readonly MapLightPool[];
  };
  /** Center ground elevation for an occupant on raised terrain. */
  supportY?: number;
  /** Sampled from the same terminals and segments that build a grouped conductor mesh. */
  connections?: readonly MapWireConnection[];
}
export interface MapWireConnection {
  from: string;
  to: string;
  kind: "overhead" | "submerged";
  start: Vec3;
  end: Vec3;
  midY: number;
  lowY: number;
}
export interface HillSite {
  q: number;
  r: number;
  terrainAt: ReadonlyMap<string, TerrainType>;
}
export interface TerrainModelOptions {
  graphicsQuality?: "standard" | "high";
  groundClimate?: RegionalGroundClimate;
  hillSite?: HillSite;
  weather?: "scorched";
  /** Zero for untouched land; otherwise reserve at least this width around the center. */
  footprint?: number;
  /** Stable tile artwork choice for terrain with art variants. */
  variant?: number;
  /** Open water edges, in HEX_NEIGHBORS order. */
  ports?: readonly number[];
  riverWidths?: number;
  /** Adjacent edge pairs (first edge of each bend), or a single regional source. */
  riverCourse?: readonly number[] | "source" | "return";
  /** A river backed up by a downstream dam shares its level and shoreline. */
  impounded?: boolean;
  /** Bits for edges shared with the same terrain, in HEX_NEIGHBORS order. */
  adjacentEdges?: number;
  /** Shared edges between hill and mountain terrain, in HEX_NEIGHBORS order. */
  foothillEdges?: number;
  /** A mountain's sea-facing edges, where its slopes leave room for a beach. */
  shoreEdges?: number;
  /** A city on a lake: its dry sides reach into the tile to give it ground to stand on. */
  waterfront?: boolean;
}
export type FacilitySize = "small" | "medium" | "large";
export type FacilityConstructionStage = 0 | 1 | 2 | 3;
export type StructureKind =
  | "city-small"
  | "city-medium"
  | "city-large"
  | "tower"
  | "solar"
  | "solar-hail-damaged"
  | "wind"
  | "offshore-wind"
  | "airborne-wind"
  | "gas"
  | "gas-combined-cycle"
  | "gas-steam"
  | "oil"
  | "coal"
  | "biomass"
  | "nuclear"
  | "hydro"
  | "geothermal"
  | "enhanced-geothermal"
  | "battery"
  | "iron-air"
  | "pumped-hydro";
export interface MapInstance {
  id: string;
  model: MapModel;
  position: Vec3;
  fog: 0 | 1 | 2 | 3;
  active: boolean;
  /** Cold-weather deposit on exposed terrain. */
  frost?: boolean;
  /** Measured generation/discharge only; charging may be active without producing. */
  producing?: boolean;
  /** City windows use the local grid reading only for cities this player serves. */
  onPlayerGrid?: true;
  /** Fraction of the actual reservoir capacity; undefined when no level is disclosed. */
  waterLevel?: number;
  /** Actual facility identity: changing speed or rebuilding batches must not reset phase. */
  motionKey?: string;
  /** Ocean tiles: bits for land within two rings, in SHORE_RING_OFFSETS order. */
  shore?: number;
  /** Shared terrain fog samples in ground-corner order. */
  cornerFog?: number;
  /** Packed inlet, outlet, bend and phase for the High Quality river surface. */
  riverCurrent?: number;
  /** A generating hydro plant discharges water into this terrain tile. */
  spillwayActive?: boolean;
  /** Active wildfire on this terrain. The renderer joins only neighboring burning cells. */
  wildfire?: { q: number; r: number; clearance: number; forest: boolean };
}
export interface MapLighting {
  direction: Vec3;
  color: RGB;
  ambient: number;
  night: number;
  shadow: number;
}
export type GraphicsQuality = "standard" | "high";

export interface MapFrame {
  graphicsQuality?: GraphicsQuality;
  width: number;
  height: number;
  dpr: number;
  /** Existing projected board coordinates, before presentation scale. */
  cameraX: number;
  cameraY: number;
  scale: number;
  background: RGB;
  lighting: MapLighting;
  /** Fraction of the player grid's demand served by the current tick. */
  cityService: number;
  weather?: MapWeather;
  /** Blend weather and lighting over a bounded window while the game clock runs. */
  lightingTransitionMs?: number;
  visible: boolean;
  motionAllowed: boolean;
  prefersReducedMotion?: boolean;
  playbackRate: number;
}
export interface RendererDiagnostics {
  graphicsQuality: GraphicsQuality;
  frames: number;
  drawCalls: number;
  triangles: number;
  meshCount: number;
  instanceCount: number;
  frameMs: number;
  /** CPU scene preparation and submission, excluding GPU execution and presentation. */
  cpuFrameMs: number;
  phases: Readonly<Record<string, number>>;
  light: Vec3;
  lightColor: RGB;
  state: "ready" | "lost" | "unavailable";
  playbackRate: number;
  motionAllowed: boolean;
  visible: boolean;
  wildfire: {
    emitters: number;
    particles: number;
    drawCalls: number;
    time: number;
  };
  /** Optional costly geometry snapshot, requested explicitly by a diagnostic consumer. */
  scene?: readonly RendererSceneInstance[];
}
export interface RendererSceneInstance {
  id: string;
  modelKey: string;
  fog: MapInstance["fog"];
  fogMix: number;
  saturation: number;
  active: boolean;
  producing: boolean;
  motionKey?: string;
  triangles: number;
  /** World-space bounds of the actual submitted solid vertices at their current pose. */
  min: Vec3;
  max: Vec3;
  /** World-space elevations of submitted water surfaces. */
  waterSurfaceY?: readonly number[];
  /** World-space cap centers for the submitted structure or junction. */
  terminals?: readonly Vec3[];
  connections?: readonly MapWireConnection[];
}

/** Read-only diagnostics are sampled on demand, never written to the DOM each frame. */
export type MapCanvas = HTMLCanvasElement & {
  map3DDiagnostics?: (includeScene?: boolean) => RendererDiagnostics;
};
