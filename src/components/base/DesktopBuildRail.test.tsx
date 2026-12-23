import BuildGenerators from "../views/BuildGenerators";
import BuildStorage from "../views/BuildStorage";
import * as React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DesktopBuildRail from "./DesktopBuildRail";
import { buildPreviewDescriptions } from "./BuildPreviewDescriptions";
import { GameToolMemoryContext } from "./GameToolMemory";
import { createGame } from "../../testing/Simulator";
import { getSimLocation, loadSimData } from "../../testing/SimData";
import { REGIONAL_MULTIPLAYER_VERSION } from "../../data/MultiplayerRegions";
import { currentTick } from "../../helpers/GameSelectors";
import { isCityTerrain } from "../../helpers/CityTerrain";
import { isStorage, type GameType, type TerritoryTileId } from "../../Types";
import { getHydroAvailability } from "../../data/HydroSites";
import {
  regionalMapViews,
  regionalOffMapHydroSites,
  regionalProjectSites,
} from "../../helpers/RegionalMap";
import { LEGACY_CAMPAIGN_ID } from "../../data/LegacyCampaign";
import { LEGACY_HYDRO_SITES } from "../../data/LegacyEra";
import {
  TUTORIAL_SOLAR,
  type TutorialBuildGuide,
} from "../../data/TutorialMap";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";
import {
  projectCatalogue,
  projectReview,
  projectSiteQuote,
  selectProject,
  type ProjectSelection,
} from "../../helpers/ProjectBuild";
import { formatPurchasePrice } from "../../helpers/Format";
import { wToSliderTick } from "../../helpers/BuildSizing";
import { tileFitsFacility } from "../../helpers/TerritoryTiles";
import { COOP_TEST_SPEC, coopSeats } from "../../testing/MultiplayerFixtures";
import { applyCommand, createWorld, roomView } from "../../multiplayer/World";
import { facilityConstructionReview } from "../../helpers/FacilityConstructionReview";
import * as ConnectionRoutes from "../../helpers/ConnectionRoutes";

import {
  createMultiplayerTerritory,
  multiplayerClaimQuote,
  multiplayerClaimQuotes,
  multiplayerClaimRoutes,
  multiplayerOwnedTileIds,
  multiplayerTerritoryTile,
} from "../../helpers/MultiplayerTerritory";

jest.mock("./BuildForecast", () => ({ useBuildForecast: () => undefined }));
jest.mock(
  "./ManualLink",
  () => (props: { children?: React.ReactNode; label: string }) => (
    <button type="button" aria-label={`What is ${props.label}?`}>
      {props.children}
    </button>
  ),
);

afterEach(() => {
  delete document.documentElement.dataset.keyboardNavigation;
});

function show(
  siteId?: TerritoryTileId,
  prepare?: (game: GameType) => void,
  project?: ProjectSelection,
  scenarioId = 116,
) {
  const game = createGame({ scenarioId, seed: 188 });
  if (scenarioId === 116) {
    game.startingYear = 2025;
    game.date.year = 2025;
  }
  currentTick(game)!.cash = 1e12;
  prepare?.(game);
  const memory = new Map<string, unknown>();
  const onProject = jest.fn();
  const onHydroSize = jest.fn();
  const onGeneratorPowerCommit = jest.fn();
  const onStorageEnergyCommit = jest.fn();
  const content = (
    busy = false,
    focusRequest = 0,
    buildGuide?: TutorialBuildGuide,
    inspectedSiteId = siteId,
  ) => (
    <GameToolMemoryContext.Provider value={memory}>
      <DesktopBuildRail
        game={game}
        project={project}
        onHydroSize={onHydroSize}
        siteId={inspectedSiteId}
        busy={busy}
        buildGuide={buildGuide}
        focusRequest={focusRequest}
        onGeneratorPowerCommit={onGeneratorPowerCommit}
        onStorageEnergyCommit={onStorageEnergyCommit}
        onProject={onProject}
      />
    </GameToolMemoryContext.Provider>
  );
  const utils = render(content());
  return {
    game,
    memory,
    onHydroSize,
    onProject,
    onGeneratorPowerCommit,
    onStorageEnergyCommit,
    ...utils,
    update: (
      busy = false,
      focusRequest = 0,
      buildGuide?: TutorialBuildGuide,
      inspectedSiteId = siteId,
    ) =>
      utils.rerender(content(busy, focusRequest, buildGuide, inspectedSiteId)),
  };
}
const wind = () =>
  screen.getByRole("button", { name: "Choose sites for Wind" });

it("keeps rail summaries within 10% across all locations and eras", () => {
  const lengths = Object.values(buildPreviewDescriptions).map(
    (text) => text.length,
  );
  expect(Math.max(...lengths)).toBeLessThanOrEqual(Math.min(...lengths) * 1.1);
});

it.each([3, 4])(
  "doesn't promise a quick start for legacy Oil in generation %i",
  (generation) => {
    show(undefined, undefined, undefined, LEGACY_CAMPAIGN_ID + generation);
    fireEvent.mouseEnter(
      screen.getByRole("button", { name: "Choose sites for Oil" }),
    );
    const preview = within(screen.getByLabelText("Oil technology preview"));
    expect(preview.queryByText(/starts quickly/i)).not.toBeInTheDocument();
    fireEvent.click(preview.getByRole("button", { name: "Advanced" }));
    expect(preview.getByText("240 min")).toBeVisible();
  },
);

it("shows the full storage description only in Advanced", () => {
  const { game } = show();
  const battery = projectCatalogue(game, 1e8, true).find(
    ({ name }) => name === "Battery",
  )!;
  fireEvent.mouseEnter(
    screen.getByRole("button", { name: "Choose sites for Battery" }),
  );
  const preview = within(screen.getByLabelText("Battery technology preview"));
  expect(preview.queryByText(battery.description)).not.toBeInTheDocument();
  fireEvent.click(preview.getByRole("button", { name: "Advanced" }));
  expect(preview.getByText(battery.description)).toBeVisible();
});

it("can plan Hydro from the rail when all available dams are off the map", () => {
  const { game, onProject } = show(undefined, undefined, undefined, 100);
  const project = { name: "Hydro", fuel: "Hydro" as const, peakW: 20e6 };
  expect(regionalProjectSites(regionalMapViews(game), project)).toHaveLength(0);
  expect(regionalOffMapHydroSites(game)).toContainEqual(
    expect.objectContaining({ id: "union-valley-us", maxPeakW: 40e6 }),
  );
  const choose = screen.getByRole("button", { name: "Choose sites for Hydro" });
  expect(choose).toBeEnabled();
  fireEvent.click(choose);
  expect(onProject).toHaveBeenCalledWith(expect.objectContaining(project));
});

it("keeps every current catalogue technology discoverable with its canonical icon", () => {
  const { game } = show();
  const rail = screen.getByRole("complementary", { name: "Build facilities" });
  const expected = [
    ...projectCatalogue(game, 2e6, false),
    ...projectCatalogue(game, 1e8, true),
  ];
  for (const option of expected.filter(
    ({ name }) => name !== "Offshore Wind",
  )) {
    const button = within(rail).getByRole("button", {
      name: `Choose sites for ${option.name}`,
    });
    expect(within(button).getByRole("presentation")).toHaveAttribute(
      "src",
      `/images/${option.name.toLowerCase()}.svg`,
    );
  }
  expect(
    screen.queryByLabelText(/technology preview$/),
  ).not.toBeInTheDocument();
});

