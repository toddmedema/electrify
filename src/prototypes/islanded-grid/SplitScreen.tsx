import { useState } from "react";
import type { AreaId, AreaReadout, IslandDemo } from "./fixture";
import { AreaFleet, IslandMap, RepairInspector } from "./shared";
import "./SplitScreen.scss";

const areaIds: readonly AreaId[] = ["west", "east"];

const routeStatus = {
  available: "Open",
  down: "Down",
  repairing: "Repairing",
} as const;

function serviceText(area: AreaReadout, connected: boolean) {
  if (area.unserved) return `${area.unserved} MW unserved`;
  if (area.reserve) return `${area.reserve} MW spare`;
  if (connected && area.supply < area.demand) return "Using shared supply";
  return "Demand met";
}

function SplitPane({
  area,
  demo,
  mobileActive,
}: {
  area: AreaReadout;
  demo: IslandDemo;
  mobileActive: boolean;
}) {
  const [fleetOpen, setFleetOpen] = useState(false);
  return (
    <section
      className="split-island-pane"
      aria-labelledby={`split-${area.id}-heading`}
      data-mobile-active={mobileActive}
    >
      <header className="split-island-pane-header">
        <div className="split-island-area">
          <h2 id={`split-${area.id}-heading`}>{area.name}</h2>
          <span
            className="split-island-service"
            data-shortage={area.unserved > 0}
          >
            {serviceText(area, demo.connected)}
          </span>
        </div>
        <button
          type="button"
          className="island-button split-island-fleet-toggle"
          aria-expanded={fleetOpen}
          aria-label={`${area.name} fleet`}
          aria-controls={`split-${area.id}-fleet`}
          onClick={() => setFleetOpen((open) => !open)}
        >
          Fleet
        </button>
        <dl className="split-island-metrics">
          <div>
            <dt>Local supply</dt>
            <dd>{area.supply} MW</dd>
          </div>
          <div>
            <dt>Demand</dt>
            <dd>{area.demand} MW</dd>
          </div>
          <div>
            <dt>Stored</dt>
            <dd>{area.storage} MWh</dd>
          </div>
        </dl>
      </header>
      <div className="split-island-map">
        <IslandMap demo={demo} area={area.id} />
        <div
          id={`split-${area.id}-fleet`}
          className="split-island-fleet island-panel"
          hidden={!fleetOpen}
        >
          {fleetOpen && <AreaFleet area={area} demo={demo} />}
        </div>
      </div>
    </section>
  );
}

export default function SplitScreen({ demo }: { demo: IslandDemo }) {
  const [mobileArea, setMobileArea] = useState<AreaId>("east");

  return (
    <div className="split-island">
      <div
        className="split-island-crossings"
        role="group"
        aria-label="Crossings"
      >
        <strong>
          {demo.connected ? "Shared dispatch" : "Independent dispatch"}
        </strong>
        <div className="split-island-routes">
          {demo.routes.map((route) => (
            <button
              key={route.id}
              type="button"
              className="island-button split-island-route"
              aria-pressed={demo.inspectedRoute === route.id}
              onClick={() => demo.inspectRoute(route.id)}
            >
              <span>{route.name}</span>
              <span
                className="split-island-route-status"
                data-status={route.status}
              >
                {routeStatus[route.status]}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="split-island-switch" role="group" aria-label="Map area">
        {areaIds.map((id) => {
          const area = demo.areas[id];
          return (
            <button
              key={id}
              type="button"
              className="island-button split-island-side-toggle"
              aria-pressed={mobileArea === id}
              onClick={() => setMobileArea(id)}
            >
              <strong>{area.name}</strong>
              <span
                className="split-island-service"
                data-shortage={area.unserved > 0}
              >
                {serviceText(area, demo.connected)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="split-island-stage">
        <div className="split-island-panes">
          {areaIds.map((id) => (
            <SplitPane
              key={id}
              area={demo.areas[id]}
              demo={demo}
              mobileActive={mobileArea === id}
            />
          ))}
        </div>
        {demo.inspectedRoute && (
          <div className="split-island-inspector">
            <RepairInspector demo={demo} />
          </div>
        )}
      </div>
    </div>
  );
}
