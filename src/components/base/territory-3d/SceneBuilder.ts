import type { FuelNameType, TerrainType, TerritoryId } from "../../../Types";
import {
  isCityMarinePassage,
  isCityTerrain,
} from "../../../helpers/CityTerrain";
import type { CityGrowthSector } from "../../../helpers/CityDemand";
import { bankLandmark, mapLandmarks } from "./Landmarks";
import { farmLayout, terrainArtHash } from "./TerrainVariants";
import type { TerritoryTileDefinition } from "../../../data/TerritoryTiles";
import {
  facilityReservoirLevel,
  territoryMapTileKey,
  type TerritoryMapTileKey,
  type TerritoryTileView,
} from "../../../helpers/TerritoryMapState";
import { combustibleTile } from "../../../helpers/TerritoryWildfire";
import {
  facilityConstructionStage,
  facilityMapStatus,
  facilityOperatingStatus,
} from "../FacilityMapStatus";
import { HEX_NEIGHBORS, waterPorts } from "../TerritoryHexGeometry";
import type { HexWire } from "../TerritoryHexGeometry";
import { getCityBuildingsModel } from "./CityBuildings";
import { cityProjectBounds, getCityStreetModel } from "./CityStreets";
import { riverProjectPlacement } from "./CityRiverBank";
import { facilityContactModel } from "./ContactShadows";
import { hailModel } from "./Hailstones";
import {
  type getStructureModel,
  getTowerConstructionModel,
} from "./StructureModels";
import { MeshBuilder } from "./MeshBuilder";
import { overheadWire, OVERHEAD_WIRE_RADIUS } from "./OverheadWires";
import { PALETTE, rgb } from "./Palette";
import {
  portWidths,
  regionalCourse,
  riverChannels,
  type RiverChannel,
  type RiverSurvey,
} from "./RiverWidths";
import type { RegionalProjection } from "../../../data/RegionalProjection";
import { coastEdges, groundCornerFog, oceanShoreMask } from "./Shoreline";
import { coastStyle, getCoastModel, scorchedCoast } from "./CoastModels";
import { GROUND_RADIUS, tilePosition3D } from "./Projection";
import { surfaceHeight } from "./SurfaceHeight";
import {
  damPosition,
  facingDam,
  hydroTerrain,
  lakeReservoirTerrain,
} from "./HydroWater";
import { damBearing, waterwayFlow } from "./WaterwayFlow";
import { packRiverCurrent } from "./RiverCurrent";
import type {
  FacilityConstructionStage,
  FacilitySize,
  MapInstance,
  MapModel,
  MapWireConnection,
  StructureKind,
  TerrainModelOptions,
  Vec3,
} from "./Types";

const urbanConductor = rgb("#8b9da6");

interface TileScene {
  groundClimate?: TerrainModelOptions["groundClimate"];
  damAngle?: number;
  sharedReservoir: boolean;
  weather?: TerrainModelOptions["weather"];
  tile: TerritoryTileDefinition;
  offMapRiverEdge?: TerritoryTileView["offMapRiverEdge"];
  kind?: StructureKind;
  trackers: boolean;
  size?: FacilitySize;
  growth?: readonly CityGrowthSector[];
  terrain: MapInstance;
  cityBuildings?: MapInstance;
  sharedCityBlock?: "west" | "east";
  cityStreets?: MapInstance;
  /** Beach trim along a land tile's sea-facing edges. */
  coast?: MapInstance;
  landmark?: MapInstance;
  landmarkSource?: MapModel;
  /** A submerged cable comes ashore here. */
  cabled: boolean;
  model?: MapModel;
  structureTerrain?: MapModel;
  riverProject?: ReturnType<typeof riverProjectPlacement>;
  construction?: { stage: FacilityConstructionStage; model: MapModel };
  gridJunction?: MapInstance;
  structure?: MapInstance;
  facilityContact?: MapInstance;
  hail?: MapInstance;
}
interface WireEndpoint {
  position: Vec3;
  model?: MapModel;
  gridJunction?: MapInstance;
}

// Only the west tile owns a shared building. Stagger the streets with large lots by row.
function hasEastCityBlock(q: number, r: number): boolean {
  return (q + 2 * r) % 5 === 0;
}

function reservoirLevel(view: TerritoryTileView, minute: number) {
  return view.operatingFacility
    ? facilityReservoirLevel(view.operatingFacility, minute)
    : view.facility?.reservoirLevel;
}

export interface ModelFactories {
  sites?: ReadonlyMap<string, import("./Landmarks").Site>;
  graphicsQuality?: TerrainModelOptions["graphicsQuality"];
  terrain: (terrain: TerrainType, options?: TerrainModelOptions) => MapModel;
  structure: typeof getStructureModel;
}
const fuelModels: Record<FuelNameType, StructureKind> = {
  Coal: "coal",
  Biomass: "biomass",
  Wind: "wind",
  "Offshore Wind": "offshore-wind",
  "Airborne Wind": "airborne-wind",
  Sun: "solar",
  "Natural Gas": "gas",
  Uranium: "nuclear",
  Oil: "oil",
  Geothermal: "geothermal",
  Hydro: "hydro",
};
function facilitySize(peakW: number): FacilitySize {
  if (peakW < 100e6) return "small";
  if (peakW < 500e6) return "medium";
  return "large";
}

