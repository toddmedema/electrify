import { expect, type Page } from "@playwright/test";
import { serializeSave } from "../src/SaveGame";
import { editSavedGame, readSaveRecords } from "./save-fixture";
import type { GameType } from "../src/Types";
import { getBuildFacilityQuote } from "../src/data/Facilities";
import { FACILITY_FUELS } from "../src/data/FacilityFuels";
import { MINUTES_PER_MONTH } from "../src/helpers/DateTime";
import { currentTick } from "../src/helpers/GameSelectors";
import { regionalConnectionQuotes } from "../src/helpers/RegionalConnections";
import {
  regionalMapViews,
  regionalProjectSites,
} from "../src/helpers/RegionalMap";
import gameReducer, { buildFacility, tickState } from "../src/reducers/Game";
import { acquireTile } from "../src/reducers/GameActions";
import { loadSimData } from "../src/testing/SimData";

const solar = { name: "Solar", peakW: 6e6 } as const;
const wind = { name: "Wind", peakW: 6e6 } as const;
const battery = { name: "Battery", peakWh: 24e6 } as const;
const projects = [
  solar,
  wind,
  battery,
  { name: "Natural Gas Peaker", gasCycle: "simple", peakW: 10e6 },
  { name: "Biomass", peakW: 10e6 },
  wind,
  solar,
  battery,
] as const;

// The reducer freezes its result. Run the simulator on a detached copy.
function advance(state: GameType, minute: number) {
  const game = structuredClone(state);
  while (game.date.minute < minute) {
    const before = game.date.minute;
    tickState(game);
    if (game.date.minute <= before) throw new Error("LA stopped advancing");
  }
  return game;
}

// Finance the expansion up front. Keep the new sites near the camera and
// simulate construction, dispatch and history before sampling any frames.
function developLA(game: GameType) {
  loadSimData(game.location);
  currentTick(game)!.cash = 500e6;
  const sites = [];
  for (const project of projects) {
    const views = regionalMapViews(game);
    const quotes = regionalConnectionQuotes(game, views);
    const { name } = project;
    const available = regionalProjectSites(
      views,
      { ...project, fuel: FACILITY_FUELS[name] },
      true,
    );
    const quote = [...quotes.values()]
      .filter((q) => available.some((site) => site.id === q.tileId))
      .sort((a, b) => a.connectionDistance - b.connectionDistance)[0];
    if (!quote) throw new Error("No expansion site for " + name);
    const { tileId, quoteKey } = quote;
    game = gameReducer(game, acquireTile({ tileId, quoteKey }));
    sites.push({ project, tileId });
  }
  game = advance(
    game,
    Math.max(...game.regionalConnections!.map((c) => c.connectionMinute)),
  );
  for (const { project, tileId } of sites) {
    const facility = getBuildFacilityQuote(game, project, undefined, tileId);
    if (!facility) throw new Error("No quote for " + project.name);
    game = gameReducer(
      game,
      buildFacility({ facility, financed: false, tileId }),
    );
  }
  game = advance(game, 42 * MINUTES_PER_MONTH);
  for (const { project, tileId } of sites) {
    if (
      !game.facilities.some(
        (f) =>
          f.tileId === tileId &&
          f.name === project.name &&
          f.yearsToBuildLeft <= 0,
      )
    )
      throw new Error("Unfinished LA project: " + project.name);
  }
  game.speed = "PAUSED";
  return game;
}

export async function waitForPersistedGrid(page: Page, id: string | null) {
  await expect
    .poll(async () =>
      (await readSaveRecords(page)).some(
        (record) => record.metadata.id === id && record.save !== undefined,
      ),
    )
    .toBe(true);
}
export async function resumeDevelopedLA(page: Page, id: string) {
  await page.goto("/");
  await editSavedGame(
    page,
    (save) => {
      Object.assign(save, serializeSave(developLA(save.game)));
    },
    id,
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}
