import * as React from "react";
import {
  regionalMapCenter,
  regionalProjection,
  type RegionalProjection,
} from "../../../data/RegionalProjection";
import { readRiverSurvey, type RiverSurvey } from "./RiverWidths";
import surveyUrl from "./RiverWidths.bin";
import { TICK_MS } from "../../../Constants";
import type { LocationType, SpeedType, TerritoryId } from "../../../Types";
import type { CityGrowthSector } from "../../../helpers/CityDemand";
import type { TerritoryTileView } from "../../../helpers/TerritoryMapState";
import type { TerritoryTileDefinition } from "../../../data/TerritoryTiles";
import type { HexWire } from "../TerritoryHexGeometry";
import { useRegionalSites } from "./RegionalSites";
import { SceneBuilder } from "./SceneBuilder";
import { MapRenderer } from "./Renderer";
import { getTerrainModel } from "./TerrainModels";
import { getStructureModel } from "./StructureModels";
import TerritoryCanvas3D from "./TerritoryCanvas3D";
import type { RendererLoader, RendererState } from "./TerritoryCanvas3D";
import { mapLighting } from "./Lighting";
import { regionalDrainage } from "./WaterwayFlow";
import { buildOwnershipBorder, buildSelectionBorder } from "./BorderGeometry";
import type { GraphicsQuality, MapFrame } from "./Types";

let pendingSurvey: Promise<RiverSurvey> | undefined;
let repairSurvey = false;
async function fetchRiverSurvey() {
  const response = await fetch(
    surveyUrl,
    repairSurvey
      ? { cache: "reload", headers: { "X-Repair-River-Survey": "1" } }
      : undefined,
  );
  if (!response.ok) throw new Error("River survey unavailable");
  try {
    return readRiverSurvey(await response.arrayBuffer());
  } catch (error) {
    // A successful response may already be stored under this build's URL.
    // Only bypass it after its bytes have proved unusable.
    repairSurvey = true;
    throw error;
  }
}

function loadRiverSurvey() {
  return (pendingSurvey ??= fetchRiverSurvey().catch((error) => {
    pendingSurvey = undefined;
    throw error;
  }));
}

