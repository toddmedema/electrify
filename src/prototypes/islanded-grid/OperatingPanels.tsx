import * as React from "react";
import type { AreaId, IslandDemo } from "./fixture";
import { IslandMap, RepairInspector } from "./shared";
import "./OperatingPanels.scss";

const AREA_IDS: readonly AreaId[] = ["west", "east"];
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

type AreaReading = IslandDemo["areas"][AreaId];

function statusText(area: AreaReading) {
  return area.unserved > 0
    ? `${decimal.format(area.unserved)} MW short`
    : `${decimal.format(area.reserve)} MW spare`;
}

export default function OperatingPanels({ demo }: { demo: IslandDemo }) {
  const [chosenArea, setChosenArea] = React.useState<AreaId>();
  const [highlight, setHighlight] = React.useState<AreaId>();
  const { west, east } = demo.areas;
  const mobileArea =
    chosenArea ?? (east.unserved > west.unserved ? "east" : "west");
  const chartMax = Math.max(
    west.supply,
    east.supply,
    west.demand,
    east.demand,
    1,
  );

  const selectArea = (id: AreaId) => {
    setChosenArea(id);
    setHighlight(id);
  };

  return (
    <div className="operating-panels">
      <div className="operating-panels-map">
        <IslandMap
          demo={demo}
          highlightedArea={highlight}
          onAreaSelect={selectArea}
        />
        {demo.inspectedRoute && (
          <div className="operating-panels-inspector">
            <RepairInspector demo={demo} />
          </div>
        )}
      </div>

      <section
        className="operating-panels-readouts"
        aria-label="Area operations"
      >
        <div className="operating-panels-switch" role="group" aria-label="Area">
          {AREA_IDS.map((id) => {
            const area = demo.areas[id];
            return (
              <button
                key={id}
                type="button"
                className="island-button"
                aria-pressed={mobileArea === id}
                onClick={() => selectArea(id)}
              >
                <span>{area.name}</span>
                <span data-short={area.unserved > 0}>{statusText(area)}</span>
              </button>
            );
          })}
        </div>

        <div className="operating-panels-comparison">
          {AREA_IDS.map((id) => {
            const area = demo.areas[id];
            return (
              <section
                key={id}
                className="island-panel operating-panels-card"
                data-area={id}
                data-mobile-active={mobileArea === id}
                data-highlighted={highlight === id}
                aria-label={area.name}
              >
                <div className="operating-panels-card-head">
                  <div>
                    <h2>{area.name}</h2>
                    <span
                      className="operating-panels-status"
                      data-short={area.unserved > 0}
                    >
                      {statusText(area)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="island-button"
                    aria-label={`Show ${area.name} on map`}
                    aria-pressed={highlight === id}
                    onClick={() =>
                      setHighlight((current) =>
                        current === id ? undefined : id,
                      )
                    }
                  >
                    Show on map
                  </button>
                </div>

                <div
                  className="operating-panels-meter"
                  data-short={area.unserved > 0}
                  aria-hidden="true"
                >
                  <div
                    style={{ width: `${(area.supply / chartMax) * 100}%` }}
                  />
                  <span
                    style={{ left: `${(area.demand / chartMax) * 100}%` }}
                  />
                </div>

                <dl className="operating-panels-metrics">
                  <div>
                    <dt>Supply</dt>
                    <dd>{decimal.format(area.supply)} MW</dd>
                  </div>
                  <div>
                    <dt>Demand</dt>
                    <dd>{decimal.format(area.demand)} MW</dd>
                  </div>
                  <div>
                    <dt>Stored energy</dt>
                    <dd>{decimal.format(area.storage)} MWh</dd>
                  </div>
                </dl>
              </section>
            );
          })}
        </div>
      </section>
    </div>
  );
}
