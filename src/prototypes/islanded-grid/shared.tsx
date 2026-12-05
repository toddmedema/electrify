import {
  formatCash,
  RESERVE_COST,
  type AreaReadout,
  type IslandDemo,
} from "./fixture";

export { IslandMap } from "./IslandMap";

export function AreaMetrics({
  area,
  compact = false,
}: {
  area: AreaReadout;
  compact?: boolean;
}) {
  return (
    <section
      className="island-area-metrics"
      data-compact={compact}
      aria-label={area.name}
    >
      <header>
        <h2>{area.name}</h2>
        <strong data-unserved={area.unserved > 0}>
          {area.unserved > 0 ? `${area.unserved} MW unserved` : "Demand met"}
        </strong>
      </header>
      <dl>
        <div>
          <dt>Local supply</dt>
          <dd>{area.supply} MW</dd>
        </div>
        <div>
          <dt>Demand</dt>
          <dd>{area.demand} MW</dd>
        </div>
        <div>
          <dt>Spare supply</dt>
          <dd>{area.reserve} MW</dd>
        </div>
        {!compact && (
          <div>
            <dt>Stored energy</dt>
            <dd>{area.storage} MWh</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

export function RepairInspector({ demo }: { demo: IslandDemo }) {
  const route = demo.routes.find(({ id }) => id === demo.inspectedRoute);
  if (!route) return null;
  const status =
    route.status === "available"
      ? "Open"
      : route.status === "down"
        ? "Down"
        : "Repair queued";
  const otherRouteOpen = demo.routes.some(
    ({ id, status }) => id !== route.id && status === "available",
  );
  return (
    <section
      className="island-panel island-repair-inspector"
      aria-label="Crossing inspector"
    >
      <header>
        <div>
          <h2>{route.name}</h2>
          <span className="island-note">West Valley ↔ East Ridge</span>
        </div>
        <button
          type="button"
          className="island-button island-close"
          aria-label="Close crossing inspector"
          onClick={demo.closeRoute}
        >
          ×
        </button>
      </header>
      <strong data-route-status={route.status}>{status}</strong>
      <p>
        {route.status === "available"
          ? "Power can cross between both sides."
          : route.status === "repairing"
            ? "The crossing reopens at the next dispatch."
            : otherRouteOpen
              ? "Repair adds a backup crossing."
              : "Repair reconnects both sides at the next dispatch."}
      </p>
      {route.status === "down" && (
        <button
          type="button"
          className="island-button island-button-primary"
          disabled={demo.cash < route.cost}
          onClick={() => demo.repairRoute(route.id)}
        >
          Repair crossing <span>{formatCash(route.cost)}</span>
        </button>
      )}
    </section>
  );
}

export function AreaFleet({
  area,
  demo,
}: {
  area: AreaReadout;
  demo: IslandDemo;
}) {
  const fleet =
    area.id === "west"
      ? ["Combined-cycle gas", "Wind farm"]
      : ["Gas peaker", "Wind farm"];
  const built = demo.hasReserve(area.id);
  return (
    <section className="island-area-fleet" aria-label={`${area.name} fleet`}>
      <h3>Fleet</h3>
      <ul>
        {fleet.map((asset) => (
          <li key={asset}>{asset}</li>
        ))}
        <li>
          Battery <strong>{area.storage} MWh stored</strong>
        </li>
        {built && (
          <li>
            Temporary generation <strong>+35 MW</strong>
          </li>
        )}
      </ul>
      {!built && (
        <button
          type="button"
          className="island-button"
          disabled={demo.cash < RESERVE_COST}
          onClick={() => demo.addReserve(area.id)}
        >
          Add local generation <span>{formatCash(RESERVE_COST)}</span>
        </button>
      )}
    </section>
  );
}