it("quotes generation and a loss when the current rate covers none of the cost", () => {
  show(undefined, (game) => {
    game.dollarsPerkWh = 0;
  });
  fireEvent.mouseEnter(
    screen.getByRole("button", { name: "Choose sites for Natural Gas Peaker" }),
  );
  const preview = within(
    screen.getByRole("region", {
      name: "Natural Gas Peaker technology preview",
    }),
  );
  const profit = preview.getByRole("row", { name: /^Lifetime profit/ });
  expect(profit).toHaveTextContent(/-\$[\d.]+[KMB]/i);
  // Cheapest option at a zero rate is the smallest loss, so it is the best available.
  expect(within(profit).getByText("Best")).toHaveAttribute("data-tone", "best");
  expect(preview.queryByText("Lifetime output")).not.toBeInTheDocument();
  fireEvent.click(preview.getByRole("button", { name: "Advanced" }));
  expect(
    preview.getByRole("row", { name: /^Lifetime output/ }),
  ).toHaveTextContent(/\d[\d.]*[GMT]Wh/);

  fireEvent.mouseEnter(
    screen.getByRole("button", { name: "Choose sites for Nuclear" }),
  );
  const nuclear = within(
    screen.getByRole("region", { name: "Nuclear technology preview" }),
  );
  const nuclearProfit = nuclear.getByRole("row", { name: /^Lifetime profit/ });
  expect(within(nuclearProfit).getByText("Worst")).toHaveAttribute(
    "data-tone",
    "worst",
  );
});

it("offers the steam plant beside the peaker in the historical left bar", () => {
  const { onProject } = show(undefined, (game) => {
    game.startingYear = 1980;
    game.date.year = 1980;
  });
  const rail = screen.getByRole("complementary", { name: "Build facilities" });
  const names = within(rail)
    .getAllByRole("button", { name: /^Choose sites for / })
    .map((button) => button.getAttribute("aria-label"));
  const steamName = "Choose sites for Natural Gas Steam";
  expect(names.indexOf(steamName)).toBe(
    names.indexOf("Choose sites for Natural Gas Peaker") + 1,
  );
  const steam = within(rail).getByRole("button", { name: steamName });
  expect(within(steam).getByRole("presentation")).toHaveAttribute(
    "src",
    "/images/natural gas steam.svg",
  );
  fireEvent.focus(steam);
  fireEvent.click(
    within(
      screen.getByLabelText("Natural Gas Steam technology preview"),
    ).getByRole("button", { name: "Advanced" }),
  );
  expect(
    within(
      screen.getByLabelText("Natural Gas Steam technology preview"),
    ).getByText("240 min"),
  ).toBeVisible();
  fireEvent.click(steam);
  expect(onProject).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Natural Gas Steam", gasCycle: "steam" }),
  );
});

it("keeps a fixed icon order and fades technologies the company cannot afford", () => {
  const { game, update, onProject } = show(undefined, (game) => {
    currentTick(game)!.cash = 0;
  });
  const generators = screen.getByRole("region", {
    name: "Generator technologies",
  });
  const buttons = within(generators).getAllByRole("button", {
    name: /^Choose sites for /,
  });
  expect(
    buttons.map((button) =>
      button.getAttribute("aria-label")?.replace("Choose sites for ", ""),
    ),
  ).toEqual([
    "Solar",
    "Wind",
    "Hydro",
    "Geothermal",
    "Natural Gas Peaker",
    "Natural Gas CC",
    "Oil",
    "Biomass",
    "Coal",
    "Nuclear",
  ]);
  for (const button of buttons) {
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveTextContent(/^$/);
  }
  fireEvent.focus(wind());
  const preview = screen.getByLabelText("Wind technology preview");
  expect(preview).toBeVisible();
  expect(
    within(preview).queryByText(/Compared with typical/),
  ).not.toBeInTheDocument();
  fireEvent.click(wind());
  expect(onProject).not.toHaveBeenCalled();
  currentTick(game)!.cash = 1e9;
  update();
  expect(wind()).toHaveAttribute("aria-disabled", "false");
});

it("offers a financed project as soon as starting-grid cash pricing ends", () => {
  const { game, update, onProject } = show(undefined, (game) => {
    game.multiplayer = { seat: "host", buildingStartingGrid: true };
    const solar = projectCatalogue(game, 20e6, false).find(
      ({ name }) => name === "Solar",
    )!;
    currentTick(game)!.cash = solar.buildCost / 2;
  });
  const solar = screen.getByRole("button", { name: "Choose sites for Solar" });
  expect(solar).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(solar);
  expect(onProject).not.toHaveBeenCalled();

  delete game.multiplayer!.buildingStartingGrid;
  update();

  expect(solar).toHaveAttribute("aria-disabled", "false");
  fireEvent.click(solar);
  expect(onProject).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Solar" }),
  );
});

function prepareTerritorialGame(game: GameType, buildingStartingGrid?: true) {
  game.facilities = [];
  game.multiplayer = { seat: "host", buildingStartingGrid };
  Object.assign(game, createMultiplayerTerritory(game, 0, 2, 2));
  return game.multiplayer.territorial!;
}

it("routes the co-op board a few times per render, not once per priced site", () => {
  const routing = jest.spyOn(ConnectionRoutes, "connectionRoutes");
  show(undefined, (game) => {
    prepareTerritorialGame(game);
  });
  expect(routing.mock.calls.length).toBeLessThan(10);
  routing.mockRestore();
});

it("enables offshore wind at the cheapest legal setup price after each claim expands the coast", () => {
  loadSimData("SF");
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      territorialVersion: 3,
      buildStartingGrid: true,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        seed: 1,
        startingYear: 2020,
        cash: 2376e6,
      },
    },
    coopSeats(2),
    "board",
    "epoch",
  );
  const action = (seat: string, name: string, payload: unknown) => {
    expect(
      applyCommand(world, seat, {
        matchId: world.matchId,
        epoch: world.epoch,
        sequence: (world.sequences[seat] ?? 0) + 1,
        command: { kind: "action", name, payload },
      }),
    ).toBeUndefined();
  };
  const claim = (seat: string, coords: string) =>
    action(
      seat,
      "acquireTile",
      multiplayerClaimQuote(roomView(world, seat).game!, `frontier:${coords}`),
    );
  // Occupy the near-shore plots on both grids, leaving sites on the expanding edge.
  claim("0", "-7:4");
  const initial = roomView(world, "0").game!;
  const project = {
    name: "Offshore Wind",
    fuel: "Offshore Wind",
    peakW: 1e9,
    resilience: {},
  } as const;
  const tileId = "frontier:-2:-1";
  const facility = projectSiteQuote(
    initial,
    { ...project, peakW: 5e6 },
    tileId,
  ).facility!;
  action("0", "buildFacility", {
    facility,
    tileId,
    financed: false,
    reviewKey: facilityConstructionReview(initial, facility, false, tileId).key,
  });
  for (const coords of [
    "-1:-1",
    "-2:-2",
    "1:-3",
    "-2:1",
    "-3:-2",
    "-3:3",
    "-3:4",
    "-4:-3",
    "-3:5",
    "-4:6",
  ])
    claim("1", coords);

  const game = roomView(world, "0").game!;
  const routes = multiplayerClaimRoutes(game);
  const sites = [
    ...multiplayerOwnedTileIds(game),
    ...multiplayerClaimQuotes(game).map(({ tileId }) => tileId),
  ];
  const minimum = Math.min(
    ...sites.flatMap((id) => {
      if (multiplayerTerritoryTile(game, id)?.terrain !== "ocean") return [];
      const quote = projectSiteQuote(game, project, id, routes.get(id));
      return quote.facility ? [projectReview(game, quote, false).required] : [];
    }),
  );
  const tick = currentTick(game)!;
  expect(tick.cash).toBeGreaterThan(minimum);
  const memory = new Map([
    ["project.generators.size", wToSliderTick(project.peakW)],
  ]);
  const onProject = jest.fn();
  const rail = () => (
    <GameToolMemoryContext.Provider value={memory}>
      <DesktopBuildRail
        game={game}
        busy={false}
        focusRequest={0}
        onProject={onProject}
      />
    </GameToolMemoryContext.Provider>
  );
  const { rerender } = render(rail());
  const button = screen.getByRole("button", {
    name: "Choose sites for Offshore Wind",
  });
  expect(button).toHaveAttribute("aria-disabled", "false");
  fireEvent.click(button);
  expect(onProject).toHaveBeenCalledWith(
    expect.objectContaining({ name: project.name, peakW: project.peakW }),
  );
  tick.cash = minimum - 1;
  rerender(rail());
  expect(button).toHaveAttribute("aria-disabled", "true");
  tick.cash = minimum;
  rerender(rail());
  expect(button).toHaveAttribute("aria-disabled", "false");
});

