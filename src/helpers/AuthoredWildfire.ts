import {
  getRegionalGeography,
  hexRadius,
  REGIONAL_MAP_RADIUS,
  type HexCoordinate,
} from "../data/RegionalGeography";
import { frontierCoordinates } from "../data/Territories";
import {
  LA_WILDFIRE_FOOTPRINT,
  LA_WILDFIRE_SCENARIO_ID,
} from "../data/WildfireFootprints";
import { storyHash } from "../data/WorldEvents";
import type {
  FacilityOperatingType,
  FrontierTerritoryId,
  GameType,
  TerrainType,
} from "../Types";
import { MINUTES_PER_MONTH } from "./DateTime";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import { randomAt, RANDOM_STREAM } from "./Math";
import { regionalMapViews } from "./RegionalMap";
import {
  combustibleTile,
  FIRE_BURN_MINUTES,
  FIRE_SCAR_MINUTES,
  FIRE_SPREAD_MINUTES,
  monthlyDryness,
  validTerritoryWeather,
  type TerritoryWeatherState,
} from "./TerritoryWildfire";

/**
 * Scenario-authored wildfires on a regional map.
 *
 * Valley's fire model (TerritoryWildfire) is seeded and tied to its own board and territory
 * network. This one belongs to a scenario's story instead. It ignites when the scenario's
 * wildfire outage begins, on a fixed tile chosen by geography, and spreads downwind. Nothing
 * about it depends on the seed, the difficulty, or where the player built, so every run sees the
 * same fire and the mission can be learned. The authored route restriction stays exactly as
 * written; the fire is its visible cause on the map, with no second route penalty.
 *
 * The fire reuses the saved `territoryWeather` shape, tile ground states, damage events and map
 * art. Model limits, kept deliberately: only hills, mountains and forest burn, so a city is a
 * firebreak, and the only direct harm is the existing temporary output cut on a plant caught
 * on a burning tile. There is no pole, service line or evacuation-load modelling. Only a plant
 * the player sited on a burning tile is caught. The opening fleet and any plant built without
 * choosing a tile have seed-placed positions, so exposing them would be luck, not a decision.
 */
interface AuthoredWildfireDefinition {
  /**
   * The footprint, pinned: the origin first, then each tile one spread step after the last.
   * Saves, co-op checkpoints and the ground states all follow this list, so a change to the map's
   * terrain or to the downwind rule cannot move or reject a fire in a run already saved.
   * `deriveAuthoredWildfireFront` explains how it was chosen and a test keeps the two equal.
   */
  footprint: readonly FrontierTerritoryId[];
  /** Occurrence whose start is the ignition month. */
  outageDefinitionId: string;
  /** The event-log entry when the fire starts. It names no real fire and gives no cause. */
  title: string;
  message: string;
}

export const AUTHORED_WILDFIRES: Readonly<
  Record<number, AuthoredWildfireDefinition>
> = {
  // The origin is the centre of the San Gabriel relief north of downtown Los Angeles, one ring in
  // from the board's northern edge. The wind carries the fire south-west toward the coast. Four
  // tiles stays well inside the territory model's eight-tile cap.
  [LA_WILDFIRE_SCENARIO_ID]: {
    footprint: LA_WILDFIRE_FOOTPRINT,
    outageDefinitionId: "wildfire-intertie:outage",
    title: "Wildfire in the foothills",
    message:
      "A wildfire is burning in the foothills. Facilities you built on burning tiles lose output for about eight hours. The northern intertie is limited to 4 MW.",
  },
};

const MAX_FIRE_HISTORY = 3;
/** At or above the map's parched-forest threshold (0.65). */
const IGNITION_DRYNESS = 0.8;
const SQRT3_2 = Math.sqrt(3) / 2;

type Fire = TerritoryWeatherState["fires"][number];
type FireTile = Fire["tiles"][number];

const regionalTileId = ({ q, r }: HexCoordinate): FrontierTerritoryId =>
  `frontier:${q}:${r}`;
const coordinateKey = ({ q, r }: HexCoordinate) => `${q},${r}`;

/**
 * Whether this game carries a scenario-authored map fire. Only the official scenario qualifies:
 * a community copy or a replay somewhere else keeps its own rules.
 */
export function authoredWildfire(
  game: Pick<GameType, "scenarioId" | "customScenario">,
): boolean {
  return (
    !game.customScenario && Object.hasOwn(AUTHORED_WILDFIRES, game.scenarioId)
  );
}

export function authoredWildfireAnnouncement(
  game: Pick<GameType, "scenarioId">,
): { title: string; message: string } | undefined {
  const definition = AUTHORED_WILDFIRES[game.scenarioId];
  return definition && { title: definition.title, message: definition.message };
}

