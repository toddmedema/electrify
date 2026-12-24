import { authoredScenario, isFirstTutorialGame } from "../../../data/Scenarios";
import { getViableLocationCount } from "../../../data/FacilitySites";
import { basinWeatherId, getWeather } from "../../../data/Weather";
import { combineStoryEffects } from "../../../data/WorldEvents";
import { currentTick } from "../../../helpers/GameSelectors";
import {
  getHydroConditions,
  RUNOFF_COEFFICIENT,
  snowFraction,
} from "../../../helpers/Hydro";
import type {
  GameType,
  RawWeatherType,
  TickPresentFutureType,
} from "../../../Types";

/** Normalized presentation inputs. Reading the map cannot change dispatch or hydrology. */
export interface MapWeather {
  rain: number;
  snowfall: number;
  cloud: number;
  wind: number;
  waterLevel: number;
  snowpack: number;
  dryness?: number;
}

type BasinWeather = Pick<
  TickPresentFutureType,
  | "temperatureC"
  | "windKph"
  | "precipitationMm"
  | "hydroRunoffMm"
  | "snowpackMm"
>;

function unit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function mapWeather(
  reading: Pick<
    RawWeatherType,
    "TEMP_C" | "WIND_KPH" | "PRECIP_MM" | "CLOUD_PCT"
  >,
  basin?: BasinWeather | null,
  dryness = 0,
): MapWeather {
  const snow = snowFraction(basin?.temperatureC ?? reading.TEMP_C);
  // A square-root scale keeps light showers and flurries visible.
  const rain = Math.sqrt(unit((reading.PRECIP_MM * (1 - snow)) / 4));
  const snowfall = Math.sqrt(unit((reading.PRECIP_MM * snow) / 2));
  const runoff =
    basin?.hydroRunoffMm ??
    (basin?.precipitationMm ?? 0) * (1 - snow) * RUNOFF_COEFFICIENT;
  // Lakes and rivers keep a base pool. The basin's rain and snowmelt swell it,
  // with a smaller response to the rain currently falling over the map.
  const drought = unit((dryness - 0.35) / 0.5);
  const waterLevel = unit(
    0.25 + 0.65 * unit(runoff / 110) + 0.1 * rain - 0.28 * drought,
  );
  return {
    rain,
    snowfall,
    cloud: unit(reading.CLOUD_PCT / 100),
    wind: unit((basin?.windKph ?? reading.WIND_KPH) / 60),
    waterLevel,
    snowpack: unit((basin?.snowpackMm ?? 0) / 160),
    dryness,
  };
}

// Mission 1 teaches with coal and sun only. Rain, snow and wind would be weather the
// opening fleet can't act on, so the map stays dry and still there; clouds remain because
// they drive the solar output the lesson is about.
function missionOnePresentation(weather: MapWeather): MapWeather {
  return { ...weather, rain: 0, snowfall: 0, wind: 0 };
}

const scenicBasins = new WeakMap<
  GameType["location"],
  { key: string; runoffMm: number; snowpackMm: number; precipitationMm: number }
>();

function mapBasinWeather(
  game: GameType,
  modeledPast: boolean,
  reading: RawWeatherType,
): BasinWeather {
  const tick = currentTick(game);
  // Simulated watersheds already carry runoff, including authored drought
  // events, even before a plant is built.
  if (
    tick &&
    ((getViableLocationCount(game.location, "Hydro") ?? 0) > 0 ||
      game.facilities.some(({ fuel }) => fuel === "Hydro"))
  )
    return tick;
  // Scenic water on maps without a hydro resource still follows local rainfall
  // and snowmelt. Derive it once per basin month and seed.
  const { date, location, seed } = game;
  const basin = basinWeatherId(location);
  const key = `${date.year}:${date.monthNumber}:${seed}:${modeledPast}:${basin}`;
  let monthly = scenicBasins.get(location);
  if (!monthly || monthly.key !== key) {
    monthly = {
      key,
      ...getHydroConditions(date, seed, 0, basin, (at) =>
        getWeather(at, seed, 0, basin, modeledPast),
      ),
    };
    scenicBasins.set(location, monthly);
  }
  const { hydroRunoffMultiplier = 1 } = combineStoryEffects(
    game.worldEvents.active.filter(
      ({ startsMinute, endsMinute }) =>
        date.minute >= startsMinute && date.minute < endsMinute,
    ),
  );
  return {
    temperatureC: tick?.temperatureC ?? reading.TEMP_C,
    windKph: tick?.windKph ?? reading.WIND_KPH,
    hydroRunoffMm: monthly.runoffMm * hydroRunoffMultiplier,
    snowpackMm: monthly.snowpackMm,
    precipitationMm: monthly.precipitationMm,
  };
}

export function readMapWeather(game: GameType): MapWeather {
  const modeledPast = !!authoredScenario(game)?.modeledPastWeather;
  const reading = getWeather(
    game.date,
    game.seed,
    0,
    game.location.id,
    modeledPast,
  );
  const weather = mapWeather(
    reading,
    mapBasinWeather(game, modeledPast, reading),
    unit(game.territoryWeather?.dryness ?? 0),
  );
  if (isFirstTutorialGame(game)) return missionOnePresentation(weather);
  return weather;
}