it("opens a territorial project when an owned site is cheaper than the preferred claim", () => {
  const project = { name: "Wind", fuel: "Wind", peakW: 20e6 } as const;
  let adjacentSiteId: TerritoryTileId;
  let ownedDue: number;
  const { game, onProject, update } = show(undefined, (game) => {
    const locations = [getSimLocation("Austin")!, getSimLocation("Houston")!];
    game.location = locations[1];
    loadSimData(game.location);
    game.facilities = [];
    game.multiplayer = { seat: "host" };
    Object.assign(
      game,
      createMultiplayerTerritory(game, 1, 2, REGIONAL_MULTIPLAYER_VERSION, {
        locations,
        plots: [[], []],
        backupW: [0, 0],
      }),
    );
    const territory = game.multiplayer!.territorial!;
    const citySiteIds = territory.startingTileIds.filter((id) => {
      const tile = multiplayerTerritoryTile(game, id);
      return tile && isCityTerrain(tile) && tileFitsFacility(tile, project);
    });
    const citySite = citySiteIds.find((id) => {
      territory.startingTileIds = [territory.homeTileId, id];
      const plains = multiplayerClaimQuotes(game).find(({ tileId }) => {
        const tile = multiplayerTerritoryTile(game, tileId);
        return tile?.terrain === "plains" && tileFitsFacility(tile, project);
      });
      if (!plains) return false;
      adjacentSiteId = plains.tileId;
      return true;
    });
    if (!citySite)
      throw new Error("No buildable city and adjacent plains pair");
    const claims = multiplayerClaimQuotes(game);
    game.multiplayer!.tileOwners = Object.fromEntries(
      claims
        .filter(({ tileId }) => tileId !== adjacentSiteId)
        .map(({ tileId }) => [tileId, { seat: "peer", name: "Peer" }]),
    );
    const owned = projectSiteQuote(game, project, citySite);
    const adjacent = projectSiteQuote(game, project, adjacentSiteId);
    if (!owned.facility || !adjacent.facility)
      throw new Error("Both test sites must have legal project quotes");
    expect(owned.connectionCost).toBe(0);
    expect(adjacent.connectionCost).toBeGreaterThan(0);
    ownedDue = projectReview(game, owned, true).required;
    const adjacentDue = projectReview(game, adjacent, true).required;
    expect(adjacentDue).toBeGreaterThan(ownedDue);
    currentTick(game)!.cash = (ownedDue + adjacentDue) / 2;
  });

  update(false, 0, undefined, adjacentSiteId!);
  expect(wind()).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(wind());
  expect(onProject).not.toHaveBeenCalled();

  update();
  expect(wind()).toHaveAttribute("aria-disabled", "false");
  fireEvent.click(wind());
  expect(onProject).toHaveBeenCalledWith(expect.objectContaining(project));

  currentTick(game)!.cash = ownedDue! - 1;
  update();
  expect(wind()).toHaveAttribute("aria-disabled", "true");
});

it("opens a territorial project without requiring cash for default winterization", () => {
  let siteId: TerritoryTileId;
  const { game, onProject, update } = show(undefined, (game) => {
    prepareTerritorialGame(game, true);
    const gas = projectCatalogue(game, 20e6, false).find(
      ({ name }) => name === "Natural Gas Peaker",
    )!;
    const project = selectProject(gas);
    if (isStorage(project)) throw new Error("Expected a gas generator");
    const site = multiplayerClaimQuotes(game).find(({ tileId }) =>
      Boolean(projectSiteQuote(game, project, tileId).facility),
    );
    if (!site) throw new Error("No adjacent gas site in the test board");
    siteId = site.tileId;
    const standard = projectSiteQuote(
      game,
      { ...project, resilience: {} },
      siteId,
    );
    const winterized = projectSiteQuote(game, project, siteId);
    if (!standard.facility || !winterized.facility)
      throw new Error("Both test selections must have legal project quotes");
    expect(winterized.facility.resilience?.coldWeatherPackage).toBe(true);
    expect(winterized.connectionCost).toBeGreaterThan(0);
    const standardDue = projectReview(game, standard, false).required;
    const winterizedDue = projectReview(game, winterized, false).required;
    expect(winterizedDue).toBeGreaterThan(standardDue);
    currentTick(game)!.cash = standardDue - 1;
  });
  const gas = screen.getByRole("button", {
    name: "Choose sites for Natural Gas Peaker",
  });
  update(false, 0, undefined, siteId!);
  expect(gas).toHaveAttribute("aria-disabled", "true");
  fireEvent.focus(gas);
  const preview = screen.getByLabelText(
    "Natural Gas Peaker technology preview",
  );
  expect(preview).toHaveTextContent("Not enough cash.");

  currentTick(game)!.cash += 1;
  update(false, 0, undefined, siteId!);
  expect(gas).toHaveAttribute("aria-disabled", "false");
  expect(preview).toBeVisible();
  expect(preview).not.toHaveTextContent(/Not enough cash\.|Need .* cash/);
  fireEvent.click(gas);
  expect(onProject).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Natural Gas Peaker",
      resilience: expect.objectContaining({ coldWeatherPackage: true }),
    }),
  );
  const review = projectSiteQuote(game, onProject.mock.calls[0][0], siteId!);
  if (!review.facility) throw new Error(review.reason);
  expect(projectReview(game, review, false).remaining).toBeLessThan(0);
});

