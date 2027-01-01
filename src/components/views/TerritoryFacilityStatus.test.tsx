import * as React from "react";
import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { getBuildFacilityQuote } from "../../data/Facilities";
import {
  regionalMapViews,
  regionalProjectSites,
} from "../../helpers/RegionalMap";
import { MINUTES_PER_MONTH } from "../../helpers/DateTime";
import type { FrontierTerritoryId } from "../../Types";
import gameReducer, { buildFacility } from "../../reducers/Game";
import uiReducer from "../../reducers/UI";
import { createGame } from "../../testing/Simulator";
import { GameType, isStorage, TerritoryTileId } from "../../Types";
import { GameToolMemoryContext } from "../base/GameToolMemory";
import TerritoryNetwork from "./TerritoryNetwork";

jest.mock(
  "../base/ManualLink",
  () => (props: { children?: React.ReactNode }) => <>{props.children}</>,
);

beforeEach(() => {
  jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1280);
  jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(900);
});
afterEach(() => jest.restoreAllMocks());

/** The company's plants where the regional board draws them. */
function placed(game: GameType) {
  return regionalMapViews(game).flatMap(({ tile, operatingFacility }) =>
    operatingFacility
      ? [
          {
            tileId: tile.id,
            facility: game.facilities.find(
              ({ id }) => id === operatingFacility.id,
            )!,
          },
        ]
      : [],
  );
}

function ready() {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const [{ facility, tileId }] = placed(game);
  facility.yearsToBuildLeft = 0;
  facility.currentW = 20e6;
  facility.paused = false;
  return { game, facility, tileId };
}

function decorativeChild(element: Element, selector: string) {
  // Decorative SVGs have no accessible role.
  // eslint-disable-next-line testing-library/no-node-access
  return element.querySelector(selector);
}

function show(
  game: GameType,
  tileId: TerritoryTileId,
  layers?: Record<string, unknown>,
) {
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
    middleware: (defaults) => defaults({ serializableCheck: false }),
  });
  const memory = new Map([
    ["network.tile", tileId],
    ...Object.entries(layers ?? {}),
  ]);
  const network = (updatedGame: GameType) => (
    <Provider store={store}>
      <GameToolMemoryContext.Provider value={memory}>
        <TerritoryNetwork
          game={updatedGame}
          facilityActions={{
            onSell: jest.fn(),
            onTogglePause: jest.fn(),
          }}
          onAcquire={jest.fn()}
        />
      </GameToolMemoryContext.Provider>
    </Provider>
  );
  const { rerender } = render(network(game));
  const target = screen
    .getAllByRole<HTMLButtonElement>("button")
    .find((button) => button.dataset.mapTarget === tileId)!;
  const map = screen.getByLabelText("Terrain and grid facilities");
  const badge = () => decorativeChild(map, `[data-status-tile="${tileId}"]`);
  return {
    target,
    badge,
    updateGame: (game: GameType) => rerender(network(game)),
  };
}

it("shows utilization for output within the aged wind rating", () => {
  const { game, facility, tileId } = ready();
  facility.currentW = 3e6;
  const { target } = show(game, tileId);
  fireEvent.click(target);
  const inspector = within(screen.getByRole("dialog"));
  expect(inspector.getByText("3/5.9MW · 51%")).toBeVisible();
});

it.each([
  [true, 0.25, "construction", "Under construction; operation paused"],
  [true, 0, "paused", "Operation paused"],
  [false, 0, "producing", "Generating"],
] as const)(
  "shares the %s paused / %i years status across map and inspector",
  (paused, years, kind, label) => {
    const { game, facility, tileId } = ready();
    facility.paused = paused;
    facility.yearsToBuild = 1;
    facility.yearsToBuildLeft = years;
    const { target, badge } = show(game, tileId, {
      "network.showStatusLayer": true,
    });
    expect(target).toHaveAccessibleDescription(expect.stringContaining(label));
    expect(target).not.toHaveAttribute("title");
    expect(badge()).toHaveAttribute("data-facility-status", kind);
    expect(badge()).toHaveAttribute("data-visibility-distance", "0");
    expect(
      decorativeChild(badge()!, ":scope > .facilityMapStatusArtwork"),
    ).toHaveAttribute("aria-hidden", "true");
    const arc = decorativeChild(badge()!, 'circle[pathLength="1"]');
    expect(arc?.getAttribute("stroke-dasharray")).toBe(
      years ? "0.75 1" : undefined,
    );
    expect(arc?.getAttribute("transform")).toBe(
      years ? "rotate(-90)" : undefined,
    );
    expect(target).toHaveAccessibleDescription(
      expect.stringContaining(
        years ? `${label} · 3 months left · 75% complete` : label,
      ),
    );
    fireEvent.click(target);
    const inspector = within(screen.getByRole("dialog"));
    expect(inspector.getByText(label, { exact: true })).toBeVisible();
    expect(
      inspector.queryByText(/^(Your utility|You)$/),
    ).not.toBeInTheDocument();
    expect(
      inspector.getByText(years ? "Expected online" : "20/5.9MW"),
    ).toBeVisible();
    expect(
      inspector.getByRole("button", {
        name: years
          ? /^Cancel construction of /
          : paused
            ? /^Resume /
            : /^Pause /,
      }),
    ).toBeVisible();
  },
);

