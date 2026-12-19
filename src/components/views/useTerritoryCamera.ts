import * as React from "react";
import {
  HEX_HEIGHT,
  HEX_WIDTH,
  hexCenter,
  tileFootprintMask,
  type HexPosition,
  type MapPoint,
} from "../base/TerritoryHexGeometry";
import type { SceneCamera } from "../base/territory-3d/TerritoryScene3D";

export const PAN_OVERSCAN = HEX_WIDTH / 4;
const MIN_TILE_TARGET_HEIGHT = 44;
const CAMERA_SHIFT_MS = 180;

type CameraTarget = MapPoint & { zoom?: number };
type TilePosition = Pick<HexPosition, "q" | "r">;

/** One camera drives the scene, tile targets and weather, including during animated shifts. */
export default function useTerritoryCamera({
  stage,
  viewport,
  baseScale,
  tiles,
  initialTile,
}: {
  stage: React.RefObject<HTMLDivElement>;
  viewport: React.RefObject<HTMLDivElement>;
  baseScale: number;
  tiles: readonly TilePosition[];
  initialTile?: TilePosition;
}) {
  const [camera] = React.useState(() => {
    let pose = {
      ...hexCenter(initialTile ?? { q: 0, r: 0 }),
      zoom: 1,
    };
    const listeners = new Set<() => void>();
    return {
      getSnapshot: () => pose,
      getZoom: () => pose.zoom,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      move(next: typeof pose) {
        pose = next;
        listeners.forEach((listener) => listener());
      },
    };
  });
  const [cullCenter, setCullCenter] = React.useState(camera.getSnapshot);
  const cullAnchor = React.useRef(cullCenter);
  // Panning updates the scene without rerendering the map's overlays.
  const zoom = React.useSyncExternalStore(camera.subscribe, camera.getZoom);
  const minZoom = MIN_TILE_TARGET_HEIGHT / (HEX_HEIGHT * baseScale);
  const scale = baseScale * zoom;
  const moveStage = React.useCallback(
    ({ x, y }: MapPoint) => {
      const node = stage.current;
      if (!node) return;
      const panX = -x * scale;
      const panY = -y * scale;
      node.style.transform = `translate(${panX}px, ${panY}px)`;
      // Weather textures are drawn in the same projected ground units as the tiles.
      const element = viewport.current;
      element?.style.setProperty("--map-weather-offset-x", `${-x}px`);
      element?.style.setProperty("--map-weather-offset-y", `${-y}px`);
      element?.style.setProperty("--map-weather-scale", `${scale}`);
    },
    [stage, viewport, scale],
  );
  const mapBounds = React.useMemo(() => {
    const points = tiles.map(hexCenter);
    const margin = HEX_WIDTH / 2;
    return {
      left: Math.min(...points.map(({ x }) => x)) - margin,
      right: Math.max(...points.map(({ x }) => x)) + margin,
      top: Math.min(...points.map(({ y }) => y)) - margin,
      bottom: Math.max(...points.map(({ y }) => y)) + margin,
    };
  }, [tiles]);
  const footprint = React.useMemo(
    () => tileFootprintMask(tiles, mapBounds),
    [tiles, mapBounds],
  );
  const boardWidth = mapBounds.right - mapBounds.left;
  const boardHeight = mapBounds.bottom - mapBounds.top;
  // The weather mask follows the board's own footprint. Writing the ground and
  // the footprint image here, beside the camera variables, keeps both contracts
  // on the same element.
  React.useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    element.style.setProperty(
      "--map-weather-ground-left",
      `${mapBounds.left}px`,
    );
    element.style.setProperty("--map-weather-ground-top", `${mapBounds.top}px`);
    element.style.setProperty(
      "--map-weather-ground-right",
      `${mapBounds.right}px`,
    );
    element.style.setProperty(
      "--map-weather-ground-bottom",
      `${mapBounds.bottom}px`,
    );
  }, [viewport, mapBounds]);

  // Reuse the same feather across pans, zooms and ownership changes. A live
  // SVG mask reruns erosion and blur on every repaint in software renderers.
  React.useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const property = "--map-weather-footprint";
    // Keep the vector mask until the bitmap is ready, including on decode failure.
    element.style.setProperty(property, footprint);
    const image = new Image();
    image.onload = () => {
      // Sample the nine-unit feather at three pixels, bounding larger boards.
      const scale = Math.min(1 / 3, 1024 / Math.max(boardWidth, boardHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(boardWidth * scale);
      canvas.height = Math.ceil(boardHeight * scale);
      const context = canvas.getContext("2d");
      if (!context) return;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const bitmap = canvas.toDataURL();
      if (bitmap.startsWith("data:image/png"))
        element.style.setProperty(property, `url("${bitmap}")`);
    };
    image.src = footprint.slice('url("'.length, -2);
    return () => {
      image.onload = null;
    };
  }, [viewport, footprint, boardWidth, boardHeight]);
  const cameraShiftFrame = React.useRef<number>();
  const cancelCameraShift = React.useCallback(() => {
    if (cameraShiftFrame.current === undefined) return;
    cancelAnimationFrame(cameraShiftFrame.current);
    cameraShiftFrame.current = undefined;
  }, []);
  const setCamera = React.useCallback(
    (
      update:
        | CameraTarget
        | ((current: ReturnType<typeof camera.getSnapshot>) => CameraTarget),
      animate = false,
      duration = CAMERA_SHIFT_MS,
    ) => {
      cancelCameraShift();
      const current = camera.getSnapshot();
      const point = typeof update === "function" ? update(current) : update;
      const next = {
        x: Math.max(mapBounds.left, Math.min(mapBounds.right, point.x)),
        y: Math.max(mapBounds.top, Math.min(mapBounds.bottom, point.y)),
        zoom: point.zoom ?? current.zoom,
      };
      if (
        next.x === current.x &&
        next.y === current.y &&
        next.zoom === current.zoom
      )
        return;
      const move = (position: typeof next) => {
        // On zoom, the layout effect moves the stage with the new overlay scale.
        if (position.zoom === zoom) moveStage(position);
        if (
          Math.abs(position.x - cullAnchor.current.x) >= PAN_OVERSCAN ||
          Math.abs(position.y - cullAnchor.current.y) >= PAN_OVERSCAN
        ) {
          cullAnchor.current = position;
          setCullCenter(position);
        }
        camera.move(position);
      };
      if (!animate) {
        move(next);
        return;
      }

      // Advance the stage, scene and hit testing with the same camera coordinates.
      let start: number | undefined;
      const shift = (time: number) => {
        start ??= time;
        const elapsed = time - start;
        if (elapsed >= duration) {
          cameraShiftFrame.current = undefined;
          move(next);
          return;
        }
        const remaining = 1 - elapsed / duration;
        const progress = 1 - remaining * remaining * remaining;
        move({
          x: current.x + (next.x - current.x) * progress,
          y: current.y + (next.y - current.y) * progress,
          zoom: current.zoom + (next.zoom - current.zoom) * progress,
        });
        cameraShiftFrame.current = requestAnimationFrame(shift);
      };
      cameraShiftFrame.current = requestAnimationFrame(shift);
    },
    [camera, mapBounds, moveStage, cancelCameraShift, zoom],
  );
  React.useLayoutEffect(() => {
    moveStage(camera.getSnapshot());
  }, [camera, moveStage]);
  // Bounds and unmount invalidate a shift. Zoom frames only update the stage transform.
  React.useLayoutEffect(
    () => cancelCameraShift,
    [mapBounds, cancelCameraShift],
  );
  const panBy = React.useCallback(
    (dx: number, dy: number) => {
      setCamera((point) => {
        const currentScale = baseScale * point.zoom;
        return {
          x: point.x + dx / currentScale,
          y: point.y + dy / currentScale,
        };
      });
    },
    [baseScale, setCamera],
  );
  const readViewportCenter = React.useCallback(() => {
    const box = viewport.current?.getBoundingClientRect();
    return box
      ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      : undefined;
  }, [viewport]);
  const zoomAt = React.useCallback(
    (
      factor: number,
      from: { clientX: number; clientY: number },
      to = from,
      center = readViewportCenter(),
    ) => {
      if (!center) return;
      const { x, y } = center;
      // Limit zoom at the camera so the projected hexes stay large enough to tap.
      // Keep the same point on the ground under the pointer or pinch midpoint.
      setCamera((point) => {
        const zoom = Math.max(minZoom, Math.min(2, point.zoom * factor));
        const oldScale = baseScale * point.zoom;
        const newScale = baseScale * zoom;
        return {
          x:
            point.x +
            (from.clientX - x) / oldScale -
            (to.clientX - x) / newScale,
          y:
            point.y +
            (from.clientY - y) / oldScale -
            (to.clientY - y) / newScale,
          zoom,
        };
      });
    },
    [readViewportCenter, baseScale, minZoom, setCamera],
  );
  const sceneCamera: SceneCamera = camera;
  return {
    camera: sceneCamera,
    minZoom,
    scale,
    cullCenter,
    setCamera,
    cancelCameraShift,
    panBy,
    readViewportCenter,
    zoomAt,
  };
}
