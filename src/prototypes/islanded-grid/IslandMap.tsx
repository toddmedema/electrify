import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  hexCenter,
  hexWires,
} from "../../components/base/TerritoryHexGeometry";
import { TERRITORY_OWNER_PALETTE } from "../../components/base/TerritoryMapLayout";
import TerritoryScene3D from "../../components/base/territory-3d/TerritoryScene3D";
import type { RendererState } from "../../components/base/territory-3d/TerritoryCanvas3D";
import { frontierTerritoryId } from "../../data/Territories";
import type { TerritoryTileDefinition } from "../../data/TerritoryTiles";
import type {
  TerritoryTileView,
  TileFacilityView,
} from "../../helpers/TerritoryMapState";
import type { TerrainType } from "../../Types";
import {
  areaIds,
  areaNames,
  type AreaId,
  type IslandDemo,
  type RouteId,
} from "./fixture";

const assets: Record<string, TileFacilityView> = {
  "-4,-2": {
    name: "Natural Gas CC",
    fuel: "Natural Gas",
    peakW: 100e6,
    yearsToBuildLeft: 0,
  },
  "-4,1": { name: "Wind", fuel: "Wind", peakW: 40e6, yearsToBuildLeft: 0 },
  "-2,0": { name: "Battery", peakW: 20e6, peakWh: 80e6, yearsToBuildLeft: 0 },
  "3,-1": { name: "Wind", fuel: "Wind", peakW: 40e6, yearsToBuildLeft: 0 },
  "4,2": {
    name: "Natural Gas Peaker",
    fuel: "Natural Gas",
    peakW: 50e6,
    yearsToBuildLeft: 0,
  },
  "2,1": { name: "Battery", peakW: 12e6, peakWh: 40e6, yearsToBuildLeft: 0 },
};

const areasByMap: Record<
  AreaId,
  { city: [number, number]; label: [number, number]; cameraX: number }
> = {
  west: { city: [-3, 0], label: [-405, -70], cameraX: -352 },
  east: { city: [3, 0], label: [430, -58], cameraX: 386 },
};
const routeRows: Record<RouteId, number> = { pass: -2, ridge: 2 };

function defineTerritory(): TerritoryTileView[] {
  const views: TerritoryTileView[] = [];
  for (let row = -5; row <= 5; row++) {
    for (let col = -7; col <= 7; col++) {
      const q = col - Math.floor(row / 2);
      const id = frontierTerritoryId(q, row)!;
      const area = col < 0 ? "west" : "east";
      const city =
        areasByMap[area].city[0] === col && areasByMap[area].city[1] === row;
      const smallTown = (col === 4 && row === -3) || (col === -4 && row === 3);
      const crossing = Object.values(routeRows).includes(row);
      const terrain: TerrainType =
        Math.abs(col) <= 1 && !crossing
          ? "mountain"
          : col <= -6
            ? "lake"
            : col === -5 && row >= -2
              ? "river"
              : col === 1 || (col === 2 && row !== 1 && row % 2 === 0)
                ? "hills"
                : (Math.abs(row) > 2 || (col * 7 + row * 3) % 5 === 0) &&
                    !city &&
                    !smallTown
                  ? "forest"
                  : "plains";
      const facility = assets[`${col},${row}`];
      const tileBase = { id, territoryId: id, q, r: row, terrain };
      const tile: TerritoryTileDefinition =
        city || smallTown
          ? {
              ...tileBase,
              city: {
                size: city ? "large" : "small",
                name: city ? areaNames[area] : undefined,
              },
            }
          : { ...tileBase, siteKind: "general", maxPeakW: 120e6 };
      const owned = Math.abs(col) <= 4 && Math.abs(row) <= 3;
      views.push({
        tile,
        owned,
        ownerKey: owned ? "you" : undefined,
        ownerName: owned ? "You" : "",
        developed:
          Boolean(tile.city || facility) || (crossing && Math.abs(col) <= 3),
        facility,
        visibilityDistance: 0,
      });
    }
  }
  return views;
}