export function structureKind(
  view: TerritoryTileView,
): StructureKind | undefined {
  if (view.tile.city) return `city-${view.tile.city.size}`;
  const facility = view.facility;
  if (facility?.peakWh !== undefined)
    return facility.name === "Pumped Hydro"
      ? "pumped-hydro"
      : facility.name === "Iron-Air Battery"
        ? "iron-air"
        : "battery";
  if (facility?.fuel === "Natural Gas") {
    if (facility.name === "Natural Gas Steam") return "gas-steam";
    if (facility.name === "Natural Gas CC") return "gas-combined-cycle";
  }
  if (
    facility?.fuel === "Geothermal" &&
    facility.name === "Enhanced Geothermal"
  )
    return "enhanced-geothermal";
  if (facility?.fuel === "Sun" && view.disaster?.hail)
    return "solar-hail-damaged";
  if (
    facility?.fuel === "Hydro" &&
    view.tile.terrain !== "river" &&
    view.tile.terrain !== "lake"
  )
    return undefined;
  if (facility?.fuel) return fuelModels[facility.fuel];
  if (
    (!view.developed && !view.connection) ||
    ["river", "lake", "ocean"].includes(view.tile.terrain)
  )
    return undefined;
  return "tower";
}
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
function terminal(
  model: MapModel | undefined,
  position: Vec3,
  toward: Vec3,
): Vec3 {
  const options = model?.terminals.length
    ? model.terminals
    : [[0, 0.006, 0] as Vec3];
  const direction: Vec3 = [toward[0] - position[0], 0, toward[2] - position[2]];
  const selected = options.reduce((best, point) =>
    point[0] * direction[0] + point[2] * direction[2] >
    best[0] * direction[0] + best[2] * direction[2]
      ? point
      : best,
  );
  return add(position, selected);
}
const retrofitModels = new WeakMap<MapModel, MapModel>();
function offlineRetrofitModel(model: MapModel): MapModel {
  const cached = retrofitModels.get(model);
  if (cached) return cached;
  const value: MapModel = {
    ...model,
    key: `${model.key}:retrofit`,
    parts: model.parts.map((part) => {
      const colors = new Float32Array(part.mesh.colors.length);
      for (let i = 0; i < colors.length; i += 3) {
        const grey =
          (part.mesh.colors[i] +
            part.mesh.colors[i + 1] +
            part.mesh.colors[i + 2]) /
          3;
        for (let c = 0; c < 3; c++)
          colors[i + c] = grey * 0.45 + PALETTE.steel[c] * 0.55;
      }
      return { ...part, mesh: { ...part.mesh, colors } };
    }),
  };
  retrofitModels.set(model, value);
  return value;
}

// A low junction at the front corner keeps the existing grid continuous while the
// site's own switchgear is absent. The center of the tile belongs to the project.
const gridJunctionOffset: Vec3 = [0.3, 0, 0.35];
const gridJunctionTerminals: readonly Vec3[] = [
  [-0.026, 0.078, 0],
  [0.026, 0.078, 0],
];
const gridJunctionMesh = new MeshBuilder()
  .box([0, -0.009, 0], [0.084, 0.05, 0.048], PALETTE.rock)
  .box([0, 0.033, 0], [0.077, 0.034, 0.042], PALETTE.steelShade);
for (const [x, y, z] of gridJunctionTerminals)
  gridJunctionMesh.cylinder([x, 0.05, z], 0.01, 0.008, y - 0.05, PALETTE.cream);
const gridJunctionModel: MapModel = {
  key: "structure:construction-grid-junction",
  parts: [{ mesh: gridJunctionMesh.build(), castsShadow: true }],
  terminals: gridJunctionTerminals,
  footprint: 0.1,
  height: 0.078,
};

function gridJunction(
  terrain: MapInstance,
  tileKey: TerritoryMapTileKey,
): MapInstance {
  const [x, , z] = gridJunctionOffset;
  // Trees and farm props must not lift the junction above the terrain.
  const y = surfaceHeight(
    terrain.model,
    x,
    z,
    terrain.model.supportY === undefined,
  );
  return {
    id: `grid-junction:${tileKey}`,
    position: add(terrain.position, [x, y, z]),
    fog: terrain.fog,
    active: false,
    model: gridJunctionModel,
  };
}

/** Follow the basin upstream from each dam until the shore or the next dam. */
function sharedReservoirLevels(
  minute: number,
  views: readonly TerritoryTileView[],
  upstreamWater: ReadonlyMap<string, readonly string[]>,
) {
  const dams = new Map<string, number | undefined>();
  for (const view of views) {
    const { tile } = view;
    if (tile.terrain !== "lake" && tile.terrain !== "river") continue;
    const hydro = structureKind(view) === "hydro";
    if (hydro || view.reservoirSite)
      dams.set(
        `${tile.q},${tile.r}`,
        hydro ? reservoirLevel(view, minute) : undefined,
      );
  }
  const levels = new Map<string, number | undefined>();
  for (const [dam, level] of dams) {
    const basin = [dam];
    for (const id of basin) {
      for (const upstream of upstreamWater.get(id) ?? []) {
        if (dams.has(upstream)) continue;
        basin.push(upstream);
        levels.set(upstream, level);
        levels.set(dam, level);
      }
    }
  }
  return levels;
}

function bankedSea(tile: TerritoryTileDefinition) {
  return (
    isCityMarinePassage(tile) ||
    (tile.terrain === "ocean" && tile.passageOnly && tile.bankedWater)
  );
}