it("identifies an oversized technology and enables it after lowering its size in Generators", () => {
  const { onProject } = show();
  const power = screen.getByRole("button", { name: /^Generators:/ });
  fireEvent.click(power);
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  fireEvent.change(slider, { target: { value: slider.getAttribute("max") } });
  fireEvent.keyDown(slider, { key: "Escape" });
  expect(wind()).toHaveAttribute("aria-disabled", "true");
  fireEvent.focus(wind());
  expect(screen.getByLabelText("Wind technology preview")).toHaveTextContent(
    "Choose a smaller size in Generators.",
  );
  fireEvent.click(wind());
  expect(onProject).not.toHaveBeenCalled();

  fireEvent.click(power);
  fireEvent.change(screen.getByRole("slider", { name: "Generator capacity" }), {
    target: { value: "10" },
  });
  fireEvent.click(wind());
  expect(wind()).toHaveAttribute("aria-disabled", "false");
  expect(onProject).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Wind", peakW: 20e6 }),
  );
});

it("commits storage Energy when the left-bar slider is released", () => {
  const { onStorageEnergyCommit } = show();
  fireEvent.click(screen.getByRole("button", { name: /^Storage:/ }));
  const slider = screen.getByRole("slider", { name: "Storage capacity" });
  fireEvent.change(slider, { target: { value: String(wToSliderTick(200e6)) } });
  fireEvent.pointerUp(slider);
  expect(onStorageEnergyCommit).toHaveBeenCalledWith(200e6);
});

it("commits wheeled storage after choosing a connected site", () => {
  jest.useFakeTimers();
  try {
    const { game, update, onStorageEnergyCommit } = show();
    const battery = projectCatalogue(game, 200e6, true).find(
      ({ name }) => name === "Battery",
    )!;
    const [site] = regionalProjectSites(regionalMapViews(game), battery);
    const storage = screen.getByRole("button", { name: /^Storage:/ });
    fireEvent.wheel(storage, { deltaY: -100 });
    expect(storage).toHaveAccessibleName("Storage: 200MWh");
    expect(onStorageEnergyCommit).not.toHaveBeenCalled();
    update(false, 0, undefined, site.id);
    expect(storage).toHaveAccessibleName("Storage: 200MWh");
    act(() => jest.runOnlyPendingTimers());
    expect(onStorageEnergyCommit.mock.calls).toEqual([[200e6]]);
  } finally {
    jest.useRealTimers();
  }
});

it.each(["Generators", "Wind"])(
  "commits the final generator Power after wheeling over %s",
  (target) => {
    jest.useFakeTimers();
    try {
      const { onGeneratorPowerCommit } = show();
      const power = screen.getByRole("button", { name: /^Generators:/ });
      fireEvent.click(power);
      fireEvent.change(
        screen.getByRole("slider", { name: "Generator capacity" }),
        {
          target: { value: String(wToSliderTick(60e6)) },
        },
      );

      const wheel = (deltaY: number) =>
        fireEvent.wheel(target === "Generators" ? power : wind(), {
          deltaY,
          shiftKey: target === "Wind",
        });
      wheel(-100);
      expect(power).toHaveAccessibleName("Generators: 70MW");
      expect(onGeneratorPowerCommit).not.toHaveBeenCalled();
      wheel(-100);
      expect(power).toHaveAccessibleName("Generators: 80MW");
      act(() => jest.runOnlyPendingTimers());
      expect(onGeneratorPowerCommit.mock.calls).toEqual([[80e6]]);

      wheel(100);
      expect(power).toHaveAccessibleName("Generators: 70MW");
      act(() => jest.runOnlyPendingTimers());
      expect(onGeneratorPowerCommit.mock.calls).toEqual([[80e6], [70e6]]);
    } finally {
      jest.useRealTimers();
    }
  },
);

it.each([
  ["Wind", /^Generators:/, "Generators: 20MW", "Generators: 30MW", /^Storage:/],
  [
    "Battery",
    /^Storage:/,
    "Storage: 100MWh",
    "Storage: 200MWh",
    /^Generators:/,
  ],
] as const)(
  "sizes the category on Shift-scroll over %s while keeping its preview open",
  (name, label, initial, increased, otherLabel) => {
    const { onProject } = show();
    const size = screen.getByRole("button", { name: label });
    const otherSize = screen.getByRole("button", { name: otherLabel });
    const otherInitial = otherSize.textContent;
    const button = screen.getByRole("button", {
      name: `Choose sites for ${name}`,
    });
    const icon = within(button).getByRole("presentation");

    expect(fireEvent.wheel(icon, { deltaY: -100 })).toBe(true);
    expect(size).toHaveAccessibleName(initial);
    fireEvent.mouseEnter(button);
    expect(fireEvent.wheel(icon, { deltaY: -100, shiftKey: true })).toBe(false);
    expect(size).toHaveAccessibleName(increased);
    expect(screen.getByLabelText(`${name} technology preview`)).toBeVisible();
    expect(otherSize).toHaveTextContent(otherInitial!);
    expect(
      fireEvent.wheel(icon, { deltaY: -100, shiftKey: true, ctrlKey: true }),
    ).toBe(true);
    expect(size).toHaveAccessibleName(increased);
    expect(fireEvent.wheel(icon, { deltaY: 100, shiftKey: true })).toBe(false);
    expect(size).toHaveAccessibleName(initial);
    expect(onProject).not.toHaveBeenCalled();
  },
);

it("routes Shift-scroll over Solar to shared generator size while a dam is open", () => {
  jest.useFakeTimers();
  try {
    const { onGeneratorPowerCommit, onHydroSize, onProject } = show(
      undefined,
      undefined,
      { name: "Hydro", fuel: "Hydro", peakW: 20e6 },
    );
    const solar = screen.getByRole("button", {
      name: "Choose sites for Solar",
    });
    fireEvent.mouseEnter(solar);
    fireEvent.wheel(within(solar).getByRole("presentation"), {
      deltaY: -100,
      shiftKey: true,
    });
    act(() => jest.runOnlyPendingTimers());

    expect(onGeneratorPowerCommit.mock.calls).toEqual([[30e6]]);
    expect(onHydroSize).not.toHaveBeenCalled();
    fireEvent.click(solar);
    expect(onProject).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Solar", peakW: 30e6 }),
    );

    const hydro = screen.getByRole("button", {
      name: "Choose sites for Hydro",
    });
    fireEvent.mouseEnter(hydro);
    fireEvent.wheel(within(hydro).getByRole("presentation"), {
      deltaY: 100,
      shiftKey: true,
    });
    act(() => jest.runOnlyPendingTimers());
    expect(onHydroSize.mock.calls).toEqual([
      [{ name: "Hydro", fuel: "Hydro", peakW: 10e6 }],
    ]);
    expect(onGeneratorPowerCommit.mock.calls).toEqual([[30e6]]);
  } finally {
    jest.useRealTimers();
  }
});

it("keeps the Shift-scroll Hydro size through a pointer click", () => {
  const { onProject, memory } = show(undefined, undefined, undefined, 103);
  fireEvent.click(screen.getByRole("button", { name: /Generators:/ }));
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  fireEvent.change(slider, { target: { value: String(wToSliderTick(20e6)) } });
  fireEvent.keyDown(slider, { key: "Escape" });
  const shared = memory.get("project.generators.size");
  const hydro = screen.getByRole("button", { name: "Choose sites for Hydro" });
  fireEvent.mouseEnter(hydro);
  fireEvent.wheel(hydro, { deltaY: -100, shiftKey: true });
  fireEvent.pointerDown(hydro, { button: 0 });
  fireEvent.focus(hydro);
  fireEvent.pointerUp(hydro, { button: 0 });
  fireEvent.click(hydro);
  expect(onProject).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Hydro", peakW: 30e6 }),
  );
  expect(memory.get("project.generators.size")).toBe(shared);
});

