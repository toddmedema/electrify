import { fireEvent, render, screen } from "@testing-library/react";
import { GENERATORS, STORAGE } from "../../data/Facilities";
import { LEGACY_SCENARIOS } from "../../data/LegacyCampaign";
import { getLegacyBuildBounds } from "../../data/LegacyEra";
import { DEFAULT_CUSTOM_SCENARIO, SCENARIOS } from "../../data/Scenarios";
import { formatWattHours, formatWatts } from "../../helpers/Format";
import { REGIONAL_MULTIPLAYER_VERSION } from "../../data/MultiplayerRegions";
import { supportsCoopScenario } from "../../multiplayer/ScenarioAvailability";
import { createWorld } from "../../multiplayer/World";
import { COOP_TEST_SPEC, coopSeats } from "../../testing/MultiplayerFixtures";
import { getSimLocation, loadSimData } from "../../testing/SimData";
import { projectCatalogueGame } from "./BuildAvailability";
import { createGame } from "../../testing/Simulator";
import { coopBoardGame } from "../../testing/CoopBoardFixtures";
import { multiplayerBuildAvailability } from "../../helpers/MultiplayerTerritory";
import type {
  FacilityShoppingType,
  GameType,
  TerritoryTileId,
} from "../../Types";
import BuildGenerators from "../views/BuildGenerators";
import BuildStorage from "../views/BuildStorage";
import DesktopBuildRail from "./DesktopBuildRail";

jest.mock("./BuildForecast", () => ({ useBuildForecast: () => undefined }));
jest.mock("./ManualLink", () => () => null);

function checkLimits(game: GameType, tileId?: TerritoryTileId) {
  // Probe the real catalogs well below any ceiling, before moving either control.
  const planning = projectCatalogueGame(game, tileId);
  const generators = GENERATORS(planning, 1, [], [], [], [], undefined, tileId);
  const storage = STORAGE(planning, 1, tileId);
  const siteLimit = (item: FacilityShoppingType) =>
    planning.multiplayer?.territorial
      ? multiplayerBuildAvailability(planning, item, tileId).maxPeakW
      : Infinity;
  const power = Math.min(
    getLegacyBuildBounds(game)?.maxW ?? Infinity,
    Math.max(
      0,
      ...generators
        .filter((g) => g.available && g.viableLocationsRemaining !== 0)
        .map((g) => Math.min(g.maxPeakW, siteLimit(g))),
    ),
  );
  // The desktop rail keeps its planning range even with an empty Storage tab.
  const energy = Math.max(
    0,
    ...storage
      .filter((s) => s.available && s.viableLocationsRemaining !== 0)
      .map((s) => Math.min(s.maxPeakWh, siteLimit(s) / s.peakW)),
  );
  const planningEnergy = energy || 20e9;
  const commitPower = jest.fn();
  const commitEnergy = jest.fn();
  const { unmount: closeRail } = render(
    <DesktopBuildRail
      game={game}
      siteId={tileId}
      busy={false}
      focusRequest={0}
      onGeneratorPowerCommit={commitPower}
      onStorageEnergyCommit={commitEnergy}
    />,
  );
  for (const [button, maximum, commit] of [
    [/^Generators:/, power, commitPower],
    [/^Storage:/, planningEnergy, commitEnergy],
  ] as const) {
    const trigger = screen.getByRole("button", { name: button });
    fireEvent.click(trigger);
    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: slider.getAttribute("max") } });
    fireEvent.pointerUp(slider);
    expect(commit).toHaveBeenLastCalledWith(maximum);
    fireEvent.keyDown(slider, { key: "Escape" });
  }
  closeRail();
  const props = { game, tileId, onBack: jest.fn(), onPickSite: jest.fn() };
  for (const [view, expected] of [
    [
      <BuildGenerators {...props} onBuildGenerator={jest.fn()} />,
      formatWatts(power),
    ],
    [
      <BuildStorage {...props} onBuildStorage={jest.fn()} />,
      storage.length ? formatWattHours(planningEnergy) : undefined,
    ],
  ] as const) {
    const { unmount } = render(view);
    if (expected === undefined) {
      expect(screen.getByRole("status")).toHaveTextContent(
        `Try Generators while storage is unavailable in ${game.location.name} (${game.date.year}).`,
      );
      expect(screen.queryByRole("slider")).not.toBeInTheDocument();
      expect(
        screen.queryByLabelText(/Sort facilities/),
      ).not.toBeInTheDocument();
    } else {
      const slider = screen.getByRole("slider");
      fireEvent.keyDown(slider, { key: "End" });
      expect(slider).toHaveAttribute("aria-valuetext", expected);
    }
    unmount();
  }
}

it.each([...SCENARIOS, ...LEGACY_SCENARIOS, DEFAULT_CUSTOM_SCENARIO])(
  "offers the largest generator and storage in $name ($id)",
  (scenario) => {
    checkLimits(createGame({ scenario, scenarioId: scenario.id, seed: 611 }));
  },
);

it.each([false, true])(
  "respects a co-op forest's power and energy limits (starting grid %s)",
  (starting) => {
    const { game, tiles } = coopBoardGame(["forest"]);
    game.multiplayer!.buildingStartingGrid = starting || undefined;
    checkLimits(game, tiles.forest);
  },
);

it.each([2020, 2030, 2040])(
  "includes exact storage limits in Delhi in %i",
  (year) => {
    const game = createGame({ scenarioId: 115, seed: 611 });
    game.date.year = year;
    checkLimits(game);
  },
);

it.each(SCENARIOS.filter(supportsCoopScenario))(
  "offers both maxima in a shared $name game ($id)",
  (scenario) => {
    loadSimData(scenario.location ?? scenario.locationId);
    const world = createWorld(
      { scenarioId: scenario.id, difficulty: "Employee" },
      coopSeats(2),
      "sizing",
      "epoch",
    );
    checkLimits(world.grids[0]);
  },
);

it.each([undefined, 1, 2, 3, REGIONAL_MULTIPLAYER_VERSION] as const)(
  "uses available land in custom multiplayer map %s",
  (territorialVersion) => {
    loadSimData("SF");
    loadSimData("Sacramento");
    const world = createWorld(
      {
        ...COOP_TEST_SPEC,
        territorialVersion,
        ...(territorialVersion === REGIONAL_MULTIPLAYER_VERSION && {
          regionalLocations: [
            getSimLocation("SF")!,
            getSimLocation("Sacramento")!,
          ],
        }),
      },
      coopSeats(2),
      "sizing",
      "epoch",
    );
    for (const grid of world.grids) checkLimits(grid);
  },
);
