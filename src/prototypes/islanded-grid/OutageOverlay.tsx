import type { AreaReadout, IslandDemo } from "./fixture";
import { IslandMap, RepairInspector } from "./shared";
import "./OutageOverlay.scss";

function LocalReadout({ area }: { area: AreaReadout }) {
  return (
    <section
      className="outageOverlayReadout island-panel"
      data-area={area.id}
      aria-label={area.name}
    >
      <h2>{area.name}</h2>
      <strong data-shortage={area.unserved > 0}>
        {area.unserved > 0
          ? `${area.unserved} MW unserved`
          : `${area.reserve} MW spare`}
      </strong>
      <div className="outageOverlayPower">
        <span>{area.supply} MW supply</span>
        <span>{area.demand} MW demand</span>
      </div>
    </section>
  );
}

export default function OutageOverlay({ demo }: { demo: IslandDemo }) {
  const availableRoutes = demo.routes.filter(
    (route) => route.status === "available",
  );
  const nextRepair = demo.routes.find((route) => route.status === "down");
  const repairQueued = demo.routes.some(
    (route) => route.status === "repairing",
  );
  const routeStatus = demo.connected
    ? availableRoutes.length === 1
      ? `${availableRoutes[0].name} keeps the grid connected`
      : "Both crossings open"
    : repairQueued
      ? "Crossing repair queued"
      : "Both crossings down";

  return (
    <section className="outageOverlay" aria-label="Mountain Pass grid map">
      <IslandMap demo={demo} className="outageOverlayMap">
        <div className="outageOverlayRouteStatus island-panel">
          <span role="status">{routeStatus}</span>
          {!demo.connected && nextRepair && !demo.inspectedRoute && (
            <button
              className="island-button island-button-primary"
              type="button"
              onClick={() => demo.inspectRoute(nextRepair.id)}
            >
              Find a repair
            </button>
          )}
        </div>
        {!demo.connected && (
          <div className="outageOverlayReadouts">
            <LocalReadout area={demo.areas.west} />
            <LocalReadout area={demo.areas.east} />
          </div>
        )}
      </IslandMap>
      {demo.inspectedRoute && (
        <div className="outageOverlayInspector">
          <RepairInspector demo={demo} />
        </div>
      )}
    </section>
  );
}