function showFirstFalls() {
  const firstFalls = LEGACY_HYDRO_SITES[0];
  const result = show(
    undefined,
    (game) => {
      game.date.year = firstFalls.availableFromYear;
    },
    { name: "Hydro", fuel: "Hydro", peakW: firstFalls.maxPeakW },
    LEGACY_CAMPAIGN_ID,
  );
  return {
    ...result,
    trigger: screen.getByRole("button", { name: /^Generators:/ }),
  };
}

it("shows First Falls' exact 750kW Hydro capacity in the sizing trigger", () => {
  const { trigger } = showFirstFalls();
  expect(trigger).toHaveTextContent("750kW");
  expect(trigger).toHaveAccessibleName("Generators: 750kW");
});

it("announces First Falls' exact 750kW Hydro capacity on the sizing slider", () => {
  fireEvent.click(showFirstFalls().trigger);
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  expect(slider).toHaveAttribute("aria-valuetext", "750kW");
  expect(slider).toHaveValue(String(wToSliderTick(700_000) + 1));
  expect(slider).toHaveAttribute("max", String(wToSliderTick(700_000) + 1));
});

it("restores wheel sizing after leaving guided build mode", () => {
  const { update } = show();
  const power = () => screen.getByRole("button", { name: /^Generators:/ });
  const energy = () => screen.getByRole("button", { name: /^Storage:/ });
  const initialPower = power().getAttribute("aria-label")!;
  const initialEnergy = energy().getAttribute("aria-label")!;

  update(false, 0, TUTORIAL_SOLAR);
  expect(
    screen.queryByRole("button", { name: /^Generators:/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^Storage:/ }),
  ).not.toBeInTheDocument();

  update();
  expect(power()).toHaveAccessibleName(initialPower);
  expect(energy()).toHaveAccessibleName(initialEnergy);
  fireEvent.wheel(power(), { deltaY: -100 });
  fireEvent.wheel(energy(), { deltaY: -100 });
  expect(power()).not.toHaveAccessibleName(initialPower);
  expect(energy()).not.toHaveAccessibleName(initialEnergy);
});