const board = defineTerritory();
const tiles = board.map(({ tile }) => tile);
const growth = new Map();
const islandOwnership = board.map(({ tile, ownerKey }) => ({
  tile,
  ownerKey: ownerKey
    ? hexCenter(tile).x < 0
      ? "peer:west"
      : "peer:east"
    : undefined,
}));
const areaBorderColors = {
  west: "var(--territory-owner-you)",
  east: "var(--territory-owner-you)",
};
const daylight = { sunrise: 410, sunset: 1080, daylight: "normal" } as const;

export function IslandMap({
  demo,
  area,
  highlightedArea,
  className,
  children,
  onAreaSelect,
}: {
  demo: IslandDemo;
  area?: AreaId;
  highlightedArea?: AreaId;
  className?: string;
  children?: ReactNode;
  onAreaSelect?: (id: AreaId) => void;
}) {
  const map = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number }>();
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [renderer, setRenderer] = useState<RendererState>("loading");
  const [pan, setPan] = useState({ x: 0, y: 0, zoom: 1 });
  const dark = document.documentElement.dataset.theme === "dark";

  useEffect(() => {
    const element = map.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const baseScale = Math.min(
    size.width /
      (area ? 735 : Math.min(1530, Math.max(925, size.width * 1.18))),
    size.height / 530,
  );
  const snapshot = useMemo(
    () => ({
      x: (area ? areasByMap[area].cameraX : 0) + pan.x,
      y: -17 + pan.y,
      zoom: pan.zoom,
    }),
    [area, pan],
  );
  const camera = useMemo(
    () => ({ subscribe: () => () => {}, getSnapshot: () => snapshot }),
    [snapshot],
  );
  const scale = baseScale * pan.zoom;
  const project = (x: number, y: number) => ({
    x: size.width / 2 + (x - snapshot.x) * scale,
    y: size.height / 2 + (y - snapshot.y) * scale,
  });

  const passStatus = demo.routes[0].status;
  const ridgeStatus = demo.routes[1].status;
  const wires = useMemo(() => {
    const developed = new Set(
      board.filter((view) => view.developed).map(({ tile }) => tile.id),
    );
    return hexWires(
      tiles,
      ({ id }) => developed.has(id),
      (a, b) => {
        if (a.r !== b.r) return true;
        const status = a.r === routeRows.pass ? passStatus : ridgeStatus;
        const center = (hexCenter(a).x + hexCenter(b).x) / 2;
        return Math.abs(center) > 100 || status === "available";
      },
    );
  }, [passStatus, ridgeStatus]);
  const selectedTile = highlightedArea
    ? tiles.find(({ city }) => city?.name === areaNames[highlightedArea])
    : undefined;
  const changeZoom = (factor: number) =>
    setPan((old) => ({
      ...old,
      zoom: Math.min(1.85, Math.max(0.7, old.zoom * factor)),
    }));
  return (
    <div
      ref={map}
      className={`island-map ${className ?? ""}`}
      data-map-area={area ?? "overview"}
      data-map-highlight={highlightedArea}
      onPointerDown={(event) => {
        if (
          event.button !== 0 ||
          (event.target as HTMLElement).closest("button")
        )
          return;
        drag.current = { x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const last = drag.current;
        if (!last || !scale) return;
        const dx = (last.x - event.clientX) / scale;
        const dy = (last.y - event.clientY) / scale;
        drag.current = { x: event.clientX, y: event.clientY };
        setPan((old) => ({
          ...old,
          x: Math.max(-520, Math.min(520, old.x + dx)),
          y: Math.max(-250, Math.min(250, old.y + dy)),
        }));
      }}
      onLostPointerCapture={() => {
        drag.current = undefined;
      }}
    >
      {size.width > 1 && (
        <TerritoryScene3D
          views={board}
          tiles={tiles}
          authoredInland
          cityGrowth={growth}
          ownership={demo.connected ? board : islandOwnership}
          ownerPalette={TERRITORY_OWNER_PALETTE[dark ? "dark" : "light"]}
          peerColors={areaBorderColors}
          selectedTile={selectedTile}
          wires={wires}
          minute={demo.step * 15}
          minuteOfDay={Math.min(945, 760 + demo.step * 15)}
          speed={demo.speed}
          runKey={area ?? "overview"}
          frame={{
            ...size,
            dpr: 1,
            background: dark ? [0.12, 0.17, 0.19] : [0.74, 0.82, 0.83],
            cityService: area
              ? 1 - demo.areas[area].unserved / demo.areas[area].demand
              : 1,
            visible: true,
            motionAllowed: !matchMedia("(prefers-reduced-motion: reduce)")
              .matches,
            playbackRate: 1,
          }}
          camera={camera}
          baseScale={baseScale}
          daylight={daylight}
          dark={dark}
          onState={setRenderer}
        />
      )}
      {renderer === "unavailable" && (
        <span className="island-map-fallback">3D map unavailable</span>
      )}
      <svg
        className="island-map-routes"
        aria-hidden="true"
        width={size.width}
        height={size.height}
      >
        {demo.routes.map(({ id, status }) => {
          const row = routeRows[id];
          const y = hexCenter({ q: 0, r: row }).y;
          const start = project(-365, y);
          const end = project(361, y);
          const middle = project(0, y);
          return (
            <path
              key={id}
              data-route-status={status}
              d={`M ${start.x} ${start.y} H ${middle.x - 22} M ${middle.x + 22} ${middle.y} H ${end.x}`}
            />
          );
        })}
      </svg>
      {demo.routes.map(({ id, name, status }) => {
        const { x, y } = project(0, hexCenter({ q: 0, r: routeRows[id] }).y);
        return (
          <button
            className="island-route-map-button"
            type="button"
            key={id}
            data-route={id}
            data-route-status={status}
            aria-label={`Inspect ${name}, ${status}`}
            aria-pressed={demo.inspectedRoute === id}
            style={{
              left: Math.max(68, Math.min(size.width - 68, x)),
              top: Math.max(43, Math.min(size.height - 46, y)),
            }}
            onClick={() => demo.inspectRoute(id)}
          >
            <span className="island-route-symbol" aria-hidden="true">
              {status === "available"
                ? "↔"
                : status === "repairing"
                  ? "◷"
                  : "×"}
            </span>
            <span>
              {name}
              <small>
                {status === "available"
                  ? "Open"
                  : status === "down"
                    ? "Down"
                    : "Repairing"}
              </small>
            </span>
          </button>
        );
      })}
      {areaIds
        .filter((id) => !area || area === id)
        .map((id) => {
          const [x, y] = areasByMap[id].label;
          const point = project(x, y);
          const position = {
            left: Math.max(66, Math.min(size.width - 66, point.x)),
            top: Math.max(32, Math.min(size.height - 33, point.y)),
          };
          const label = areaNames[id];
          return onAreaSelect ? (
            <button
              type="button"
              className="island-map-area-label"
              style={position}
              key={id}
              data-area={id}
              data-unserved={demo.areas[id].unserved > 0}
              data-highlighted={highlightedArea === id}
              aria-label={`Locate ${label}`}
              onClick={() => onAreaSelect(id)}
            >
              {label}
            </button>
          ) : (
            <span
              className="island-map-area-label"
              style={position}
              key={id}
              data-area={id}
              data-unserved={demo.areas[id].unserved > 0}
              data-highlighted={highlightedArea === id}
            >
              {label}
            </span>
          );
        })}
      <div className="island-map-controls" aria-label="Map controls">
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => changeZoom(1.2)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => changeZoom(1 / 1.2)}
        >
          −
        </button>
        <button
          type="button"
          aria-label="Reset map view"
          onClick={() => setPan({ x: 0, y: 0, zoom: 1 })}
        >
          ↻
        </button>
      </div>
      <div className="island-map-overlay">{children}</div>
    </div>
  );
}
