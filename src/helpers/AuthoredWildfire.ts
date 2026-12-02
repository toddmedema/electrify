import {
  getRegionalGeography,
  hexRadius,
  REGIONAL_MAP_RADIUS,
  type HexCoordinate,
} from "../data/RegionalGeography";
import { getWeather } from "../data/Weather";
import { storyHash } from "../data/WorldEvents";
import type {
  FacilityOperatingType,
  FrontierTerritoryId,
  GameType,
  TerrainType,
} from "../Types";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import { randomAt, RANDOM_STREAM } from "./Math";
import { regionalMapViews } from "./RegionalMap";
import {
  combustibleTile,
  FIRE_BURN_MINUTES,
  FIRE_SCAR_MINUTES,
  FIRE_SPREAD_MINUTES,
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
 * on a burning tile. There is no pole, service line or evacuation-load modelling.
 */
interface AuthoredWildfireDefinition {
  /** Regional-map tile where the fire starts. Tests pin that it burns on the shipped board. */
  origin: HexCoordinate;
  /** Occurrence whose start is the ignition month. */
  outageDefinitionId: string;
  /** The event-log entry when the fire starts. It names no real fire and gives no cause. */
  title: string;
  message: string;
}

export const AUTHORED_WILDFIRES: Readonly<
  Record<number, AuthoredWildfireDefinition>
> = {
  // The San Gabriel relief north of downtown Los Angeles: the centre of the northern mountains.
  111: {
    origin: { q: 1, r: -4 },
    outageDefinitionId: "wildfire-intertie:outage",
    title: "Wildfire in the foothills",
    message:
      "A wildfire started in the foothills as winds and dry fuel peaked. The northern intertie is down 90% at the same time.",
  },
};

/** The origin plus the tiles the wind carries it onto. Stays well inside the existing 8-tile cap. */
export const AUTHORED_FIRE_TILES = 4;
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

/**
 * Santa Ana winds blow offshore, from the north-east toward the south-west. A tile's score is how
 * far it lies downwind: west and south both count, with south measured in hex rows.
 */
const downwindScore = ({ q, r }: HexCoordinate) => -(q + r / 2) + r * SQRT3_2;

/**
 * The fire's footprint: from its origin, repeatedly burn the unburned fuel tile farthest downwind
 * of anything already burning. Each tile takes the usual spread time from the tile it caught
 * from, so the ordinary ground states and contact timing apply unchanged.
 */
export function authoredWildfireFront(
  game: Pick<GameType, "scenarioId" | "location" | "startingYear">,
  startsMinute: number,
  count = AUTHORED_FIRE_TILES,
): FireTile[] {
  const { origin } = AUTHORED_WILDFIRES[game.scenarioId];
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
  while (burning.length < count) {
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

const unit = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Same representative-day dryness as the territory model, so forest on the map shows its dry
 * and parched ground before the fire. It is a label only; it never changes dispatch.
 */
function dryness(game: GameType, startsMinute: number): number {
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
  return unit(
    (game.territoryWeather?.dryness ?? 0.2) * 0.7 +
      unit((warmth - 9) / 21) * 0.47 -
      unit(rain / 5) * 0.54,
  );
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
    const tiles = authoredWildfireFront(game, startsMinute);
    if (tiles.length) {
      fires.push({ startsMinute, tiles });
      parched = true;
    }
  }
  const weather = dryness(game, startsMinute);
  // A fire burned, so the fuel was dry enough: forest reads parched whatever the month's rain.
  return {
    dryness: parched ? Math.max(weather, IGNITION_DRYNESS) : weather,
    fires,
  };
}

/**
 * Plants caught by the front at the tick it arrives. Same rule and damage range as the territory
 * model: occupants are resolved at arrival only, and a plant still under construction is spared.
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
 * outage began and covers exactly the authored footprint. Nothing else is accepted, so a save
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
  sharedFirebreaks?: ReadonlySet<string>,
): boolean {
  return authoredWildfire(game)
    ? validAuthoredTerritoryWeather(value, game)
    : validTerritoryWeather(value, game, sharedFirebreaks);
}
