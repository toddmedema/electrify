import * as React from "react";
import type { AreaId, IslandDemo } from "./fixture";
import { AreaFleet, IslandMap, RepairInspector } from "./shared";
import "./SideSelector.scss";

const VIEWS = ["overview", "west", "east"] as const;
type GridView = (typeof VIEWS)[number];
type AreaReadout = IslandDemo["areas"][AreaId];

const ROUTE_STATUS = {
  available: "Open",
  down: "Down",
  repairing: "Repair underway",
} as const;

function areaStatus(area: AreaReadout, connected: boolean) {
  if (area.unserved > 0) return `${area.unserved} MW unserved`;
  if (connected) return "Sharing power";
  return area.reserve > 0 ? `${area.reserve} MW reserve` : "Demand met";
}

function AreaDispatch({
  area,
  connected,
}: {
  area: AreaReadout;
  connected: boolean;
}) {
  const maximum = Math.max(area.supply, area.demand, 1);
  const readings = [
    { label: "Supply", megawatts: area.supply },
    { label: "Demand", megawatts: area.demand },
  ];

  return (
    <section
      className="island-panel selector-dispatch"
      aria-label={`${area.name} dispatch`}
    >
      <div className="selector-dispatch-heading">
        <h2>Dispatch</h2>
        <span data-shortage={area.unserved > 0 || undefined}>
          {areaStatus(area, connected)}
        </span>
      </div>
      <dl>
        {readings.map(({ label, megawatts }) => (
          <div className="selector-chart-row" key={label}>
            <dt>{label}</dt>
            <dd>{megawatts} MW</dd>
            <dd className="selector-chart-track" aria-hidden="true">
              <span style={{ width: `${(megawatts / maximum) * 100}%` }} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function CrossingList({ demo }: { demo: IslandDemo }) {
  return (
    <section
      className="island-panel selector-crossings"
      aria-labelledby="island-selector-crossings"
    >
      <h2 id="island-selector-crossings">Crossings</h2>
      {demo.routes.map((route) => (
        <button
          className="island-button selector-crossing"
          data-route-status={route.status}
          key={route.id}
          onClick={() => demo.inspectRoute(route.id)}
          type="button"
        >
          <span>{route.name}</span>
          <span>{ROUTE_STATUS[route.status]}</span>
          <span aria-hidden="true">›</span>
        </button>
      ))}
    </section>
  );
}

export default function SideSelector({ demo }: { demo: IslandDemo }) {
  const [view, setView] = React.useState<GridView>(() => {
    const requested = new URLSearchParams(window.location.search).get("focus");
    return requested === "west" || requested === "east"
      ? requested
      : "overview";
  });
  const area = view === "overview" ? undefined : demo.areas[view];
  const other = area
    ? demo.areas[area.id === "east" ? "west" : "east"]
    : undefined;
  const focusStatus =
    other ?? Object.values(demo.areas).find((entry) => entry.unserved > 0);

  return (
    <section className="island-side-selector" aria-label="Grid workspace">
      <div className="selector-controls">
        <div className="selector-views" role="group" aria-label="Grid view">
          {VIEWS.map((entry) => (
            <button
              aria-controls="island-selector-workspace"
              aria-pressed={view === entry}
              className="island-button"
              key={entry}
              onClick={() => setView(entry)}
              type="button"
            >
              {entry === "overview" ? "Overview" : demo.areas[entry].name}
            </button>
          ))}
        </div>
        <p
          aria-live="polite"
          className="selector-context"
          data-shortage={(focusStatus?.unserved ?? 0) > 0 || undefined}
        >
          {focusStatus ? (
            <>
              <span>{focusStatus.name}</span>
              <strong>{areaStatus(focusStatus, demo.connected)}</strong>
            </>
          ) : demo.connected ? (
            "One connected grid"
          ) : (
            "Two isolated grids"
          )}
        </p>
      </div>

      <div
        className="selector-workspace"
        data-inspecting-crossing={
          demo.inspectedRoute !== undefined || undefined
        }
        id="island-selector-workspace"
      >
        <div className="selector-map">
          <IslandMap area={area?.id} demo={demo} onAreaSelect={setView} />
        </div>
        <aside
          className="selector-tools"
          aria-label={area ? `${area.name} tools` : "Grid tools"}
        >
          {demo.inspectedRoute !== undefined ? (
            <RepairInspector demo={demo} />
          ) : area ? (
            <>
              <AreaDispatch area={area} connected={demo.connected} />
              <AreaFleet area={area} demo={demo} />
              <CrossingList demo={demo} />
            </>
          ) : (
            <>
              <CrossingList demo={demo} />
              <section
                className="island-panel selector-summary"
                aria-label="Area status"
              >
                {Object.values(demo.areas).map((entry) => (
                  <div
                    key={entry.id}
                    data-shortage={entry.unserved > 0 || undefined}
                  >
                    <strong>{entry.name}</strong>
                    <span>{areaStatus(entry, demo.connected)}</span>
                  </div>
                ))}
              </section>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
