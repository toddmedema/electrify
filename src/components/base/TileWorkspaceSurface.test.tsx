import * as React from "react";
import { Button } from "@mui/material";
import { act, fireEvent, render, screen } from "@testing-library/react";
import TileWorkspaceSurface from "./TileWorkspaceSurface";
import { facilityOutputFactor } from "../../helpers/Financials";
import {
  formatSummaryPercent,
  formatWattsOfPeak,
} from "../../helpers/SummaryFormat";
import { createGame } from "../../testing/Simulator";

afterEach(() => {
  document.documentElement.removeAttribute("data-controller-input");
});

it.each([false, true])(
  "focuses new content without restoring the map until the surface closes (controller: %s)",
  (controller) => {
    if (controller) document.documentElement.dataset.controllerInput = "true";
    const mapFocused = jest.fn();
    const show = (focusKey: number, title = "Build", open = true) => (
      <React.StrictMode>
        <div className="territoryNetwork">
          <button className="territoryTileTarget" tabIndex={0}>
            Selected tile
          </button>
          <button className="territoryMapLayerToggle" aria-label="Map layers" />

          {open && (
            <TileWorkspaceSurface
              title={title}
              focusKey={focusKey}
              onClose={jest.fn()}
            >
              <button>More information</button>
              <Button variant="contained">Project control</Button>
            </TileWorkspaceSurface>
          )}
        </div>
      </React.StrictMode>
    );
    const { rerender } = render(show(1));
    screen
      .getByRole("button", { name: "Selected tile" })
      .addEventListener("focus", mapFocused);
    const heading = screen.getByRole("heading", { level: 3 });
    const control = screen.getByRole("button", { name: "Project control" });
    const entry = controller ? control : heading;
    expect(entry).toHaveFocus();
    const secondary = screen.getByRole("button", { name: "More information" });
    act(() => secondary.focus());
    rerender(show(1, "Updated display value"));
    expect(secondary).toHaveFocus();
    rerender(show(2));
    expect(entry).toHaveFocus();
    expect(mapFocused).not.toHaveBeenCalled();
    rerender(show(2, "Build", false));
    expect(screen.getByRole("button", { name: "Map layers" })).toHaveFocus();
    expect(mapFocused).not.toHaveBeenCalled();
  },
);

it.each(["modal", "menu", "listbox"])(
  "leaves Escape to a foreground %s before closing the tile surface",
  (overlay) => {
    const close = jest.fn();
    const { rerender } = render(
      <>
        <TileWorkspaceSurface title="Site" focusKey="site" onClose={close}>
          Site controls
        </TileWorkspaceSurface>
        <div
          className={overlay === "modal" ? "MuiModal-root" : undefined}
          role={overlay === "modal" ? undefined : overlay}
        >
          Foreground controls
        </div>
      </>,
    );
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Site" }), {
      key: "Escape",
    });
    expect(close).not.toHaveBeenCalled();
    rerender(
      <TileWorkspaceSurface title="Site" focusKey="site" onClose={close}>
        Site controls
      </TileWorkspaceSurface>,
    );
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Site" }), {
      key: "Escape",
    });
    expect(close).toHaveBeenCalledTimes(1);
  },
);

it("closes on Escape while the hidden game menu remains mounted", () => {
  const close = jest.fn();
  render(
    <>
      <TileWorkspaceSurface title="Site" focusKey="site" onClose={close}>
        Site controls
      </TileWorkspaceSurface>
      <div
        id="gameCardMenu"
        className="MuiPopover-root MuiMenu-root MuiModal-root MuiModal-hidden"
        aria-hidden="true"
      >
        <ul role="menu" aria-label="Game menu">
          <li role="menuitem">Settings</li>
        </ul>
      </div>
    </>,
  );

  expect(
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Site" }), {
      key: "Escape",
    }),
  ).toBe(false);
  expect(close).toHaveBeenCalledTimes(1);
});

it.each(["Hydro", "Natural Gas"] as const)(
  "rates a worn %s plant by what it can still deliver, like its Fleet row",
  (fuel) => {
    const game = createGame({ scenarioId: 108, seed: 4242 });
    const plant = game.facilities.find((f) => f.fuel === fuel)!;
    plant.annualOutputDegradation = 0.01;
    plant.currentW = plant.peakW / 2;
    const rated = plant.peakW * facilityOutputFactor(plant, game.date.minute);
    render(
      <TileWorkspaceSurface
        title={fuel}
        focusKey="plant"
        onClose={jest.fn()}
        operatingFacility={{ facility: plant, minute: game.date.minute }}
      >
        Plant controls
      </TileWorkspaceSurface>,
    );

    const reading = formatWattsOfPeak(plant.currentW, rated);
    expect(reading).not.toBe(formatWattsOfPeak(plant.currentW, plant.peakW));
    expect(screen.getByRole("dialog", { name: fuel })).toHaveTextContent(
      `${reading} · ${formatSummaryPercent(plant.currentW / rated)}`,
    );
  },
);

it.each([
  [199.9e6, 200e6, "<100% of 200MW"],
  [194.852e6, 194.862e6, "194.852/194.862MW"],
] as const)(
  "shows generator utilization once when output %d needs a qualifier",
  (currentW, peakW, reading) => {
    const game = createGame({ scenarioId: 108, seed: 4242 });
    const plant = game.facilities.find((f) => f.fuel === "Natural Gas")!;
    Object.assign(plant, {
      currentW,
      peakW,
      minuteOperational: game.date.minute,
    });
    render(
      <TileWorkspaceSurface
        title="Gas"
        focusKey="plant"
        onClose={jest.fn()}
        operatingFacility={{ facility: plant, minute: game.date.minute }}
      >
        Plant controls
      </TileWorkspaceSurface>,
    );
    const panel = screen.getByRole("dialog", { name: "Gas" });
    expect(panel).toHaveTextContent(reading);
    expect(panel).not.toHaveTextContent(`${reading} · <100%`);
    expect(panel).not.toHaveTextContent(`${reading} · 100%`);
  },
);