it("groups both online dates and progress bars when the line finishes first", () => {
  const { game, facility, tileId } = ready();
  facility.yearsToBuild = 1;
  facility.yearsToBuildLeft = 0.25;
  game.regionalConnections = [
    {
      tileId: tileId as FrontierTerritoryId,
      minute: game.date.minute,
      price: 0,
      connectionDistance: 1,
      connectionMinute: game.date.minute + MINUTES_PER_MONTH,
    },
  ];
  const { target } = show(game, tileId);
  fireEvent.click(target);
  const summary = within(
    screen.getByRole("group", { name: "Under construction" }),
  );
  expect(summary.getByText("Facility online")).toBeVisible();
  expect(summary.getByText("Transmission online")).toBeVisible();
  expect(
    summary.getByRole("progressbar", { name: "Facility construction" }),
  ).toHaveAttribute("aria-valuenow", "75");
  expect(
    summary.getByRole("progressbar", { name: "Transmission construction" }),
  ).toHaveAttribute("aria-valuenow", "0");
});

it("keeps economics and sale in the secondary facility layer", () => {
  const { game, tileId } = ready();
  const { target } = show(game, tileId);
  fireEvent.click(target);
  const inspector = within(screen.getByRole("dialog"));
  expect(inspector.getByText("20/5.9MW")).toBeVisible();
  expect(
    inspector.queryByRole("region", { name: "Economics" }),
  ).not.toBeInTheDocument();
  expect(
    inspector.queryByRole("button", { name: /^Sell / }),
  ).not.toBeInTheDocument();
  fireEvent.click(inspector.getByRole("button", { name: "Details" }));
  expect(inspector.getByRole("region", { name: "Economics" })).toBeVisible();
  expect(inspector.getByRole("button", { name: /^Sell / })).toBeVisible();
});

function twoOperatingFacilities() {
  const { game } = ready();
  const [first, second] = placed(game);
  expect(first).toBeDefined();
  expect(second).toBeDefined();
  for (const { facility } of [first, second]) {
    facility.yearsToBuildLeft = 0;
    facility.currentW = 20e6;
    facility.paused = false;
  }
  return {
    game,
    first: { ...first.facility, tileId: first.tileId },
    second: { ...second.facility, tileId: second.tileId },
  };
}

it("opens the next facility with the details layer open once the player has opened it", () => {
  const { game, first, second } = twoOperatingFacilities();
  const { target } = show(game, first.tileId);
  fireEvent.click(target);
  const firstInspector = screen.getByRole("dialog", { name: first.name });
  fireEvent.click(
    within(firstInspector).getByRole("button", { name: "Details" }),
  );
  expect(
    within(firstInspector).getByRole("region", { name: "Economics" }),
  ).toBeVisible();

  const secondTarget = screen
    .getAllByRole<HTMLButtonElement>("button")
    .find((button) => button.dataset.mapTarget === second.tileId)!;
  fireEvent.click(secondTarget);
  const secondInspector = screen.getByRole("dialog", { name: second.name });
  expect(
    within(secondInspector).getByRole("region", { name: "Economics" }),
  ).toBeVisible();
  expect(
    within(secondInspector).getByRole("button", { name: "Details" }),
  ).toHaveAttribute("aria-expanded", "true");
});

it("opens the next facility with the details layer closed once the player has closed it", () => {
  const { game, first, second } = twoOperatingFacilities();
  const { target } = show(game, first.tileId);
  fireEvent.click(target);
  const firstInspector = screen.getByRole("dialog", { name: first.name });
  const details = within(firstInspector).getByRole("button", {
    name: "Details",
  });
  fireEvent.click(details);
  fireEvent.click(details);

  const secondTarget = screen
    .getAllByRole<HTMLButtonElement>("button")
    .find((button) => button.dataset.mapTarget === second.tileId)!;
  fireEvent.click(secondTarget);
  const secondInspector = screen.getByRole("dialog", { name: second.name });
  expect(
    within(secondInspector).queryByRole("region", { name: "Economics" }),
  ).not.toBeInTheDocument();
  expect(
    within(secondInspector).getByRole("button", { name: "Details" }),
  ).toHaveAttribute("aria-expanded", "false");
});