/** Whether an occurrence is the outage this game's authored fire starts with. */
export function startsAuthoredWildfire(
  game: Pick<GameType, "scenarioId" | "customScenario">,
  definitionId: string,
): boolean {
  return (
    authoredWildfire(game) &&
    AUTHORED_WILDFIRES[game.scenarioId].outageDefinitionId === definitionId
  );
}

/** Months the scenario's outage began, read from the run's recorded story receipts. */
function ignitionMinutes(
  game: Pick<GameType, "scenarioId" | "worldEvents">,
): number[] {
  const { outageDefinitionId } = AUTHORED_WILDFIRES[game.scenarioId];
  const occurrences = game.worldEvents?.occurrences;
  return Array.isArray(occurrences)
    ? occurrences.flatMap((occurrence) =>
        occurrence?.definitionId === outageDefinitionId
          ? [occurrence.startsMinute]
          : [],
      )
    : [];
}

/** The tiles that burn and when each ignites, from the pinned footprint. The same on every run. */
export function authoredWildfireFront(
  game: Pick<GameType, "scenarioId">,
  startsMinute: number,
): FireTile[] {
  return AUTHORED_WILDFIRES[game.scenarioId].footprint.map((tileId, index) => ({
    tileId,
    ignitesMinute: startsMinute + index * FIRE_SPREAD_MINUTES,
  }));
}

/**
 * Santa Ana winds blow offshore, from the north-east toward the south-west. A tile's score is how
 * far it lies downwind: west and south both count, with south measured in hex rows.
 */
const downwindScore = ({ q, r }: HexCoordinate) => -(q + r / 2) + r * SQRT3_2;

/**
 * How the pinned footprint was chosen, kept so a test can prove it still holds: from the origin,
 * repeatedly burn the unburned fuel tile farthest downwind of anything already burning. Each tile
 * takes the usual spread time from the tile it caught from. Nothing at run time calls this. If
 * the shipped terrain or this rule changes, the test that compares it to the pin fails and the
 * pin is changed on purpose, with its save consequences considered.
 */
export function deriveAuthoredWildfireFront(
  game: Pick<GameType, "scenarioId" | "location" | "startingYear">,
  startsMinute: number,
): FireTile[] {
  const { footprint } = AUTHORED_WILDFIRES[game.scenarioId];
  const origin = frontierCoordinates(footprint[0]);
  if (!origin) return [];
  const { terrainAt } = getRegionalGeography(
    game.location,
    game.startingYear,
    game.scenarioId,
  );
  const fuel = (cell: HexCoordinate) =>
    hexRadius(cell) <= REGIONAL_MAP_RADIUS &&
    combustibleTile({ terrain: terrainAt(cell) as TerrainType });
  if (!fuel(origin)) return [];
  const burning: (HexCoordinate & { ignitesMinute: number })[] = [
    { ...origin, ignitesMinute: startsMinute },
  ];
  const taken = new Set([coordinateKey(origin)]);
  while (burning.length < footprint.length) {
    let next:
      (HexCoordinate & { ignitesMinute: number; score: number }) | undefined;
    for (const source of burning) {
      for (const [dq, dr] of HEX_NEIGHBORS) {
        const cell = { q: source.q + dq, r: source.r + dr };
        if (taken.has(coordinateKey(cell)) || !fuel(cell)) continue;
        const score = downwindScore(cell);
        const ignitesMinute = source.ignitesMinute + FIRE_SPREAD_MINUTES;
        if (
          !next ||
          score > next.score ||
          (score === next.score && ignitesMinute < next.ignitesMinute)
        )
          next = { ...cell, ignitesMinute, score };
      }
    }
    if (!next) break;
    taken.add(coordinateKey(next));
    burning.push(next);
  }
  return burning
    .map((cell, index) => ({ cell, index }))
    .sort(
      (a, b) =>
        a.cell.ignitesMinute - b.cell.ignitesMinute || a.index - b.index,
    )
    .map(({ cell }) => ({
      tileId: regionalTileId(cell),
      ignitesMinute: cell.ignitesMinute,
    }));
}

/**
 * Runs at each month rollover, after the scenario's story phases have started. The fire is a
 * story effect, so it follows `storyEffectsDisabled` (control runs and replays without authored
 * events have no fire). `weatherHazardsDisabled` switches off the random hail and cold hazards
 * only, so it leaves this authored event alone, as it leaves the outage itself alone.
 */