it("opens just one compact card on hover without spending or stealing focus", () => {
  const { game, onProject } = show();
  const before = JSON.stringify(game);
  const button = wind();
  fireEvent.mouseEnter(button);
  const preview = screen.getByLabelText("Wind technology preview");
  expect(
    within(preview).queryByText("Weather-dependent supply"),
  ).not.toBeInTheDocument();
  expect(
    within(preview).getByText(/Pair with backup or storage/),
  ).toBeVisible();
  expect(within(preview).getByText("Build cost")).toBeInTheDocument();
  const generator = within(preview).getByRole("table", {
    name: "generator properties",
  });
  expect(
    within(generator)
      .getAllByRole("rowheader")
      .map((row) => row.textContent),
  ).toEqual([
    "Build cost",
    "Build time",
    "Lifetime profit",
    "Lifetime cost",
    "Expected capacity factor",
    "Direct emissions",
  ]);
  const advanced = within(preview).getByRole("button", { name: "Advanced" });
  expect(advanced).toHaveAttribute("aria-expanded", "false");
  expect(
    within(preview).queryByText("Accounting lifetime"),
  ).not.toBeInTheDocument();
  fireEvent.click(advanced);
  expect(advanced).toHaveAttribute("aria-expanded", "true");
  expect(within(preview).getByText("Accounting lifetime")).toBeVisible();
  expect(
    within(preview).getByRole("row", { name: /^Lifetime output/ }),
  ).toHaveTextContent("Calculating…");
  expect(
    within(preview).queryByRole("button", {
      name: /Review purchase|Show.*details|Choose sites|Close technology preview/,
    }),
  ).not.toBeInTheDocument();
  expect(button).not.toHaveFocus();
  fireEvent.mouseEnter(
    screen.getByRole("button", { name: "Choose sites for Battery" }),
  );
  expect(
    screen.queryByLabelText("Wind technology preview"),
  ).not.toBeInTheDocument();
  expect(
    within(screen.getByLabelText("Battery technology preview")).getByText(
      "Discharge power",
    ),
  ).toBeInTheDocument();
  expect(
    within(screen.getByLabelText("Battery technology preview")).getByText(
      /Quick to build and nearly instant to respond/,
    ),
  ).toBeVisible();
  expect(
    within(screen.getByLabelText("Battery technology preview")).getByRole(
      "button",
      { name: "Advanced" },
    ),
  ).toHaveAttribute("aria-expanded", "false");
  expect(onProject).not.toHaveBeenCalled();
  expect(JSON.stringify(game)).toBe(before);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("compares available storage and leaves the power and duration tradeoff neutral", () => {
  show(undefined, (game) => {
    game.date.year = 2031;
    game.startingYear = 2031;
  });
  fireEvent.mouseEnter(
    screen.getByRole("button", { name: "Choose sites for Battery" }),
  );
  const preview = within(
    screen.getByRole("region", { name: "Battery technology preview" }),
  );
  expect(preview.queryByText(/Compared with typical/)).not.toBeInTheDocument();
  expect(
    within(
      preview.getByRole("row", { name: /^Round-trip efficiency/ }),
    ).getByText("Best"),
  ).toHaveAttribute("data-tone", "best");
  expect(
    within(
      preview.getByRole("row", { name: /^Duration at full power/ }),
    ).getByText(/Shorter/),
  ).toHaveAttribute("data-tone", "neutral");
  expect(
    within(preview.getByRole("row", { name: /^Discharge power/ })).getByText(
      /Higher/,
    ),
  ).toHaveAttribute("data-tone", "neutral");
});

it("opens sizing on hover and keeps it open after a click until an outside press", () => {
  show();
  jest.useFakeTimers();
  try {
    const trigger = screen.getByRole("button", { name: /Storage:/ });
    const technologies = screen.getByRole("group", {
      name: "Construction technology list",
    });
    // The scrolled Energy trigger can receive pointer entry and the delayed scroll together.
    act(() => {
      trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      technologies.dispatchEvent(new Event("scroll"));
    });
    const slider = screen.getByRole("slider", { name: "Storage capacity" });
    expect(slider).not.toHaveFocus();
    const sizing = screen.getByRole("region", { name: "Storage sizing" });
    expect(slider).not.toHaveAccessibleDescription();
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringMatching(/Wh/),
    );
    expect(within(sizing).queryByRole("button")).not.toBeInTheDocument();
    fireEvent.mouseLeave(trigger);
    fireEvent.mouseEnter(sizing);
    act(() => jest.advanceTimersByTime(200));
    expect(slider).toBeVisible();
    fireEvent.mouseLeave(sizing);
    act(() => jest.advanceTimersByTime(200));
    expect(slider).not.toBeInTheDocument();
    fireEvent.mouseEnter(trigger);
    fireEvent.click(trigger);
    fireEvent.mouseLeave(trigger);
    act(() => jest.advanceTimersByTime(200));
    expect(
      screen.getByRole("slider", { name: "Storage capacity" }),
    ).toHaveFocus();
    fireEvent.pointerDown(document.body);
    expect(
      screen.queryByRole("slider", { name: "Storage capacity" }),
    ).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

it.each(["trigger", "slider"])(
  "keeps hover-open sizing after pointer leave while the %s has keyboard focus",
  async (focused) => {
    show();
    jest.useFakeTimers();
    try {
      const trigger = screen.getByRole("button", { name: /Generators:/ });
      fireEvent.mouseEnter(trigger);
      const sizing = screen.getByRole("region", { name: "Generators sizing" });
      const slider = within(sizing).getByRole("slider", {
        name: "Generator capacity",
      });
      await act(async () => (focused === "trigger" ? trigger : slider).focus());
      fireEvent.mouseLeave(trigger);
      fireEvent.mouseLeave(sizing);
      act(() => jest.advanceTimersByTime(200));
      expect(slider).toBeVisible();
      expect(focused === "trigger" ? trigger : slider).toHaveFocus();
      fireEvent.change(slider, { target: { value: "12" } });
      expect(slider).toHaveValue("12");
      await act(async () => (focused === "trigger" ? trigger : slider).blur());
      expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  },
);

it("uses independent remembered power and energy sliders without changing an already chosen project", () => {
  const { memory, onProject } = show();
  fireEvent.click(screen.getByRole("button", { name: /Generators:/ }));
  fireEvent.change(screen.getByRole("slider", { name: "Generator capacity" }), {
    target: { value: "12" },
  });
  expect(memory.get("project.generators.size")).toBe(12);
  fireEvent.keyDown(screen.getByRole("slider"), { key: "Escape" });
  fireEvent.click(wind());
  expect(onProject.mock.calls[0][0].peakW).toBe(4e7);
  fireEvent.click(screen.getByRole("button", { name: /Storage:/ }));
  const energy = screen.getByRole("slider", { name: "Storage capacity" });
  expect(energy).toHaveFocus();
  fireEvent.scroll(
    screen.getByRole("group", { name: "Construction technology list" }),
  );
  expect(energy).toHaveFocus();
  fireEvent.change(energy, { target: { value: "22" } });
  expect(memory.get("project.storage.size")).toBe(22);
  expect(memory.get("project.generators.size")).toBe(12);
  expect(onProject).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(screen.getByRole("slider"), { key: "Escape" });
  fireEvent.click(
    screen.getByRole("button", { name: "Choose sites for Battery" }),
  );
  expect(isStorage(onProject.mock.calls[1][0])).toBe(true);
  expect(onProject.mock.calls[1][0].peakWh).toBe(5e8);
});

it("enters a technology preview with Right Arrow and Escape returns to the icon", async () => {
  show();
  const railButtons = within(
    screen.getByRole("complementary", { name: "Build facilities" }),
  ).getAllByRole("button");
  for (let index = 0; index <= railButtons.indexOf(wind()); index++)
    await userEvent.tab();
  expect(wind()).toHaveFocus();
  const preview = screen.getByLabelText("Wind technology preview");
  await userEvent.keyboard("{ArrowRight}");
  expect(preview).toHaveFocus();
  expect(wind()).toHaveAttribute("aria-keyshortcuts", "ArrowRight");
  expect(wind()).toHaveAccessibleDescription(/Right Arrow/);
  await userEvent.tab();
  expect(
    within(preview).getByRole("button", { name: "What is build cost?" }),
  ).toHaveFocus();
  expect(preview).not.toHaveFocus();
  expect(preview).toBeInTheDocument();
  const mapEscape = jest.fn();
  const mapCapture = () => {
    if (!hasVisibleEscapeOverlay()) mapEscape();
  };
  window.addEventListener("keydown", mapCapture, true);
  await userEvent.keyboard("{Escape}");
  expect(
    screen.queryByLabelText("Wind technology preview"),
  ).not.toBeInTheDocument();
  expect(wind()).toHaveFocus();
  expect(mapEscape).not.toHaveBeenCalled();
  window.removeEventListener("keydown", mapCapture, true);
});

it("discarded hover timers cannot open a tooltip on keyboard preview entry", () => {
  jest.useFakeTimers();
  const { unmount } = show();
  try {
    const technology = wind();
    act(() => technology.focus());
    fireEvent.mouseOver(technology);
    expect(screen.getByLabelText("Wind technology preview")).toBeVisible();

    fireEvent.keyDown(technology, { key: "Escape" });
    expect(
      screen.queryByLabelText("Wind technology preview"),
    ).not.toBeInTheDocument();
    expect(technology).toHaveFocus();
    act(() => jest.advanceTimersByTime(500));
    fireEvent.mouseOut(technology, { relatedTarget: document.body });
    act(() => jest.advanceTimersByTime(1000));

    fireEvent.keyDown(technology, { key: "ArrowRight" });
    expect(screen.getByLabelText("Wind technology preview")).toHaveFocus();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.mouseOver(technology);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    act(() => jest.advanceTimersByTime(500));
    expect(screen.getByRole("tooltip")).toHaveTextContent(/Wind.*Shift/);
  } finally {
    unmount();
    act(() => jest.runOnlyPendingTimers());
    jest.useRealTimers();
  }
});

it.each([0, 500])(
  "retiring a preview discards its %i ms old hover across a keyboard round trip",
  (delay) => {
    jest.useFakeTimers();
    const { unmount } = show();
    try {
      const first = wind();
      const next = screen.getByRole("button", {
        name: "Choose sites for Battery",
      });
      act(() => first.focus());
      fireEvent.mouseOver(first);
      if (delay > 0) act(() => jest.advanceTimersByTime(delay));
      const expectedTooltips = delay > 0 ? 1 : 0;
      expect(screen.queryAllByRole("tooltip")).toHaveLength(expectedTooltips);
      expect(
        screen.queryAllByRole("tooltip", { name: /^Wind\b/ }),
      ).toHaveLength(expectedTooltips);

      act(() => next.focus());
      expect(screen.getByLabelText("Battery technology preview")).toBeVisible();
      act(() => first.focus());
      expect(screen.getByLabelText("Wind technology preview")).toBeVisible();
      act(() => jest.advanceTimersByTime(600));
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

      fireEvent.mouseOut(first, { relatedTarget: next });
      fireEvent.mouseOver(next, { relatedTarget: first });
      act(() => jest.advanceTimersByTime(500));
      expect(screen.getByRole("tooltip")).toHaveTextContent(/Battery.*Shift/);
    } finally {
      unmount();
      act(() => jest.runOnlyPendingTimers());
      jest.useRealTimers();
    }
  },
);

it("opens a held touch on the active technology and dismisses on release", () => {
  jest.useFakeTimers();
  const { unmount } = show();
  try {
    const button = wind();
    act(() => button.focus());
    fireEvent.touchStart(button);
    act(() => jest.advanceTimersByTime(1200));
    expect(screen.getByRole("tooltip")).toHaveTextContent(/Wind.*Shift/);
    fireEvent.touchEnd(button);
    act(() => jest.advanceTimersByTime(1500));
    // React commits the close before MUI starts the exit transition.
    act(() => jest.advanceTimersByTime(500));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  } finally {
    unmount();
    act(() => jest.runOnlyPendingTimers());
    jest.useRealTimers();
  }
});

it("returns keyboard focus after dismissing sizing and technology previews with Escape", async () => {
  document.documentElement.dataset.keyboardNavigation = "true";
  const { onProject } = show();
  const size = screen.getByRole("button", { name: /Generators:/ });
  await userEvent.tab();
  expect(size).toHaveFocus();
  expect(
    screen.getByRole("slider", { name: "Generator capacity" }),
  ).toBeVisible();
  await userEvent.keyboard("{Enter}");
  expect(
    screen.getByRole("slider", { name: "Generator capacity" }),
  ).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  expect(size).toHaveFocus();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  const buttons = within(
    screen.getByRole("complementary", { name: "Build facilities" }),
  ).getAllByRole("button");
  for (let index = 1; index <= buttons.indexOf(wind()); index++)
    await userEvent.tab();
  expect(wind()).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}{Escape}");
  expect(wind()).toHaveFocus();
  expect(
    screen.queryByLabelText("Wind technology preview"),
  ).not.toBeInTheDocument();
  expect(onProject).not.toHaveBeenCalled();
});

it("keeps the last technology preview through multiple native focus scrolls and Right Arrow", async () => {
  show();
  const rail = screen.getByRole("complementary", { name: "Build facilities" });
  const technologies = within(rail).getByRole("group", {
    name: "Construction technology list",
  });
  const last = within(technologies)
    .getAllByRole<HTMLButtonElement>("button")
    .at(-1)!;
  const buttons = within(rail)
    .getAllByRole<HTMLButtonElement>("button")
    .filter((button) => !button.disabled);
  for (let index = 0; index <= buttons.indexOf(last); index++)
    await userEvent.tab();
  expect(last).toHaveFocus();
  const name = last
    .getAttribute("aria-label")!
    .replace("Choose sites for ", "");
  const previewName = `${name} technology preview`;
  for (const scrollTop of [500, 750, 600]) {
    fireEvent.scroll(technologies, { target: { scrollTop } });
    expect(screen.getByLabelText(previewName)).toBeInTheDocument();
  }
  const preview = screen.getByLabelText(previewName);
  await userEvent.keyboard("{ArrowRight}");
  expect(preview).toHaveFocus();
});

it.each(["Solar", "Wind"])(
  "preserves directly focused %s through native scrolling but dismisses on wheel, scrollbar activation and blur",
  (name) => {
    show();
    const technologies = screen.getByRole("group", {
      name: "Construction technology list",
    });
    const button = within(technologies).getByRole("button", {
      name: `Choose sites for ${name}`,
    });
    button.scrollIntoView = jest.fn();
    act(() => button.focus());
    const previewName = `${name} technology preview`;
    for (const scrollTop of [500, 750, 600]) {
      fireEvent.scroll(technologies, { target: { scrollTop } });
      expect(button).toHaveFocus();
      expect(screen.getByLabelText(previewName)).toBeInTheDocument();
    }
    fireEvent.wheel(technologies, { deltaY: -100 });
    expect(screen.queryByLabelText(previewName)).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    fireEvent.mouseEnter(button);
    fireEvent.pointerDown(technologies);
    expect(screen.queryByLabelText(previewName)).not.toBeInTheDocument();
    fireEvent.mouseEnter(button);
    fireEvent.blur(button, { relatedTarget: document.body });
    expect(screen.queryByLabelText(previewName)).not.toBeInTheDocument();
  },
);

it("offers the largest hydro site's exact maximum even when an oversized project has no quote", () => {
  // Only some regional scenarios allow new hydro; Across the Valley prohibits it.
  const { game, onProject } = show(undefined, undefined, undefined, 100);
  fireEvent.click(screen.getByRole("button", { name: /Generators:/ }));
  fireEvent.change(screen.getByRole("slider", { name: "Generator capacity" }), {
    target: { value: wToSliderTick(5e8) },
  });
  fireEvent.keyDown(screen.getByRole("slider"), { key: "Escape" });
  const option = projectCatalogue(game, 5e8, false).find(
    (option) => option.name === "Hydro",
  )!;
  const maximum = getHydroAvailability(game, option.peakW).largest!.maxPeakW;
  expect(option.peakW).toBeGreaterThan(maximum);
  fireEvent.mouseEnter(
    screen.getByRole("button", { name: "Choose sites for Hydro" }),
  );
  const preview = screen.getByLabelText("Hydro technology preview");
  fireEvent.click(
    within(preview).getByRole("button", { name: "Use max size for Hydro" }),
  );
  expect(onProject).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Hydro", peakW: maximum }),
  );
});

it("dismisses on outside activation and scrolling, and guards all rail actions during host work", () => {
  const { update, onProject } = show();
  fireEvent.mouseEnter(wind());
  fireEvent.pointerDown(document.body);
  expect(
    screen.queryByLabelText("Wind technology preview"),
  ).not.toBeInTheDocument();
  fireEvent.mouseEnter(wind());
  fireEvent.scroll(
    screen.getByRole("group", { name: "Construction technology list" }),
  );
  expect(
    screen.queryByLabelText("Wind technology preview"),
  ).not.toBeInTheDocument();
  fireEvent.mouseEnter(wind());
  update(true);
  expect(
    screen.queryByLabelText("Wind technology preview"),
  ).not.toBeInTheDocument();
  expect(wind()).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(wind());
  expect(onProject).not.toHaveBeenCalled();
  update(false, 1);
  expect(
    screen.getByRole("complementary", { name: "Build facilities" }),
  ).toHaveFocus();
});

it("shows the owning site quote directly in the preview build cost", () => {
  const { game, onProject } = show("frontier:2:-1");
  const option = projectCatalogue(game, 2e7, false).find(
    ({ name }) => name === "Wind",
  )!;
  const quote = projectSiteQuote(game, selectProject(option), "frontier:2:-1");
  if (!quote.facility) throw new Error("Expected an owned Wind site quote");
  fireEvent.mouseEnter(wind());
  const preview = screen.getByLabelText("Wind technology preview");
  expect(
    within(preview).queryByText("Price for the inspected site"),
  ).not.toBeInTheDocument();
  expect(
    within(within(preview).getByRole("row", { name: /^Build cost/ })).getByText(
      formatPurchasePrice(quote.facility.buildCost),
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Choose sites for Offshore Wind" }),
  ).not.toBeInTheDocument();
  expect(
    within(preview).queryByText(/Compared with typical buildable generators/),
  ).not.toBeInTheDocument();
  expect(onProject).not.toHaveBeenCalled();
});

it("disables an oversized project until the player changes the sizing", () => {
  const { game, onProject } = show();
  fireEvent.click(screen.getByRole("button", { name: /Generators:/ }));
  fireEvent.change(screen.getByRole("slider", { name: "Generator capacity" }), {
    target: { value: "34" },
  });
  fireEvent.keyDown(screen.getByRole("slider"), { key: "Escape" });
  const option = projectCatalogue(game, 8e9, false).find(
    ({ name }) => name === "Wind",
  )!;
  expect(option.maxPeakW).toBeLessThan(option.peakW);
  fireEvent.click(wind());
  expect(wind()).toHaveAttribute("aria-disabled", "true");
  expect(onProject).not.toHaveBeenCalled();
});

it("keeps First Falls at 750 kW on wheel up, steps down and returns exactly on End", () => {
  const { onHydroSize, onGeneratorPowerCommit, trigger } = showFirstFalls();
  fireEvent.wheel(trigger, { deltaY: -100 });
  expect(onHydroSize).toHaveBeenLastCalledWith(
    expect.objectContaining({ peakW: 750000 }),
  );
  fireEvent.wheel(trigger, { deltaY: 100 });
  expect(onHydroSize).toHaveBeenLastCalledWith(
    expect.objectContaining({ peakW: 700000 }),
  );
  fireEvent.click(trigger);
  const slider = screen.getByRole("slider", { name: "Generator capacity" });
  fireEvent.keyDown(slider, { key: "End" });
  fireEvent.keyUp(slider, { key: "End" });
  expect(onHydroSize).toHaveBeenLastCalledWith(
    expect.objectContaining({ peakW: 750000 }),
  );
  expect(onGeneratorPowerCommit).toHaveBeenLastCalledWith(750000);
});

it.each(["Generators", "Storage"])(
  "shares %s capacity with Build across sites and reopens",
  (category) => {
    const { game, memory, container } = show();
    const [site] = regionalProjectSites(regionalMapViews(game), {
      name: "Wind",
      fuel: "Wind",
    });
    const onPickSite = jest.fn();
    const open = (tileId?: TerritoryTileId) => {
      const props = { game, tileId, onPickSite, onBack: jest.fn() };
      return render(
        <GameToolMemoryContext.Provider value={memory}>
          {category === "Generators" ? (
            <BuildGenerators {...props} onBuildGenerator={jest.fn()} />
          ) : (
            <BuildStorage {...props} onBuildStorage={jest.fn()} />
          )}
        </GameToolMemoryContext.Provider>,
      );
    };
    const { container: menu, unmount } = open(site.id);
    fireEvent.change(within(menu).getByRole("slider"), {
      target: { value: "9" },
    });
    unmount();
    const { container: reopened, unmount: close } = open();
    const slider = within(reopened).getByRole("slider");
    expect(slider).toHaveValue("9");
    fireEvent.click(
      within(container).getByRole("button", {
        name: new RegExp("^" + category + ":"),
      }),
    );
    const rail = within(container).getByRole("slider");
    expect(rail).toHaveValue("9");
    fireEvent.change(rail, { target: { value: "11" } });
    expect(slider).toHaveValue("11");
    fireEvent.change(slider, { target: { value: "12" } });
    expect(rail).toHaveValue("12");

    if (category !== "Generators") return;
    const name = "Solar";
    fireEvent.click(
      within(reopened).getByRole("button", {
        name: "Use max size for " + name,
      }),
    );
    close();
    fireEvent.change(rail, { target: { value: "10" } });
    const { container: resized } = open();
    fireEvent.click(
      within(resized).getByRole("button", {
        name: "Select site for " + name,
      }),
    );
    expect(onPickSite).toHaveBeenCalledWith(
      expect.objectContaining({ peakW: 20e6 }),
    );
  },
);

it("resizes a mounted Hydro shortcut from the rail", () => {
  const { game, memory, container } = show(
    undefined,
    undefined,
    undefined,
    103,
  );
  const onPickSite = jest.fn();
  const { container: menu } = render(
    <GameToolMemoryContext.Provider value={memory}>
      <BuildGenerators
        game={game}
        onBack={jest.fn()}
        onBuildGenerator={jest.fn()}
        onPickSite={onPickSite}
      />
    </GameToolMemoryContext.Provider>,
  );
  const catalogue = within(menu);
  const slider = catalogue.getByRole("slider");
  fireEvent.change(slider, { target: { value: wToSliderTick(5e6) } });
  fireEvent.click(
    catalogue.getByRole("button", { name: "Use max size for Hydro" }),
  );
  fireEvent.click(
    within(container).getByRole("button", { name: /^Generators:/ }),
  );
  const rail = within(container).getByRole("slider");
  expect(rail).toHaveValue(String(wToSliderTick(5e6)));
  fireEvent.change(rail, { target: { value: wToSliderTick(7e6) } });
  expect(slider).toHaveValue(String(wToSliderTick(7e6)));
  fireEvent.click(
    catalogue.getByRole("button", { name: "Select site for Hydro" }),
  );
  expect(onPickSite).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Hydro", peakW: 7e6 }),
  );
});

function openAtRailLimit(name: string, scenario: number) {
  const storage = name === "Lithium Battery";
  const { game, memory, container } = show(
    undefined,
    undefined,
    undefined,
    scenario,
  );
  const onPickSite = jest.fn();
  const props = { game, onPickSite, onBack: jest.fn() };
  const { container: menu } = render(
    <GameToolMemoryContext.Provider value={memory}>
      {storage ? (
        <BuildStorage {...props} onBuildStorage={jest.fn()} />
      ) : (
        <BuildGenerators {...props} onBuildGenerator={jest.fn()} />
      )}
    </GameToolMemoryContext.Provider>,
  );
  const trigger = within(container).getByRole("button", {
    name: storage ? /^Storage:/ : /^Generators:/,
  });
  fireEvent.click(trigger);
  const rail = within(container).getByRole("slider") as HTMLInputElement;
  const limit = storage ? rail.max : rail.min;
  fireEvent.change(rail, { target: { value: limit } });
  const select = () =>
    within(menu).getByRole("button", { name: "Select site for " + name });
  const useMaximum = () =>
    fireEvent.click(
      within(menu).getByRole("button", { name: "Use max size for " + name }),
    );
  return { rail, trigger, limit, useMaximum, select, onPickSite };
}

it.each([
  ["Solar", 116, 2e6],
  ["Hydro", 103, 4e6],
] as const)(
  "clears the %s shortcut when resizing at the rail limit",
  (name, scenario, minimumW) => {
    const { rail, limit, useMaximum, select, onPickSite } = openAtRailLimit(
      name,
      scenario,
    );
    useMaximum();
    expect(rail).toHaveValue(limit);
    expect(select()).toBeEnabled();
    fireEvent.keyDown(rail, { key: "Home" });
    fireEvent.click(select());
    expect(onPickSite).toHaveBeenLastCalledWith(
      expect.objectContaining({ name, peakW: minimumW }),
    );
  },
);

it("clears the Lithium Battery shortcut when resizing at the rail limit", () => {
  const { rail, trigger, limit, useMaximum, select } = openAtRailLimit(
    "Lithium Battery",
    100,
  );
  expect(select()).toBeDisabled();
  useMaximum();
  expect(rail).toHaveValue(limit);
  expect(select()).toBeEnabled();
  fireEvent.wheel(trigger, { deltaY: -100 });
  expect(select()).toBeDisabled();
});

it("limits the ocean rail to Offshore Wind and restores other choices on land", () => {
  const game = createGame({ scenarioId: 100, seed: 188 });
  const views = regionalMapViews(game);
  const [sea] = regionalProjectSites(views, {
    name: "Offshore Wind",
    fuel: "Offshore Wind",
  });
  const [land] = regionalProjectSites(views, { name: "Wind", fuel: "Wind" });
  const { update } = show(sea.id, undefined, undefined, 100);
  expect(
    screen.queryByRole("button", { name: "Choose sites for Solar" }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: "Choose sites for Offshore Wind" }),
  ).toBeEnabled();
  update(false, 0, undefined, land.id);
  expect(
    screen.getByRole("button", { name: "Choose sites for Solar" }),
  ).toBeEnabled();
});