it("closes a cancellation review when the project finishes and restores inspector focus", () => {
  const { game, facility, tileId } = ready();
  facility.yearsToBuildLeft = 0.25;
  const { target, updateGame } = show(game, tileId);
  fireEvent.click(target);
  const inspector = screen.getByRole("dialog", { name: facility.name });
  fireEvent.click(
    within(inspector).getByRole("button", { name: /^Cancel construction of/ }),
  );
  expect(
    screen.getByRole("dialog", { name: /^Cancel construction of/ }),
  ).toBeVisible();

  updateGame({
    ...game,
    facilities: game.facilities.map((candidate) =>
      candidate.id === facility.id
        ? { ...candidate, yearsToBuildLeft: 0 }
        : candidate,
    ),
  });
  expect(
    screen.queryByRole("dialog", { name: /^(Cancel construction of|Sell)/ }),
  ).not.toBeInTheDocument();
  expect(
    within(inspector).getByRole("button", { name: "Details" }),
  ).toHaveFocus();
});

it("separates stored energy from charging power in the storage inspector", () => {
  const game = createGame({ scenarioId: 2 });
  const storage = game.facilities.find(isStorage)!;
  storage.currentWh = storage.peakWh / 2;
  storage.currentW = -10e6;
  const { tileId } = placed(game).find(
    ({ facility }) => facility.id === storage.id,
  )!;
  const { target } = show(game, tileId);
  fireEvent.click(target);

  const inspector = within(screen.getByRole("dialog", { name: storage.name }));
  expect(inspector.getByText("Charging", { exact: true })).toBeVisible();
  const energy = inspector.getByRole("meter", { name: "Stored energy" });
  expect(energy).toBeVisible();
  expect(energy).toHaveAttribute("aria-valuenow", "50");
  expect(energy).toHaveAttribute("aria-valuetext", "250/500MWh");
  expect(inspector.getByText("250/500MWh stored")).toBeVisible();
  expect(inspector.getByText(/^10\/.*MW$/)).toBeVisible();
  expect(
    inspector.getByRole("button", { name: `Pause ${storage.name}` }),
  ).toBeVisible();
});

it("shows a new construction ring alongside neighboring operating badges", () => {
  const { game } = ready();
  const [near, far] = placed(game);
  const neighbor = near.tileId;
  const distant = far.tileId;
  for (const { facility } of [near, far]) facility.currentW = 20e6;
  const solar = getBuildFacilityQuote(game, { name: "Solar", peakW: 6e6 })!;
  const site = regionalProjectSites(regionalMapViews(game), solar)[0].id;
  const building = gameReducer(
    game,
    buildFacility({ facility: solar, financed: false, tileId: site }),
  );
  const { badge } = show(building, site, { "network.showStatusLayer": true });
  expect(badge()).toHaveAttribute("data-facility-status", "construction");
  expect(decorativeChild(badge()!, 'circle[pathLength="1"]')).toHaveAttribute(
    "stroke-dasharray",
    "0 1",
  );
  const map = screen.getByLabelText("Terrain and grid facilities");
  expect(
    decorativeChild(map, `[data-status-tile="${neighbor}"]`),
  ).toHaveAttribute("data-facility-status", "producing");
  expect(
    decorativeChild(map, `[data-status-tile="${distant}"]`),
  ).toHaveAttribute("data-facility-status", "producing");
  const target = screen
    .getAllByRole<HTMLButtonElement>("button")
    .find((button) => button.dataset.mapTarget === neighbor)!;
  expect(target).toHaveAccessibleDescription(
    expect.stringContaining("Generating"),
  );
});

it("reports staged retrofit output rather than an outage in the inspector", () => {
  const { game, facility, tileId } = ready();
  if (isStorage(facility)) throw new Error("Expected a starting generator");
  facility.upgradeInProgress = {
    upgrade: "coldWeatherPackage",
    cost: 1e6,
    startsMinute: game.date.minute - 100,
    completesMinute: game.date.minute + 100,
  };
  const { target, badge } = show(game, tileId, {
    "network.showStatusLayer": true,
  });
  expect(badge()).toHaveAttribute("data-facility-status", "producing");
  expect(
    decorativeChild(badge()!, ".facilityMapUpgradeProgressFill"),
  ).toHaveAttribute("width", "46");
  expect(target).toHaveAccessibleDescription(
    expect.stringContaining("50% complete"),
  );
  expect(target).toHaveAccessibleDescription(
    expect.stringContaining("Generating; retrofit in progress"),
  );
  fireEvent.click(target);
  const inspector = within(screen.getByRole("dialog"));
  expect(inspector.getByText("Generating; retrofit in progress")).toBeVisible();
  expect(
    inspector.getByRole("progressbar", { name: "Retrofit progress" }),
  ).toHaveAttribute("aria-valuenow", "50");
  expect(inspector.getByText("20/5.9MW")).toBeVisible();
});

