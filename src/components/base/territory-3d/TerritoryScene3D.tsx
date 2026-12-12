import * as React from "react";
import { TICK_MS } from "../../../Constants";
import type { LocationType, SpeedType, TerritoryId } from "../../../Types";
import type { CityGrowthSector } from "../../../helpers/CityDemand";
import type { TerritoryTileView } from "../../../helpers/TerritoryMapState";
import type { TerritoryTileDefinition } from "../../../data/TerritoryTiles";
import type { HexWire } from "../TerritoryHexGeometry";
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

const rendererLoader =
  (inlandOnly: boolean, graphicsQuality: GraphicsQuality): RendererLoader =>
  async () => {
    if (typeof WebGL2RenderingContext === "undefined")
      throw new Error("WebGL2 unavailable");
    return (canvas, onState) =>
      new MapRenderer(canvas, onState, inlandOnly, graphicsQuality);
  };

export interface SceneCamera {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => { x: number; y: number; zoom: number };
}

/** Lazy boundary keeps GPU/model code outside the initial game shell. */
export default function TerritoryScene3D({
  views,
  tiles,
  authoredInland,
  location,
  cityGrowth,
  ownership,
  ownerPalette,
  peerColors,
  selectedTile,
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
  dark,
  onState,
}: {
  views: readonly TerritoryTileView[];
  tiles: readonly TerritoryTileDefinition[];
  authoredInland?: true;
  location: LocationType;
  cityGrowth: ReadonlyMap<TerritoryId, readonly CityGrowthSector[]>;
  ownership: readonly Pick<
    TerritoryTileView,
    "tile" | "ownerKey" | "offMapRiverEdge"
  >[];
  ownerPalette: Readonly<Record<string, string>>;
  peerColors: Readonly<Record<string, string>>;
  selectedTile?: TerritoryTileDefinition;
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
  dark: boolean;
  onState: (state: RendererState) => void;
}) {
  const {
    x: cameraX,
    y: cameraY,
    zoom,
  } = React.useSyncExternalStore(camera.subscribe, camera.getSnapshot);
  const frame = { ...viewport, cameraX, cameraY, scale: baseScale * zoom };
  const graphicsQuality = viewport.graphicsQuality ?? "standard";
  const builder = React.useMemo(
    () =>
      new SceneBuilder({
        graphicsQuality,
        terrain: (terrain, options) =>
          getTerrainModel(
            terrain,
            (terrain === "forest" || terrain === "plains") &&
              graphicsQuality === "high"
              ? { ...options, graphicsQuality }
              : options,
          ),
        structure: (kind, growth, size, stage, terrain) =>
          getStructureModel(
            kind,
            growth,
            size,
            stage,
            terrain,
            graphicsQuality,
          ),
      }),
    [graphicsQuality],
  );
  // Check the whole board so an offscreen coast still gets the full shader.
  const inlandOnly = React.useMemo(
    () =>
      authoredInland === true &&
      tiles.length > 0 &&
      tiles.every((tile) => tile.terrain !== "ocean"),
    [authoredInland, tiles],
  );
  const loadRenderer = React.useMemo(
    () => rendererLoader(inlandOnly, graphicsQuality),
    [inlandOnly, graphicsQuality],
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
        ownership,
        downstream,
      ),
    [
      builder,
      views,
      tiles,
      wires,
      minute,
      runKey,
      cityGrowth,
      ownership,
      downstream,
    ],
  );
  const ownershipBorder = React.useMemo(
    () => buildOwnershipBorder(ownership, ownerPalette, peerColors),
    [ownership, ownerPalette, peerColors],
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
      ...(highlightBorder ? [highlightBorder] : []),
    ],
    [scene, ownershipBorder, selectionBorder, highlightBorder],
  );
  const lighting = React.useMemo(
    () =>
      mapLighting({
        minute: minuteOfDay,
        ...daylight,
        dark,
        cloud: viewport.weather?.cloud,
      }),
    [minuteOfDay, daylight, dark, viewport.weather?.cloud],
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
