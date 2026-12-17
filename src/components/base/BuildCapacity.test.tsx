import { fireEvent, render, screen } from "@testing-library/react";
import { GENERATORS, STORAGE } from "../../data/Facilities";
import { LEGACY_SCENARIOS } from "../../data/LegacyCampaign";
import { getLegacyBuildBounds } from "../../data/LegacyEra";
import { DEFAULT_CUSTOM_SCENARIO, SCENARIOS } from "../../data/Scenarios";
import { formatWattHours, formatWatts } from "../../helpers/Format";
import { createGame } from "../../testing/Simulator";
import { coopBoardGame } from "../../testing/CoopBoardFixtures";
import { multiplayerBuildAvailability } from "../../helpers/MultiplayerTerritory";
import type { GameType, TerritoryTileId } from "../../Types";
import BuildGenerators from "../views/BuildGenerators";
import BuildStorage from "../views/BuildStorage";
import DesktopBuildRail from "./DesktopBuildRail";

jest.mock("./BuildForecast", () => ({ useBuildForecast: () => undefined }));
jest.mock("./ManualLink", () => () => null);

function checkLimits(game: GameType, tileId?: TerritoryTileId) {
  const generators = GENERATORS(game, 1, [], [], [], [], undefined, tileId);
  const storage = STORAGE(game, 1, tileId);
  const siteLimit = (
    item: (typeof generators)[number] | (typeof storage)[number],
  ) =>
    game.multiplayer?.territorial
      ? multiplayerBuildAvailability(game, item, tileId).maxPeakW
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
  const energy = Math.max(
    0,
    ...storage
      .filter((s) => s.available && s.viableLocationsRemaining !== 0)
      .map((s) => Math.min(s.maxPeakWh, siteLimit(s) / s.peakW)),
  );
  const commitPower = jest.fn();
  const commitEnergy = jest.fn();
  const rail = render(
    <DesktopBuildRail
      game={game}
      siteId={tileId}
      busy={false}
      onGeneratorPowerCommit={commitPower}
      onStorageEnergyCommit={commitEnergy}
    />,
  );
  for (const [button, maximum, commit] of [
    [/^Generators:/, power, commitPower],
    [/^Storage:/, energy, commitEnergy],
  ] as const) {
    const trigger = screen.getByRole("button", { name: button });
    if (!maximum) {
      expect(trigger).toBeDisabled();
      continue;
    }
    fireEvent.click(trigger);
    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: slider.getAttribute("max") } });
    fireEvent.pointerUp(slider);
    expect(commit).toHaveBeenLastCalledWith(maximum);
    fireEvent.keyDown(slider, { key: "Escape" });
  }
  rail.unmount();
  const props = { game, tileId, onBack: jest.fn(), onPickSite: jest.fn() };
  for (const [view, expected] of [
    [
      <BuildGenerators {...props} onBuildGenerator={jest.fn()} />,
      power && formatWatts(power),
    ],
    [
      <BuildStorage {...props} onBuildStorage={jest.fn()} />,
      energy && formatWattHours(energy),
    ],
  ] as const) {
    const catalog = render(view);
    const slider = screen.getByRole("slider");
    if (expected) {
      fireEvent.keyDown(slider, { key: "End" });
      expect(slider).toHaveAttribute("aria-valuetext", expected);
    } else expect(slider).toBeDisabled();
    catalog.unmount();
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
    game.multiplayer!.buildingStartingGrid = starting;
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