it("shows added-capacity progress in the tile inspector while the plant runs", () => {
  const { game, facility, tileId } = ready();
  facility.expansionInProgress = {
    projectSequence: 1,
    landCost: 0,
    targetSize: facility.peakW + 1e6,
    targetPeakW: facility.peakW + 1e6,
    cost: 1e6,
    annualOperatingCostDelta: 0,
    costPerStartDelta: 0,
    startsMinute: game.date.minute,
    yearsToBuild: 1,
    yearsToBuildLeft: 0.75,
    quoteKey: "capacity-upgrade",
  };
  const { target, badge, updateGame } = show(game, tileId, {
    "network.showStatusLayer": true,
  });
  expect(badge()).toHaveAttribute("data-facility-status", "producing");
  expect(target).toHaveAccessibleDescription(
    expect.stringContaining("25% complete"),
  );
  fireEvent.click(target);
  const inspector = within(screen.getByRole("dialog"));
  expect(
    inspector.getByText("Generating; capacity upgrade in progress"),
  ).toBeVisible();
  expect(
    inspector.getByRole("progressbar", { name: "Capacity upgrade progress" }),
  ).toHaveAttribute("aria-valuenow", "25");
  updateGame({
    ...game,
    facilities: game.facilities.map((plant) =>
      plant.id === facility.id
        ? { ...plant, expansionInProgress: undefined }
        : plant,
    ),
  });
  expect(inspector.queryByRole("progressbar")).toBeNull();
});

it("shows the foreign facility without an unavailable status", () => {
  const { game } = ready();
  const view = regionalMapViews(game).find(
    ({ owned, facility }) => !owned && facility,
  )!;
  const { target, badge } = show(game, view.tile.id);
  expect(target).toHaveAccessibleDescription(
    expect.stringContaining(view.facility!.name),
  );
  expect(target).not.toHaveAccessibleDescription(
    /Operating status unavailable/,
  );
  expect(badge()).toBeNull();
  fireEvent.click(target);
  const inspector = within(
    screen.getByRole("dialog", { name: view.facility!.name }),
  );
  expect(
    inspector.getByRole("heading", { name: view.facility!.name }),
  ).toBeVisible();
  expect(inspector.getByText(view.ownerName)).toBeVisible();
  expect(inspector.getByText("Capacity")).toBeVisible();
  expect(
    inspector.queryByRole("button", { name: /^(Pause|Resume) / }),
  ).not.toBeInTheDocument();
  expect(
    inspector.queryByText("Operating status unavailable"),
  ).not.toBeInTheDocument();
});

it("toggles map names and the construction badge independently", () => {
  const { game, facility, tileId } = ready();
  facility.expansionInProgress = {
    projectSequence: 1,
    landCost: 0,
    targetSize: facility.peakW + 1e6,
    targetPeakW: facility.peakW + 1e6,
    cost: 1e6,
    annualOperatingCostDelta: 0,
    costPerStartDelta: 0,
    startsMinute: 0,
    yearsToBuild: 1,
    yearsToBuildLeft: 1,
    quoteKey: "status-only-fixture",
  };
  const { badge } = show(game, tileId);
  // Burlington is the company's own city, always drawn at the board's centre.
  const cityName = "Inspect Burlington on map";
  const city = screen.getByRole("button", { name: cityName });
  // The status layer starts off; names start on.
  expect(badge()).toBeNull();
  expect(within(city).getByText("Burlington")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Map layers" }));
  const toggle = screen.getByRole("checkbox", { name: "Facility status" });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(badge()).toHaveAttribute("data-facility-status", "producing");
  expect(
    decorativeChild(badge()!, ".facilityMapUpgradeProgressFill"),
  ).toBeInTheDocument();
  expect(within(city).getByText("Burlington")).toBeVisible();
  const names = screen.getByRole("checkbox", { name: "Names" });
  fireEvent.click(names);
  expect(within(city).queryByText("Burlington")).not.toBeInTheDocument();
  expect(city).toHaveAccessibleName(cityName);
  expect(badge()).toHaveAttribute("data-facility-status", "producing");
  expect(
    decorativeChild(badge()!, ".facilityMapUpgradeProgressFill"),
  ).toBeInTheDocument();
  fireEvent.click(toggle);
  expect(badge()).toBeNull();
  expect(within(city).queryByText("Burlington")).not.toBeInTheDocument();
  expect(city).toHaveAccessibleName(cityName);
  fireEvent.click(names);
  expect(within(city).getByText("Burlington")).toBeVisible();
  expect(city).toHaveAccessibleName(cityName);
  expect(badge()).toBeNull();
});
