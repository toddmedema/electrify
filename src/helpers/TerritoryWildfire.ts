import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import { getWeather } from "../data/Weather";
import { storyHash } from "../data/WorldEvents";
import type { GameType, TerritoryTileId } from "../Types";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { randomAt, RANDOM_STREAM } from "./Math";

export const FIRE_SPREAD_MINUTES = 120;
export const FIRE_BURN_MINUTES = 240;
export const FIRE_REPAIR_MINUTES = 480;
export const FIRE_SCAR_MINUTES = 6 * MINUTES_PER_MONTH;
const MAX_BURN_TILES = 8;

interface FireTile {
  tileId: TerritoryTileId;
  ignitesMinute: number;
}
interface Wildfire {
  startsMinute: number;
  tiles: FireTile[];
}
export interface TerritoryWeatherState {
  dryness: number;
  fires: Wildfire[];
}
export type FireGroundCondition = "burning" | "scorched";

const neighbors = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
] as const;

export const combustibleTile = ({
  terrain,
  city,
}: Pick<TerritoryTileDefinition, "terrain" | "city">) =>
  !city &&
  (terrain === "mountain" || terrain === "hills" || terrain === "forest");

const tileCoordinate = ({ q, r }: Pick<TerritoryTileDefinition, "q" | "r">) =>
  `${q},${r}`;


/** Regional boards address every cell by its coordinates, so a fire needs no tile table to place itself. */
export function regionalFireCoordinates(
  id: string,
): { q: number; r: number } | undefined {
  const match = /^frontier:(-?\d{1,2}):(-?\d{1,2})$/.exec(id);
  return match ? { q: Number(match[1]), r: Number(match[2]) } : undefined;
}

const draw = (seed: number, month: number, key: string) =>
  randomAt(
    seed,
    RANDOM_STREAM.wildfireHazards,
    storyHash(`valley-fire:${month}:${key}`),
  );

const unit = (value: number) => Math.min(1, Math.max(0, value));

/** Fronts are addressed by season and physical position. Ownership and reveal never enter the draw. */
export function wildfireFront(
  board: readonly TerritoryTileDefinition[],
  origin: TerritoryTileDefinition,
  startsMinute: number,
  seed: number,
  maxTiles = MAX_BURN_TILES,
): FireTile[] {
  if (!combustibleTile(origin)) return [];
  const month = Math.floor(startsMinute / MINUTES_PER_MONTH);
  const fuels = new Map(
    board.filter(combustibleTile).map((tile) => [tileCoordinate(tile), tile]),
  );
  const visited = new Set([origin.id]);
  const queue = [{ tile: origin, ignitesMinute: startsMinute }];
  for (const { tile, ignitesMinute } of queue) {
    // Finish while the month still has time to see the fire and its immediate effects.
    if (
      ignitesMinute + FIRE_SPREAD_MINUTES + FIRE_BURN_MINUTES >
      (month + 1) * MINUTES_PER_MONTH
    )
      break;
    const next = neighbors
      .flatMap(([dq, dr]) => {
        const candidate = fuels.get(`${tile.q + dq},${tile.r + dr}`);
        return candidate && !visited.has(candidate.id)
          ? [
              {
                candidate,
                rank: draw(seed, month, `spread:${tile.id}:${candidate.id}`),
              },
            ]
          : [];
      })
      .sort((a, b) => a.rank - b.rank);
    for (const { candidate } of next) {
      if (queue.length >= maxTiles) break;
      visited.add(candidate.id);
      queue.push({
        tile: candidate,
        ignitesMinute: ignitesMinute + FIRE_SPREAD_MINUTES,
      });
    }
  }
  return queue.map(({ tile, ignitesMinute }) => ({
    tileId: tile.id,
    ignitesMinute,
  }));
}

/** Same representative day as dispatch, with memory across dry or wet months. */
export function monthlyDryness(
  game: Pick<GameType, "startingYear" | "seed" | "location">,
  startsMinute: number,
  priorDryness = 0.2,
): { warmth: number; dryness: number } {
  const readings = [3, 9, 15, 21].map((hour) =>
    getWeather(
      getDateFromMinute(startsMinute + hour * 60, game.startingYear),
      game.seed,
      0,
      game.location.id,
    ),
  );
  const warmth = Math.max(...readings.map(({ TEMP_C }) => TEMP_C));
  const rain = readings.reduce((sum, { PRECIP_MM }) => sum + PRECIP_MM, 0) * 6;
  return {
    warmth,
    dryness: unit(
      priorDryness * 0.7 +
        unit((warmth - 9) / 21) * 0.47 -
        unit(rain / 5) * 0.54,
    ),
  };
}

export function wildfireTileConditions(
  weather: TerritoryWeatherState | undefined,
  minute: number,
): ReadonlyMap<string, FireGroundCondition> {
  const conditions = new Map<string, FireGroundCondition>();
  for (const fire of weather?.fires ?? []) {
    for (const { tileId, ignitesMinute } of fire.tiles) {
      const elapsed = minute - ignitesMinute;
      const tile = regionalFireCoordinates(tileId);
      if (
        tile &&
        elapsed >= 0 &&
        elapsed < FIRE_BURN_MINUTES + FIRE_SCAR_MINUTES
      )
        conditions.set(
          `${tile.q},${tile.r}`,
          elapsed < FIRE_BURN_MINUTES ? "burning" : "scorched",
        );
    }
  }
  return conditions;
}

