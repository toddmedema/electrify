import { useEffect, useLayoutEffect } from "react";
import { root } from "../../Root";
import { finishStartup } from "../../desktop/Startup";
import { formatCash, useIslandDemo } from "./fixture";
import OutageOverlay from "./OutageOverlay";
import SideSelector from "./SideSelector";
import OperatingPanels from "./OperatingPanels";
import SplitScreen from "./SplitScreen";
import "./Preview.scss";

const layouts = [
  { label: "Outage overlay", Component: OutageOverlay },
  { label: "Side selector", Component: SideSelector },
  { label: "Operating panels", Component: OperatingPanels },
  { label: "Split-screen", Component: SplitScreen },
] as const;

const params = new URLSearchParams(window.location.search);
const requestedLayout = Number(params.get("layout"));
const layoutIndex =
  requestedLayout >= 1 &&
  requestedLayout <= layouts.length &&
  Number.isInteger(requestedLayout)
    ? requestedLayout - 1
    : 0;

function Preview() {
  const demo = useIslandDemo(params.get("stage") === "islanded" ? 2 : 0);
  useLayoutEffect(() => finishStartup(), []);
  const { Component, label } = layouts[layoutIndex];
  const shortfall = demo.areas.west.unserved + demo.areas.east.unserved;
  const repaired = demo.step >= 2 && demo.connected;
  const moderate =
    demo.routes.filter(({ status }) => status === "available").length === 1;
  const minutes = (12 * 60 + 45 + demo.step * 15) % 1440;
  const stamp = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const gridStatus = repaired
    ? "Grid reconnected"
    : demo.connected
      ? "One connected grid"
      : "Two isolated grids";
  const hazardStatus =
    demo.step === 0
      ? "Snowstorm forecast"
      : demo.step === 1
        ? "Snowstorm · Mountain Pass down"
        : repaired
          ? "First crossing restored"
          : "Snowstorm · Both crossings down";
  const { speed, advance } = demo;
  useEffect(() => {
    if (speed === "PAUSED") return;
    const interval = window.setInterval(
      advance,
      speed === "NORMAL" ? 2200 : 950,
    );
    return () => window.clearInterval(interval);
  }, [speed, advance]);
  return (
    <main
      className="island-preview"
      data-current-layout={layoutIndex + 1}
      data-grid-state={demo.connected ? "connected" : "isolated"}
    >
      <header className="island-shell-header">
        <div className="island-shell-toolbar">
          <div className="island-title">
            <span className="island-title-icon" aria-hidden="true">
              ϟ
            </span>
            <h1>Mountain Pass</h1>
          </div>
          <div className="island-company">
            <div>
              <small>Cash</small>
              <strong aria-label={`Company cash ${formatCash(demo.cash)}`}>
                {formatCash(demo.cash)}
              </strong>
            </div>
            <div>
              <small>Feb 8</small>
              <strong>{stamp}</strong>
            </div>
          </div>
          <div className="island-speed" aria-label="Simulation speed">
            <button
              className="island-button"
              type="button"
              aria-label="Pause"
              aria-pressed={speed === "PAUSED"}
              onClick={() => demo.setSpeed("PAUSED")}
            >
              Ⅱ
            </button>
            <button
              className="island-button"
              type="button"
              aria-label="Run"
              aria-pressed={speed === "NORMAL"}
              onClick={() => demo.setSpeed("NORMAL")}
            >
              ▶
            </button>
            <button
              className="island-button"
              type="button"
              aria-label="Fast"
              aria-pressed={speed === "FAST"}
              onClick={() => demo.setSpeed("FAST")}
            >
              ▸▸
            </button>
            <button
              type="button"
              className="island-button island-button-primary island-advance"
              onClick={demo.advance}
            >
              Advance 15 min
            </button>
          </div>
        </div>
        <div className="island-shell-status">
          <span data-tone={shortfall ? "outage" : "good"} role="status">
            <span className="island-status-dot" aria-hidden="true" />
            <strong>{gridStatus}</strong>
            {shortfall > 0 && (
              <span className="island-total-shortfall">
                · {shortfall} MW unserved
              </span>
            )}
          </span>
          <span
            className="island-weather-status"
            data-tone={demo.step && !repaired ? "warning" : undefined}
          >
            {hazardStatus}
          </span>
          {demo.connected && !repaired && moderate && (
            <span className="island-status-backup">Ridge Route still open</span>
          )}
        </div>
      </header>
      <section className="island-layout-stage" aria-label={label}>
        <Component demo={demo} />
      </section>
      <footer className="island-shell-footer">
        <nav aria-label="Prototype layout">
          {layouts.map(({ label: title }, index) => (
            <a
              key={title}
              href={`?layout=${index + 1}`}
              aria-current={layoutIndex === index ? "page" : undefined}
            >
              {title}
            </a>
          ))}
        </nav>
        <button type="button" className="island-button" onClick={demo.reset}>
          Reset scenario
        </button>
      </footer>
    </main>
  );
}

export function showIslandPreview() {
  document.documentElement.dataset.theme =
    localStorage.getItem("theme") === "dark" ? "dark" : "light";
  document.title = "Electrify · Mountain Pass UI prototypes";
  root.render(<Preview />);
}