export function advanceAuthoredWildfire(
  game: GameType,
): TerritoryWeatherState | undefined {
  if (!authoredWildfire(game) || game.storyEffectsDisabled)
    return game.territoryWeather;
  const startsMinute = game.date.monthsElapsed * MINUTES_PER_MONTH;
  const fires = (game.territoryWeather?.fires ?? []).filter((fire) =>
    fire.tiles.some(
      ({ ignitesMinute }) =>
        startsMinute < ignitesMinute + FIRE_BURN_MINUTES + FIRE_SCAR_MINUTES,
    ),
  );
  let parched = false;
  if (
    ignitionMinutes(game).includes(startsMinute) &&
    !fires.some((fire) => fire.startsMinute === startsMinute)
  ) {
    fires.push({
      startsMinute,
      tiles: authoredWildfireFront(game, startsMinute),
    });
    parched = true;
  }
  // Dry forest is labeled from the territory model's representative-day dryness.
  // Parched ground keeps the canopy color and is not named in the tile text.
  const { dryness: weather } = monthlyDryness(
    game,
    startsMinute,
    game.territoryWeather?.dryness,
  );
  // A fire burned, so the fuel was dry enough: forest reads parched whatever the month's rain.
  return {
    dryness: parched ? Math.max(weather, IGNITION_DRYNESS) : weather,
    fires,
  };
}

/**
 * Plants the player sited that the front catches at the tick it arrives. Same rule and damage
 * range as the territory model: occupants are resolved at arrival only, and a plant still under
 * construction is spared. A plant is exposed only on the tile the player chose for it. The
 * scenario's opening fleet and a plant built without choosing a tile are placed by the seed, so a
 * loss there would be luck rather than a siting decision.
 */
export function authoredWildfireContacts(
  game: GameType,
  constructionYearsElapsed: number,
): { facility: FacilityOperatingType; availableFraction: number }[] {
  const minute = game.date.minute;
  const fire = game.territoryWeather?.fires.at(-1);
  if (
    !authoredWildfire(game) ||
    !fire ||
    minute < fire.startsMinute ||
    minute >= fire.startsMinute + MINUTES_PER_MONTH ||
    (minute - fire.startsMinute) % FIRE_SPREAD_MINUTES !== 0
  )
    return [];
  const arrivals = new Set(
    fire.tiles
      .filter(({ ignitesMinute }) => ignitesMinute === minute)
      .map(({ tileId }) => tileId),
  );
  if (!arrivals.size) return [];
  return regionalMapViews(game).flatMap(
    ({ tile, operatingFacility: facility }) => {
      if (
        !facility ||
        facility.startingAssetId ||
        facility.tileId !== tile.id ||
        !arrivals.has(tile.id) ||
        !combustibleTile(tile) ||
        facility.yearsToBuildLeft > constructionYearsElapsed
      )
        return [];
      const draw = randomAt(
        game.seed,
        RANDOM_STREAM.wildfireHazards,
        storyHash(
          `authored-fire:${game.date.monthsElapsed}:damage:${tile.q},${tile.r}`,
        ),
      );
      return [{ facility, availableFraction: 0.4 + 0.25 * draw }];
    },
  );
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * A saved authored fire must be the one the scenario would have lit: it starts the minute the
 * outage began and covers exactly the pinned footprint. Nothing else is accepted, so a save
 * or co-op checkpoint cannot invent a fire or move one.
 */
export function validAuthoredTerritoryWeather(
  value: unknown,
  game: GameType,
): boolean {
  if (value === undefined) return true;
  if (
    !authoredWildfire(game) ||
    !record(value) ||
    typeof value.dryness !== "number" ||
    !(value.dryness >= 0 && value.dryness <= 1) ||
    !Array.isArray(value.fires) ||
    value.fires.length > MAX_FIRE_HISTORY
  )
    return false;
  const starts = ignitionMinutes(game);
  let previous = -1;
  return value.fires.every((fire: unknown) => {
    if (
      !record(fire) ||
      typeof fire.startsMinute !== "number" ||
      !(fire.startsMinute > previous) ||
      fire.startsMinute > game.date.minute ||
      !starts.includes(fire.startsMinute) ||
      !Array.isArray(fire.tiles)
    )
      return false;
    previous = fire.startsMinute;
    const expected = authoredWildfireFront(game, fire.startsMinute);
    return (
      fire.tiles.length === expected.length &&
      fire.tiles.every(
        (entry: unknown, index) =>
          record(entry) &&
          Object.keys(entry).length === 2 &&
          entry.tileId === expected[index].tileId &&
          entry.ignitesMinute === expected[index].ignitesMinute,
      )
    );
  });
}

/** One validator for every game: the authored fire where a scenario has one, the territory model elsewhere. */
export function validGameTerritoryWeather(
  value: unknown,
  game: GameType,
): boolean {
  return authoredWildfire(game)
    ? validAuthoredTerritoryWeather(value, game)
    : validTerritoryWeather(value, game);
}