/** Static wire geometry changes with topology/terminals, never with every power tick. */
export class SceneBuilder {
  private passages = new Set<string>();
  private wireKey?: string;
  private wires?: readonly HexWire[];
  private overheadWireTiles = new Set<string>();
  private cableLandings = new Set<string>();
  private wireModels: MapInstance[] = [];
  private tiles?: readonly TerritoryTileDefinition[];
  private terrainAt = new Map<string, TerrainType>();
  private waterTerrain = this.terrainAt;
  private landmarks = new Map<string, MapModel>();
  private cityTiles = new Set<string>();
  private waterFlow: ReturnType<typeof waterwayFlow> = {
    direction: new Map(),
    stepsToOutlet: new Map(),
    upstreamWater: new Map(),
  };
  private waterways = new Map<string, RiverChannel>();
  private projection?: RegionalProjection;
  private survey?: RiverSurvey;
  private downstream?: readonly [number, number];
  private fogBoard: readonly TerritoryTileView[] = [];
  private visibility = new Map<string, number>();
  private fogCorners = new Map<TerritoryTileDefinition, number | undefined>();
  private farms = new Map<string, number>();
  private cells = new Map<string, TileScene>();
  private instances: MapInstance[] = [];
  constructor(private factories: ModelFactories) {}

  build(
    views: readonly TerritoryTileView[],
    allTiles: readonly TerritoryTileDefinition[],
    wires: readonly HexWire[],
    minute: number,
    runKey: string,
    cityGrowth?: ReadonlyMap<TerritoryId, readonly CityGrowthSector[]>,
    boardViews: readonly TerritoryTileView[] = views,
    downstream?: readonly [dq: number, dr: number],
    projection?: RegionalProjection,
    survey?: RiverSurvey,
  ): MapInstance[] {
    if (
      allTiles !== this.tiles ||
      downstream !== this.downstream ||
      projection !== this.projection ||
      survey !== this.survey
    ) {
      this.projection = projection;
      this.survey = survey;
      this.tiles = allTiles;
      this.downstream = downstream;
      this.terrainAt = new Map(
        allTiles.map(({ q, r, terrain }) => [`${q},${r}`, terrain]),
      );
      this.waterways = riverChannels(allTiles, survey, projection);
      // Only the rendered port lookup sees short surveyed links across
      // land. Flow, dam bearings and site rules still use the physical grid.
      this.waterTerrain = this.terrainAt;
      for (const [key, channel] of this.waterways) {
        if (channel.terrain !== "river" || this.terrainAt.get(key) === "river")
          continue;
        if (this.waterTerrain === this.terrainAt)
          this.waterTerrain = new Map(this.terrainAt);
        this.waterTerrain.set(key, "river");
      }
      this.landmarks = mapLandmarks(allTiles, this.factories.sites);
      this.passages = new Set(
        allTiles.filter(bankedSea).map(({ q, r }) => `${q},${r}`),
      );
      this.cityTiles = new Set(
        allTiles.filter(isCityTerrain).map(({ q, r }) => `${q},${r}`),
      );
      this.waterFlow = waterwayFlow(
        allTiles,
        this.terrainAt,
        boardViews,
        downstream,
      );
      this.farms.clear();
      this.cells.clear();
      this.wireKey = undefined;
    }
    const endpoints = new Map<string, WireEndpoint>();
    if (wires !== this.wires) {
      this.wires = wires;
      this.overheadWireTiles.clear();
      this.cableLandings.clear();
      for (const wire of wires) {
        const tiles =
          wire.kind === "overhead"
            ? this.overheadWireTiles
            : this.cableLandings;
        tiles.add(wire.from);
        tiles.add(wire.to);
      }
    }
    const byId = new Map<string, TerritoryTileView>(
      views.map((view) => [territoryMapTileKey(view.tile), view]),
    );
    // Neighbors outside the camera still contribute. Reuse samples across
    // camera moves and simulation ticks until a visibility ring changes.
    if (this.fogBoard !== boardViews) {
      if (
        boardViews.length !== this.fogBoard.length ||
        boardViews.some(
          ({ tile, visibilityDistance }, i) =>
            tile !== this.fogBoard[i].tile ||
            visibilityDistance !== this.fogBoard[i].visibilityDistance,
        )
      ) {
        this.visibility.clear();
        this.fogCorners.clear();
        for (const { tile, visibilityDistance } of boardViews)
          this.visibility.set(`${tile.q},${tile.r}`, visibilityDistance);
      }
      this.fogBoard = boardViews;
    }
    const reservoirLevels = sharedReservoirLevels(
      minute,
      boardViews,
      this.waterFlow.upstreamWater,
    );
    const cityBlockLots = new Map<string, number>();
    for (const {
      tile,
      facility,
      operatingFacility,
      reserved,
      visibilityDistance,
    } of views) {
      const position = `${tile.q},${tile.r}`;
      if (
        tile.terrain === "city" &&
        !this.landmarks.has(tile.id) &&
        !tile.city &&
        !facility &&
        !operatingFacility &&
        !reserved
      )
        cityBlockLots.set(position, visibilityDistance);
    }
    const instances: MapInstance[] = [];
    for (const view of views) {
      const { tile } = view,
        tileKey = territoryMapTileKey(tile),
        occupant = structureKind(view),
        landmark = (
          tile.landmark === "plant"
            ? view.facility?.name === tile.landmarkPlantName
            : !view.facility &&
              !view.operatingFacility &&
              !view.connection &&
              (!occupant || occupant === "tower")
        )
          ? this.landmarks.get(tile.id)
          : undefined,
        kind = landmark ? undefined : occupant,
        trackers =
          (kind === "solar" || kind === "solar-hail-damaged") &&
          !!view.facility?.resilience?.solarTrackers,
        size =
          kind && kind !== "tower" && !tile.city && view.facility
            ? facilitySize(view.facility.peakW)
            : undefined,
        growth = tile.city ? cityGrowth?.get(tile.territoryId) : undefined,
        groundClimate = view.groundClimate,
        burning = view.disaster?.ground === "burning" && combustibleTile(tile),
        weather =
          view.disaster?.ground === "burning" ||
          view.disaster?.ground === "scorched"
            ? "scorched"
            : undefined;
      const damAngle =
        (kind === "hydro" || view.reservoirSite) &&
        (tile.terrain === "river" || tile.terrain === "lake")
          ? damBearing(
              tile,
              this.terrainAt,
              this.waterFlow.direction,
              view.offMapRiverEdge,
            )
          : undefined;
      const coordinate = `${tile.q},${tile.r}`;
      const sharedWaterLevel = reservoirLevels.get(coordinate);
      const sharedReservoir = reservoirLevels.has(coordinate);
      // Keep the town visible around a river landmark even on rural banks.
      // Let the regular bank clipper keep streets and lots out of the channel.
      const riverLandmark = tile.terrain === "river" && !!landmark;
      const urban = isCityTerrain(tile) || riverLandmark;
      const narrowMarine = bankedSea(tile);
      const bank =
        landmark &&
        tile.landmark !== "plant" &&
        (tile.terrain === "river" || tile.terrain === "lake");
      const crossing =
        this.waterTerrain !== this.terrainAt &&
        (tile.terrain === "forest" || tile.terrain === "plains") &&
        this.waterTerrain.get(coordinate) === "river";
      const surface =
        crossing || (narrowMarine && !landmark) ? "river" : tile.terrain;
      const onCityGrid = view.owned && view.developed ? true : undefined;
      let sharedCityBlock: TileScene["sharedCityBlock"];
      if (tile.terrain === "city" && cityBlockLots.has(`${tile.q},${tile.r}`)) {
        const { q, r } = tile;
        if (
          hasEastCityBlock(q, r) &&
          cityBlockLots.get(`${q + 1},${r}`) === view.visibilityDistance
        ) {
          sharedCityBlock = "east";
        } else if (
          hasEastCityBlock(q - 1, r) &&
          cityBlockLots.get(`${q - 1},${r}`) === view.visibilityDistance
        ) {
          sharedCityBlock = "west";
        }
      }
      const frost = view.disaster?.frost !== undefined;
      const cabled = this.cableLandings.has(tileKey);
      let cell = this.cells.get(tileKey);
      if (
        !cell ||
        cell.tile !== tile ||
        cell.offMapRiverEdge !== view.offMapRiverEdge ||
        cell.kind !== kind ||
        cell.trackers !== trackers ||
        cell.landmarkSource !== landmark ||
        cell.size !== size ||
        cell.sharedCityBlock !== sharedCityBlock ||
        cell.damAngle !== damAngle ||
        cell.sharedReservoir !== sharedReservoir ||
        cell.growth !== growth ||
        cell.groundClimate !== groundClimate ||
        cell.weather !== weather ||
        cell.cabled !== cabled ||
        !!cell.terrain.wildfire !== burning ||
        cell.terrain.fog !== view.visibilityDistance
      ) {
        const followsTerrain =
          (tile.terrain === "hills" || tile.terrain === "mountain") &&
          (kind === "solar" ||
            kind === "solar-hail-damaged" ||
            kind === "wind" ||
            kind === "airborne-wind");
        const structure = (kind: StructureKind, terrain?: MapModel) =>
          this.factories.structure(
            kind,
            growth,
            size,
            undefined,
            terrain,
            this.factories.graphicsQuality,
            trackers,
          );
        const standardModel =
          kind && !followsTerrain ? structure(kind) : undefined;
        const footprint = landmark?.footprint ?? standardModel?.footprint ?? 0;
        const position = tilePosition3D(tile);
        const neighborEdges = (terrain: TerrainType) =>
          HEX_NEIGHBORS.reduce(
            (edges, [dq, dr], edge) =>
              this.terrainAt.get(`${tile.q + dq},${tile.r + dr}`) === terrain &&
              (terrain !== "lake" ||
                tile.waterMask === undefined ||
                (tile.waterMask & (1 << edge)) !== 0)
                ? edges | (1 << edge)
                : edges,
            0,
          );
        const lakeEdges = tile.terrain === "lake" ? neighborEdges("lake") : 0;
        const narrowLakeEdges = lakeEdges & (tile.narrowWaterMask ?? 0);
        const wideLakeEdges = lakeEdges & ~narrowLakeEdges;
        const channel = this.waterways.get(coordinate);
        const ports =
          surface === "river" || surface === "lake"
            ? [
                ...waterPorts(
                  channel ?? tile,
                  this.waterTerrain,
                  view.offMapRiverEdge,
                ),
                ...HEX_NEIGHBORS.flatMap((_, edge) =>
                  narrowLakeEdges & (1 << edge) ? [edge] : [],
                ),
              ]
            : undefined;
        const riverCourse =
          channel && ports && damAngle === undefined
            ? regionalCourse(channel, ports)
            : undefined;
        const riverWidths =
          ports && (channel ?? tile).waterMask !== undefined
            ? portWidths(
                channel ?? tile,
                ports,
                this.waterways,
                survey,
                projection,
              )
            : 0;
        const artHash = terrainArtHash(tile.q, tile.r);
        const terrainVariant = artHash >>> 30;
        const outlet =
          tile.terrain === "river"
            ? this.waterFlow.direction.get(coordinate)
            : undefined;
        let riverCurrent = 0;
        if (
          outlet !== undefined &&
          ports?.includes(outlet) &&
          !channel?.bends
        ) {
          const [dq, dr] = HEX_NEIGHBORS[outlet];
          const receiver = this.terrainAt.get(`${tile.q + dq},${tile.r + dr}`);
          riverCurrent = packRiverCurrent(
            ports,
            outlet,
            this.waterFlow.stepsToOutlet.get(coordinate) ?? 0,
            terrainVariant,
            receiver === "lake" || receiver === "ocean",
          );
        }
        const ground = this.factories.terrain(surface, {
          footprint: damAngle === undefined ? footprint : 0,
          weather,
          groundClimate,
          ...(surface === "plains" &&
            this.factories.graphicsQuality === "high" && {
              graphicsQuality: "high",
            }),
          variant:
            surface === "plains" && groundClimate !== "arid"
              ? farmLayout(tile.q, tile.r, this.farms)
              : surface === "forest"
                ? artHash >>> 26
                : surface === "plains" ||
                    tile.terrain === "mountain" ||
                    crossing ||
                    tile.terrain === "river" ||
                    tile.terrain === "lake"
                  ? terrainVariant
                  : undefined,
          ports,
          ...(riverWidths && { riverWidths }),
          ...(riverCourse && { riverCourse }),
          ...(sharedReservoir &&
            damAngle === undefined &&
            tile.terrain === "river" && { impounded: true }),
          ...(tile.terrain === "hills"
            ? { hillSite: { q: tile.q, r: tile.r, terrainAt: this.terrainAt } }
            : tile.terrain === "mountain"
              ? {
                  adjacentEdges: neighborEdges("mountain"),
                  foothillEdges: neighborEdges("hills"),
                  shoreEdges: neighborEdges("ocean"),
                }
              : surface === "forest"
                ? { adjacentEdges: neighborEdges("forest") }
                : tile.terrain === "lake"
                  ? { adjacentEdges: wideLakeEdges, waterfront: urban || bank }
                  : {}),
        });
        const terrain =
          damAngle !== undefined
            ? hydroTerrain(ground, damAngle, sharedReservoir, {
                climate: groundClimate,
                bankMask: tile.damBankMask,
                widths: riverWidths,
                lakeEdges: wideLakeEdges,
                waterMask: (ports ?? []).reduce(
                  (mask, edge) => mask | (1 << edge),
                  lakeEdges,
                ),
              })
            : sharedReservoir
              ? lakeReservoirTerrain(ground)
              : ground;
        const structurePosition: Vec3 = [
          position[0],
          terrain.supportY ?? 0,
          position[2],
        ];
        const unfitted = followsTerrain
          ? structure(kind, terrain)
          : standardModel && kind === "hydro" && damAngle !== undefined
            ? facingDam(standardModel, damAngle)
            : standardModel;
        // Narrow marine passages carry the channel onward. Flare the banks
        // only on faces where that channel actually meets open sea.
        const mouths = (ports ?? []).reduce(
          (bits, port) => bits | (1 << port),
          0,
        );
        const sea =
          surface === "ocean" || surface === "lake"
            ? 0
            : coastEdges(tile.q, tile.r, this.terrainAt);
        const shoreline = tile.terrain === "ocean" ? 0 : sea & ~mouths;
        let delta = sea & mouths;
        if (delta && ports)
          for (const port of ports) {
            const [dq, dr] = HEX_NEIGHBORS[port];
            if (this.passages.has(`${tile.q + dq},${tile.r + dr}`))
              delta &= ~(1 << port);
          }
        const open = HEX_NEIGHBORS.reduce(
          (bits, [dq, dr], edge) =>
            this.terrainAt.has(`${tile.q + dq},${tile.r + dr}`)
              ? bits
              : bits | (1 << edge),
          mouths,
        );
        const cityEdges = urban
          ? HEX_NEIGHBORS.reduce(
              (edges, [dq, dr], edge) =>
                this.cityTiles.has(`${tile.q + dq},${tile.r + dr}`)
                  ? edges | (1 << edge)
                  : edges,
              0,
            )
          : 0;
        const urbanBank =
          (urban || crossing) && (surface === "river" || surface === "lake")
            ? terrain
            : undefined;
        const riverProject =
          urbanBank && unfitted && kind !== "hydro"
            ? riverProjectPlacement(urbanBank, cityProjectBounds(unfitted), {
                // A lake's shore is long and shallow: turn the site to run along it.
                turnToFit: surface === "lake",
              })
            : undefined;
        const model =
          unfitted && riverProject ? riverProject(unfitted) : unfitted;
        const placed = bank ? bankLandmark(landmark, terrain) : landmark;
        const cityOccupant = kind === "tower" ? undefined : model;
        const coastModel =
          shoreline || delta
            ? getCoastModel(
                coastStyle(footprint, cabled),
                shoreline,
                open,
                groundClimate,
                delta,
                // Adjacent mouths get different silhouettes on all six axes.
                (tile.q & 1) | ((tile.r & 1) << 1),
                riverWidths,
              )
            : undefined;
        cell = {
          tile,
          damAngle,
          sharedReservoir,
          offMapRiverEdge: view.offMapRiverEdge,
          groundClimate,
          weather,
          cabled,
          structureTerrain: followsTerrain ? terrain : undefined,
          riverProject,
          kind,
          trackers,
          size,
          growth,
          model,
          terrain: {
            id: `terrain:${tileKey}`,
            position,
            fog: view.visibilityDistance,
            active: false,
            frost,
            model: terrain,
            ...(riverCurrent > 0 ? { riverCurrent } : {}),
            ...(tile.terrain === "ocean" && {
              shore: oceanShoreMask(tile.q, tile.r, this.terrainAt),
            }),
            ...(burning && {
              wildfire: {
                q: tile.q,
                r: tile.r,
                clearance: footprint / 2,
                forest: tile.terrain === "forest",
              },
            }),
          },
          cityStreets: urban
            ? {
                id: `city-streets:${tileKey}`,
                position,
                fog: view.visibilityDistance,
                active: false,
                onPlayerGrid: onCityGrid,
                model: getCityStreetModel(
                  {
                    q: tile.q,
                    r: tile.r,
                    adjacentEdges: cityEdges,
                    river: urbanBank,
                  },
                  riverLandmark ? placed : cityOccupant,
                ),
              }
            : undefined,
          sharedCityBlock,
          cityBuildings: urban
            ? {
                id: `city-buildings:${tileKey}`,
                position,
                fog: view.visibilityDistance,
                active: false,
                onPlayerGrid: onCityGrid,
                model: getCityBuildingsModel(
                  {
                    variant: terrainArtHash(tile.q, tile.r) >>> 28,
                    adjacentEdges: cityEdges,
                    sharedBlock: sharedCityBlock,
                    hasTower: kind === "tower",
                    landmark: placed,
                    river: urbanBank,
                  },
                  this.factories.graphicsQuality,
                  cityOccupant,
                ),
              }
            : undefined,
          landmarkSource: landmark,
          landmark: placed
            ? {
                id: `landmark:${tileKey}`,
                position: structurePosition,
                fog: view.visibilityDistance,
                active: false,
                model: placed,
              }
            : undefined,
          coast: coastModel
            ? {
                id: `coast:${tileKey}`,
                position,
                fog: view.visibilityDistance,
                active: false,
                frost,
                model:
                  weather === "scorched"
                    ? scorchedCoast(coastModel)
                    : coastModel,
              }
            : undefined,
          structure: model
            ? {
                id: `structure:${tileKey}`,
                position:
                  kind !== "hydro" || damAngle === undefined
                    ? structurePosition
                    : damPosition(structurePosition, damAngle),
                fog: view.visibilityDistance,
                active: false,
                model,
              }
            : undefined,
        };
        this.cells.set(tileKey, cell);
      }
      if (!this.fogCorners.has(tile))
        this.fogCorners.set(
          tile,
          groundCornerFog(
            tile.q,
            tile.r,
            view.visibilityDistance,
            this.visibility,
          ),
        );
      const cornerFog = this.fogCorners.get(tile);
      if (cell.terrain.frost !== frost || cell.terrain.cornerFog !== cornerFog)
        cell.terrain = { ...cell.terrain, frost, cornerFog };
      if (
        cell.coast &&
        (cell.coast.frost !== frost || cell.coast.cornerFog !== cornerFog)
      )
        cell.coast = { ...cell.coast, frost, cornerFog };
      const reservoir = reservoirLevel(view, minute);
      const terrainWaterLevel = kind === "hydro" ? reservoir : sharedWaterLevel;
      if (cell.terrain.waterLevel !== terrainWaterLevel)
        cell.terrain = { ...cell.terrain, waterLevel: terrainWaterLevel };
      const position = cell.structure?.position ?? cell.terrain.position;
      const model = cell.model;
      // Map construction badges may describe added capacity while the base keeps running.
      const status =
        model &&
        (view.facility && !tile.city && view.operatingFacility
          ? facilityOperatingStatus(view.operatingFacility, minute)
          : facilityMapStatus(view, minute));
      // Storage discharging reads as production: it is feeding the grid.
      const producing =
        status?.kind === "producing" || status?.kind === "discharging";
      const active = producing || status?.kind === "charging";
      const spillwayActive = kind === "hydro" && active ? true : undefined;
      if (cell.terrain.spillwayActive !== spillwayActive)
        cell.terrain = { ...cell.terrain, spillwayActive };
      const endpoint: WireEndpoint = { position };
      endpoints.set(tileKey, endpoint);
      instances.push(cell.terrain);
      if (cell.coast) instances.push(cell.coast);
      if (cell.landmark) {
        if (cell.landmark.onPlayerGrid !== onCityGrid)
          cell.landmark = { ...cell.landmark, onPlayerGrid: onCityGrid };
        instances.push(cell.landmark);
        if (this.overheadWireTiles.has(tileKey)) {
          cell.gridJunction ??= gridJunction(cell.terrain, tileKey);
          instances.push(cell.gridJunction);
          endpoint.gridJunction = cell.gridJunction;
        }
      }
      if (cell.cityStreets) {
        if (
          cell.cityStreets.onPlayerGrid !== onCityGrid ||
          cell.cityStreets.cornerFog !== cornerFog
        )
          cell.cityStreets = {
            ...cell.cityStreets,
            cornerFog,
            onPlayerGrid: onCityGrid,
          };
        instances.push(cell.cityStreets);
      }
      // A city fitted onto a narrow water bank can have no room for any further building.
      if (
        cell.cityBuildings?.model.parts.some(
          ({ mesh }) => mesh.positions.length,
        )
      ) {
        if (cell.cityBuildings.onPlayerGrid !== onCityGrid)
          cell.cityBuildings = {
            ...cell.cityBuildings,
            onPlayerGrid: onCityGrid,
          };
        instances.push(cell.cityBuildings);
      }
      if (!model) continue;
      const stage = size ? facilityConstructionStage(view.facility) : undefined;
      if (
        stage === undefined &&
        kind === "solar-hail-damaged" &&
        view.disaster?.hail === "impact"
      ) {
        cell.hail ??= {
          id: `hail:${tileKey}`,
          model: hailModel(cell.terrain.model, model, tile.q, tile.r),
          position: cell.terrain.position,
          fog: view.visibilityDistance,
          active: true,
        };
        instances.push(cell.hail);
      }
      if (stage !== undefined && kind && cell.construction?.stage !== stage) {
        const construction = cell.structureTerrain
          ? this.factories.structure(
              kind,
              undefined,
              size,
              stage,
              cell.structureTerrain,
            )
          : this.factories.structure(kind, undefined, size, stage);
        cell.construction = {
          stage,
          model:
            kind === "hydro" && damAngle !== undefined
              ? facingDam(construction, damAngle)
              : (cell.riverProject?.(construction) ?? construction),
        };
      } else if (stage === undefined) cell.construction = undefined;
      const connection = view.connection;
      const towerConstruction =
        kind === "tower" &&
        connection &&
        getTowerConstructionModel(
          (minute - connection.startedMinute) /
            (connection.towerMinute - connection.startedMinute),
        );
      const displayedModel = towerConstruction
          ? (cell.riverProject?.(towerConstruction) ?? towerConstruction)
          : (cell.construction?.model ??
            (status?.kind === "construction"
              ? offlineRetrofitModel(model)
              : model)),
        motionKey = view.operatingFacility
          ? `${runKey}:facility:${view.operatingFacility.id}`
          : undefined;
      // Commissioning and the completed plant share the same fitted terminals.
      if (stage === undefined || displayedModel.terminals.length)
        endpoint.model = model;
      else if (this.overheadWireTiles.has(tileKey)) {
        cell.gridJunction ??= gridJunction(cell.terrain, tileKey);
        instances.push(cell.gridJunction);
        endpoint.gridJunction = cell.gridJunction;
      }
      const onPlayerGrid = tile.city && view.owned ? true : undefined;
      const waterLevel = tile.city || kind === "hydro" ? undefined : reservoir;
      if (
        cell.structure?.model !== displayedModel ||
        cell.structure.active !== active ||
        cell.structure.producing !== producing ||
        cell.structure.motionKey !== motionKey ||
        cell.structure.waterLevel !== waterLevel ||
        cell.structure.onPlayerGrid !== onPlayerGrid
      )
        cell.structure = {
          id: `structure:${tileKey}`,
          position,
          fog: view.visibilityDistance,
          model: displayedModel,
          active,
          producing,
          motionKey,
          waterLevel,
          onPlayerGrid,
        };
      if (
        this.factories.graphicsQuality === "high" &&
        size &&
        tile.terrain !== "ocean" &&
        !crossing &&
        tile.terrain !== "river" &&
        tile.terrain !== "lake"
      ) {
        const relief =
          tile.terrain === "hills" || tile.terrain === "mountain"
            ? cell.terrain.model
            : undefined;
        const contact = facilityContactModel(displayedModel, relief);
        if (contact) {
          if (cell.facilityContact?.model !== contact)
            cell.facilityContact = {
              id: `contact:${tileKey}`,
              model: contact,
              position: cell.terrain.position,
              fog: view.visibilityDistance,
              active: false,
            };
          instances.push(cell.facilityContact);
        }
      }
      instances.push(cell.structure);
    }
    for (const id of this.cells.keys())
      if (!byId.has(id)) this.cells.delete(id);
    const wireEndpoint = (id: string, kind: HexWire["kind"]) => {
      const endpoint = endpoints.get(id);
      return kind === "overhead"
        ? (endpoint?.gridJunction ?? endpoint)
        : endpoint;
    };
    const raisedTerrain = [...this.cells.values()].filter(
      ({ tile }) => tile.terrain === "mountain" || tile.terrain === "hills",
    );
    const hasMountain = raisedTerrain.some(
      ({ tile }) => tile.terrain === "mountain",
    );
    const reliefKey =
      hasMountain && wires.length
        ? raisedTerrain
            .map(({ terrain }) => `${terrain.id}:${terrain.model.key}`)
            .join("|")
        : "";
    const key =
      wires
        .map(({ id, kind, from, to }) => {
          const a = wireEndpoint(from, kind);
          const b = wireEndpoint(to, kind);
          return `${id}:${kind}:${a?.model?.key}:${b?.model?.key}:${a?.position[1]}:${b?.position[1]}:${byId.get(from)?.visibilityDistance}:${byId.get(to)?.visibilityDistance}`;
        })
        .join("|") + reliefKey;
    if (key !== this.wireKey) {
      this.wireKey = key;
      const groups = Array.from({ length: 4 }, () => new MeshBuilder());
      const poles = groups.map(() => new MeshBuilder());
      const connections: MapWireConnection[][] = [[], [], [], []];
      for (const wire of wires) {
        const from = wireEndpoint(wire.from, wire.kind),
          to = wireEndpoint(wire.to, wire.kind);
        if (!from || !to) continue;
        const a = terminal(from.model, from.position, to.position),
          b = terminal(to.model, to.position, from.position);
        const fog = Math.max(
          byId.get(wire.from)!.visibilityDistance,
          byId.get(wire.to)!.visibilityDistance,
        );
        const builder = groups[fog];
        const submerged = wire.kind === "submerged";
        let lowY = Infinity;
        let midY: number;
        if (submerged) {
          const point = (t: number): Vec3 => [
            a[0] + (b[0] - a[0]) * t,
            t < 0.15
              ? a[1] + ((0.006 - a[1]) * t) / 0.15
              : t > 0.85
                ? 0.006 + ((b[1] - 0.006) * (t - 0.85)) / 0.15
                : 0.006,
            a[2] + (b[2] - a[2]) * t,
          ];
          const segments = 12;
          for (let i = 0; i < segments; i++) {
            if (i % 2 && i < segments - 1) continue;
            const start = point(i / segments),
              end = point((i + 1) / segments);
            lowY = Math.min(lowY, start[1], end[1]);
            builder.beam(start, end, 0.004, PALETTE.steel, 3);
          }
          midY = point(0.5)[1];
        } else {
          // The projected span can graze an adjoining cell or cross a ridge between intertie endpoints.
          const reach = GROUND_RADIUS + OVERHEAD_WIRE_RADIUS;
          const corridor = hasMountain
            ? raisedTerrain.filter(
                ({
                  terrain: {
                    position: [x, , z],
                  },
                }) =>
                  x >= Math.min(a[0], b[0]) - reach &&
                  x <= Math.max(a[0], b[0]) + reach &&
                  z >= Math.min(a[2], b[2]) - reach &&
                  z <= Math.max(a[2], b[2]) + reach,
              )
            : [];
          const ground = corridor.some(
            ({ tile }) => tile.terrain === "mountain",
          )
            ? corridor.map(({ terrain }) => terrain)
            : [];
          const route = overheadWire(a, b, ground);
          for (const { base, tip } of route.poles) {
            poles[fog].cylinder(
              base,
              0.016,
              0.009,
              tip[1] - base[1],
              PALETTE.steelShade,
              6,
            );
            poles[fog].cylinder(
              [tip[0], tip[1] - 0.015, tip[2]],
              0.012,
              0.012,
              0.015,
              PALETTE.cream,
              6,
            );
          }
          const conductorColor =
            isCityTerrain(byId.get(wire.from)?.tile) &&
            isCityTerrain(byId.get(wire.to)?.tile)
              ? urbanConductor
              : PALETTE.steel;
          for (const span of route.spans) {
            if (this.factories.graphicsQuality !== "high") {
              const path = span.filter(
                (_, i) => i % 3 === 0 || i === span.length - 1,
              );
              for (const point of span) lowY = Math.min(lowY, point[1]);
              builder.ribbon(path, OVERHEAD_WIRE_RADIUS, conductorColor);
              continue;
            }
            for (let i = 1; i < span.length; i++) {
              const start = span[i - 1],
                end = span[i];
              lowY = Math.min(lowY, start[1], end[1]);
              builder.beam(start, end, OVERHEAD_WIRE_RADIUS, conductorColor, 3);

              builder.beam(start, end, 0.003, PALETTE.ink, 3);
            }
          }
          midY = route.midY;
        }
        connections[fog].push({
          from: wire.from,
          to: wire.to,
          kind: wire.kind,
          start: a,
          end: b,
          midY,
          lowY,
        });
      }
      this.wireModels = groups.flatMap((builder, fog) => {
        const mesh = builder.build();
        if (!mesh.positions.length) return [];
        let minX = Infinity,
          maxX = -Infinity,
          minZ = Infinity,
          maxZ = -Infinity,
          height = 0;
        for (let i = 0; i < mesh.positions.length; i += 3) {
          minX = Math.min(minX, mesh.positions[i]);
          maxX = Math.max(maxX, mesh.positions[i]);
          height = Math.max(height, mesh.positions[i + 1]);
          minZ = Math.min(minZ, mesh.positions[i + 2]);
          maxZ = Math.max(maxZ, mesh.positions[i + 2]);
        }
        // The renderer culls by instance origin and model extent, including frontier wire groups.
        const position: Vec3 = [(minX + maxX) / 2, 0, (minZ + maxZ) / 2];
        const supports = poles[fog].build();
        for (const { positions } of [mesh, supports]) {
          for (let i = 0; i < positions.length; i += 3) {
            positions[i] -= position[0];
            positions[i + 2] -= position[2];
          }
        }
        return [
          {
            id: `wires:${fog}`,
            model: {
              key: `wires:${fog}`,
              parts: supports.positions.length
                ? [{ mesh }, { mesh: supports, castsShadow: true }]
                : [{ mesh }],
              terminals: [],
              footprint: Math.max(maxX - minX, maxZ - minZ),
              height,
              connections: connections[fog],
            },
            position,
            fog: fog as 0 | 1 | 2 | 3,
            active: false,
          },
        ];
      });
    }
    instances.push(...this.wireModels);
    if (
      instances.length !== this.instances.length ||
      instances.some((instance, index) => instance !== this.instances[index])
    )
      this.instances = instances;
    return this.instances;
  }
}