function useRiverSurvey() {
  const [survey, setSurvey] = React.useState<RiverSurvey>();
  React.useEffect(() => {
    let current = true;
    let timer: number | undefined;
    const loaded = (data: RiverSurvey) => {
      if (current) setSurvey(data);
    };
    // Share the request across maps. Keep the minimum stroke if the retry fails.
    const retry = () => {
      if (!navigator.onLine) return;
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
      void loadRiverSurvey().then(loaded, () => undefined);
    };
    void loadRiverSurvey().then(loaded, () => {
      if (!current) return;
      window.addEventListener("online", retry);
      if (navigator.onLine) timer = window.setTimeout(retry, 1500);
    });
    return () => {
      current = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, []);
  return survey;
}
const rendererLoader =
  (graphicsQuality: GraphicsQuality): RendererLoader =>
  async () => {
    if (typeof WebGL2RenderingContext === "undefined")
      throw new Error("WebGL2 unavailable");
    return (canvas, onState) =>
      new MapRenderer(canvas, onState, graphicsQuality);
  };

export interface SceneCamera {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => { x: number; y: number; zoom: number };
}

/** Lazy boundary keeps GPU/model code outside the initial game shell. */
export default function TerritoryScene3D({
  views,
  boardViews,
  tiles,
  location,
  sharedProjection,
  cityGrowth,
  ownership,
  ownerPalette,
  peerColors,
  competitorIds,
  selectedTile,
  routeTiles,
  highlightedTile,
  wires,
  minute,
  minuteOfDay,
  speed,
  runKey,
  frame: viewport,
  camera,
  baseScale,
  daylight,
  onState,
}: {
  views: readonly TerritoryTileView[];
  boardViews: readonly TerritoryTileView[];
  tiles: readonly TerritoryTileDefinition[];
  location: LocationType;
  sharedProjection?: RegionalProjection;
  cityGrowth: ReadonlyMap<TerritoryId, readonly CityGrowthSector[]>;
  ownership: readonly Pick<
    TerritoryTileView,
    "tile" | "ownerKey" | "offMapRiverEdge"
  >[];
  ownerPalette: Readonly<Record<string, string>>;
  peerColors: Readonly<Record<string, string>>;
  competitorIds?: readonly string[];
  selectedTile?: TerritoryTileDefinition;
  routeTiles?: readonly TerritoryTileDefinition[];
  highlightedTile?: TerritoryTileDefinition;
  wires: readonly HexWire[];
  minute: number;
  minuteOfDay: number;
  speed: SpeedType;
  runKey: string;
  frame: Omit<
    MapFrame,
    "lighting" | "lightingTransitionMs" | "cameraX" | "cameraY" | "scale"
  >;
  camera: SceneCamera;
  baseScale: number;
  daylight: {
    sunrise: number;
    sunset: number;
    daylight: "normal" | "polar-day" | "polar-night";
  };
  onState: (state: RendererState) => void;
}) {
  const {
    x: cameraX,
    y: cameraY,
    zoom,
  } = React.useSyncExternalStore(camera.subscribe, camera.getSnapshot);
  const frame = { ...viewport, cameraX, cameraY, scale: baseScale * zoom };
  const graphicsQuality = viewport.graphicsQuality ?? "standard";
  const sites = useRegionalSites(tiles);
  const builder = React.useMemo(
    () =>
      new SceneBuilder({
        sites,
        graphicsQuality,
        terrain: (terrain, options) =>
          getTerrainModel(
            terrain,
            terrain === "plains" ||
              (terrain === "forest" && graphicsQuality === "high")
              ? { ...options, graphicsQuality }
              : options,
          ),
        structure: getStructureModel,
      }),
    [graphicsQuality, sites],
  );
  const loadRenderer = React.useMemo(
    () => rendererLoader(graphicsQuality),
    [graphicsQuality],
  );
  const survey = useRiverSurvey();
  const projection = React.useMemo(
    () => sharedProjection ?? regionalProjection(regionalMapCenter(location)),
    [sharedProjection, location],
  );
  const downstream = regionalDrainage(location);
  const scene = React.useMemo(
    () =>
      builder.build(
        views,
        tiles,
        wires,
        minute,
        runKey,
        cityGrowth,
        boardViews,
        downstream,
        projection,
        survey,
      ),
    [
      builder,
      views,
      tiles,
      wires,
      minute,
      runKey,
      cityGrowth,
      boardViews,
      downstream,
      projection,
      survey,
    ],
  );
  const ownershipBorder = React.useMemo(
    () =>
      buildOwnershipBorder(ownership, ownerPalette, peerColors, competitorIds),
    [ownership, ownerPalette, peerColors, competitorIds],
  );
  const selectionBorder = React.useMemo(
    () => (selectedTile ? buildSelectionBorder(selectedTile) : undefined),
    [selectedTile],
  );
  const highlightBorder = React.useMemo(
    () =>
      highlightedTile
        ? buildSelectionBorder(highlightedTile, "border:fleet-highlight")
        : undefined,
    [highlightedTile],
  );
  const instances = React.useMemo(
    () => [
      ...scene,
      ...(ownershipBorder ? [ownershipBorder] : []),
      ...(selectionBorder ? [selectionBorder] : []),
      ...(routeTiles?.map((tile) =>
        buildSelectionBorder(tile, `border:route:${tile.id}`),
      ) ?? []),
      ...(highlightBorder ? [highlightBorder] : []),
    ],
    [scene, ownershipBorder, selectionBorder, highlightBorder, routeTiles],
  );
  const lighting = React.useMemo(
    () =>
      mapLighting({
        minute: minuteOfDay,
        ...daylight,
        cloud: viewport.weather?.cloud,
      }),
    [minuteOfDay, daylight, viewport.weather?.cloud],
  );
  // Give fast sim ticks enough time to become a visible transition.
  const lightingTransitionMs =
    speed === "PAUSED" ? undefined : Math.max(48, TICK_MS[speed]);
  // Antialiasing is fixed at context creation, so a preset change replaces the canvas.
  return (
    <TerritoryCanvas3D
      key={graphicsQuality}
      instances={instances}
      frame={{ ...frame, lighting, lightingTransitionMs }}
      runKey={runKey}
      loadRenderer={loadRenderer}
      onState={onState}
    />
  );
}
