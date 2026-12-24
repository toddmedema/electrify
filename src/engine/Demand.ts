import { MINE_CONTRACT_KEY } from "../data/ScenarioChoiceRules";
import { isLegacyEraGame } from "../data/LegacyEra";
import { legacyMarketReferenceRate } from "../helpers/LegacyCampaign";
import {
  combinedUtilityDemandProfile,
  type CombinedUtilityDemandProfile,
} from "../helpers/CombinedUtilityDemand";
import { areaBaselineDemand } from "../helpers/AreaDemand";
import { getViableLocationCount } from "../data/FacilitySites";
import {
  advancePolicies,
  applyPolicyDemand,
  applyPeakDemand,
  customerBillingRate,
  programCustomers,
  policyStartHour,
} from "../helpers/Policies";
import { POLICY_IDS } from "../data/Policies";
import { shiftManagedCharging } from "../helpers/ManagedCharging";
import { MANAGED_CHARGING } from "../data/ElectricVehicles";
import cloneDeep from "lodash.clonedeep";
import { current, isDraft } from "@reduxjs/toolkit";
import { getDateFromMinute, getTimeFromTimeline } from "../helpers/DateTime";
import {
  customerMarketSizeAt,
  getMarketRate,
  nextCustomerCount,
  updateCustomerRate,
} from "../helpers/Customers";
import { getAirborneWindReferenceKph } from "../helpers/Energy";
import { DEMAND_TYPES, demandByTypeAt } from "../data/DemandProfiles";
import {
  basinWeatherId,
  getRawSolarIrradianceWM2,
  getWeather,
} from "../data/Weather";
import { createWeatherForecast } from "../helpers/WeatherForecast";
import type { OutputWeatherTick } from "../helpers/ExpectedOutput";
import { getHydroConditions } from "../helpers/Hydro";
import { TICK_MINUTES, TICKS_PER_MONTH, TICKS_PER_YEAR } from "../Constants";
import { getScenario, SCENARIOS } from "../data/Scenarios";
import {
  DateType,
  GameType,
  TickPresentFutureType,
  FuelProductionType,
  WorldEventEffectsType,
} from "../Types";
import { storyEffectsAt, getEffectiveFuelPrices } from "./Stories";
import { customerBaseRateAt } from "./Rates";
import { copyUtilityExpansionForDispatch } from "./WorkingState";

// Simplified customer forecast, assumes no blackouts since supply calculation depends on demand
// (circular dependency). The supply pass repeats the calculation with reliability attrition.
function getDemandW(
  date: DateType,
  game: GameType,
  forecast: GameType,
  prev: TickPresentFutureType,
  now: TickPresentFutureType,
  tickScale: number,
  profile: CombinedUtilityDemandProfile | undefined,
) {
  const scenario =
    getScenario(game.scenarioId, game.customScenario) || SCENARIOS[0];
  now.customerRate = updateCustomerRate(
    prev.customerRate || game.customerRate,
    prev.customerBillingRate ?? game.dollarsPerkWh,
    tickScale,
  );
  now.customers = nextCustomerCount({
    customers: prev.customers,
    customerRate: now.customerRate,
    marketRate: getMarketRate(
      legacyMarketReferenceRate(game, scenario),
      date,
      game.startingYear,
      game.seed,
    ),
    marketSize: customerMarketSizeAt(game.customerMarketSize, now.minute),
    ownership: scenario.ownership,
    tickScale,
  });
  // A current-frame reforecast is not another customer-growth interval.
  if (
    (game.utilityExpansion || game.campaign) &&
    now.minute === forecast.date.minute
  ) {
    const current = getTimeFromTimeline(forecast.date.minute, game.timeline);
    now.customers = current?.customers ?? prev.customers;
    now.customerRate = current?.customerRate ?? prev.customerRate;
  }
  const { baselineW, weatherShare } = areaBaselineDemand(
    date,
    game.location,
    now.temperatureC,
    now.customers,
    profile?.demandScale ?? game.startingDemandScale,
    profile?.demandShapeExponent ?? game.demandShapeExponent ?? 1,
  );
  const effects = storyEffectsAt(date, forecast);
  const baselineDemandW =
    baselineW *
    (effects.demandMultiplier || 1) *
    (game.campaign?.inheritedDemandMultiplier ?? 1);
  now.demandByType = demandByTypeAt(
    baselineDemandW,
    date,
    game.startingYear,
    game.location,
    game.loadAdditions,
    profile?.energyShares,
  );
  // Copperbelt is the only mine load on this grid. The mills idle a flat 25 MW
  // during the drought, leaving the seasonal swing and the original schedule intact.
  if (
    game.scenarioId === 114 &&
    date.year >= 2015 &&
    date.year < 2017 &&
    !game.storyEffectsDisabled &&
    game.worldEvents.occurrences.some(
      (event) =>
        event.key === MINE_CONTRACT_KEY && event.attributes.choice === "reduce",
    )
  )
    now.demandByType.Mining = Math.max(0, now.demandByType.Mining - 25e6);
  // Demand is rebuilt here; the supply pass must not restore a previous forecast's discharge.
  delete now.customerBatteryDischargeW;
  // The 20 W floor is the temperature term's baseline, not heating or cooling.
  applyPolicyDemand(game, now, weatherShare);
  applyPeakDemand(
    game,
    now,
    prev.deferredResidential,
    TICK_MINUTES * tickScale,
  );
  const programs = game.policies?.programs;
  if (
    (programs?.evCharging?.adoption ?? 0) > 0 ||
    prev.deferredCharging?.length
  ) {
    const charging = shiftManagedCharging({
      minute: now.minute,
      transportationW: now.demandByType.Transportation,
      customers: programCustomers(game),
      year: date.year,
      location: game.location,
      enrollment:
        programs?.evCharging?.tier === "On"
          ? MANAGED_CHARGING.maxEnrollment * programs.evCharging.adoption
          : 0,
      startHour: policyStartHour(programs?.evCharging),
      deferred: prev.deferredCharging,
      stepMinutes: TICK_MINUTES * tickScale,
    });
    now.deferredChargingStart = (prev.deferredCharging ?? []).map((entry) => ({
      ...entry,
    }));
    now.deferredCharging = charging.deferred;
    now.evShiftedW = charging.shiftedW;
    now.evRecoveredW = charging.recoveredW;
    now.demandByType.Transportation = charging.transportationW;
  }
  now.customerBillingRate = customerBillingRate(
    game,
    now,
    customerBaseRateAt(game, date),
  );
  return DEMAND_TYPES.reduce(
    (total, type) => total + now.demandByType[type],
    0,
  );
}

type ResourceWeatherFields = Pick<
  TickPresentFutureType,
  | "solarIrradianceWM2"
  | "windKph"
  | "windAirborneKph"
  | "temperatureC"
  | "precipitationMm"
  | "snowpackMm"
  | "hydroRunoffMm"
  | "windOffshoreKph"
>;

/** Weather and basin inputs shared by full simulation and catalog resource forecasts. */
function createResourceWeatherReader(state: GameType, forecastWeather = false) {
  const modeledPast =
    isLegacyEraGame(state) || (forecastWeather && state.date.minute < 0);
  const weatherAt = forecastWeather
    ? createWeatherForecast(
        state.date,
        state.seed,
        state.location.id,
        modeledPast,
      )
    : (date: DateType) =>
        getWeather(date, state.seed, 0, state.location.id, modeledPast);
  // Resource forecasts are also shown before the player builds a hydro plant.
  const hasHydro =
    (getViableLocationCount(state.location, "Hydro") || 0) > 0 ||
    state.facilities.some((facility) => facility.fuel === "Hydro");
  const watershedId = basinWeatherId(state.location);
  const watershedWeatherAt =
    forecastWeather && hasHydro
      ? createWeatherForecast(state.date, state.seed, watershedId, modeledPast)
      : modeledPast && hasHydro
        ? (date: DateType) =>
            getWeather(date, state.seed, 0, watershedId, modeledPast)
        : undefined;
  const hydrologyByMonth = new Map<
    string,
    ReturnType<typeof getHydroConditions>
  >();
  return (
    date: DateType,
    effects: WorldEventEffectsType,
    target: ResourceWeatherFields = {
      solarIrradianceWM2: 0,
      windKph: 0,
      windAirborneKph: 0,
      temperatureC: 0,
      precipitationMm: 0,
      snowpackMm: 0,
      hydroRunoffMm: 0,
    },
  ) => {
    const weather = weatherAt(date);
    const hydroKey = `${date.year}-${date.monthNumber}`;
    let hydrology = hydrologyByMonth.get(hydroKey);
    if (!hydrology) {
      hydrology = hasHydro
        ? getHydroConditions(
            date,
            state.seed,
            0,
            watershedId,
            watershedWeatherAt,
          )
        : {
            precipitationMm: 0,
            snowpackMm: 0,
            runoffMm: 0,
            rainMm: 0,
            meltMm: 0,
          };
      hydrologyByMonth.set(hydroKey, hydrology);
    }
    target.solarIrradianceWM2 = getRawSolarIrradianceWM2(
      date,
      state.location,
      weather.CLOUD_PCT,
    );
    target.windKph = weather.WIND_KPH;
    target.windAirborneKph = getAirborneWindReferenceKph(weather.WIND_KPH);
    target.temperatureC = weather.TEMP_C + (effects.temperatureOffsetC || 0);
    target.precipitationMm = hydrology.precipitationMm;
    target.snowpackMm = hydrology.snowpackMm;
    target.hydroRunoffMm =
      hydrology.runoffMm * (effects.hydroRunoffMultiplier ?? 1);
    if (weather.WIND_OFFSHORE_KPH === undefined) {
      delete target.windOffshoreKph;
    } else {
      target.windOffshoreKph = weather.WIND_OFFSHORE_KPH;
    }
    return target;
  };
}

/** Catalog quotes consume resource availability, without demand, dispatch or financial passes. */
export function generateResourceForecast(
  readOnlyState: GameType,
  ticks = TICKS_PER_YEAR * 3,
): OutputWeatherTick[] {
  if (isDraft(readOnlyState)) readOnlyState = current(readOnlyState);
  // Match the full forecast's story context, including its trailing-year observations. The
  // weather stage reads the opening fleet; later dispatch passes never change these readings.
  const state = {
    ...readOnlyState,
    monthlyHistory: readOnlyState.monthlyHistory.slice(0, 12),
  };
  const resourceAt = createResourceWeatherReader(state, true);
  return Array.from({ length: ticks }, (_, index) => {
    const minute = state.date.minute + index * TICK_MINUTES;
    const date = getDateFromMinute(minute, state.startingYear);
    const resources = resourceAt(date, storyEffectsAt(date, state));
    return {
      minute,
      windKph: resources.windKph,
      windOffshoreKph: resources.windOffshoreKph,
      windAirborneKph: resources.windAirborneKph,
      solarIrradianceWM2: resources.solarIrradianceWM2,
      hydroRunoffMm: resources.hydroRunoffMm,
      // Full timelines have no per-technology override here. Keep the compact worker output's
      // explicit undefined property, rather than introducing a new resource interpretation.
      renewableCapacityFactors: undefined,
    };
  });
}

export function reforecastWeatherAndPrices(
  state: GameType,
  forecastWeather = false,
  preserveCurrentFrame = false,
): TickPresentFutureType[] {
  const resourceAt = createResourceWeatherReader(state, forecastWeather);
  return state.timeline.map((t: TickPresentFutureType) => {
    if (
      t.minute >= state.date.minute &&
      !(preserveCurrentFrame && t.minute === state.date.minute)
    ) {
      const date = getDateFromMinute(t.minute, state.startingYear);
      const effects = storyEffectsAt(date, state);
      const forecast = {
        ...t,
        ...getEffectiveFuelPrices(date, state, effects),
        storedWh: 0,
        hydroReservoirWh: 0,
        hydroReservoirCapacityWh: 0,
        hydroSpillWh: 0,
        hydroMandatedReleaseW: 0,
        storageLossWh: 0,
        storageChargeW: 0,
        storageDischargeW: 0,
        supplyByFuel: {} as FuelProductionType,
      } as TickPresentFutureType;
      // Reuse the full tick instead of allocating and spreading an intermediate resource row.
      // Offshore readings are appended last, as in the original full-timeline serializer.
      resourceAt(date, effects, forecast);
      return forecast;
    }
    return t;
  });
}

export function reforecastDemand(
  state: GameType,
  tickScale = 1,
  initialDeferred: TickPresentFutureType["deferredResidential"] = [],
  initialCharging: TickPresentFutureType["deferredCharging"] = [],
  representedTransportationW?: number,
  preserveCurrentFrame = false,
): TickPresentFutureType[] {
  const projection = {
    ...state,
    policies: cloneDeep(state.policies),
    utilityExpansion: copyUtilityExpansionForDispatch(state.utilityExpansion),
  };
  // Ownership receipts are fixed for the forecast, so the seeded company mix is too.
  const profile =
    projection.utilityExpansion && !projection.municipalUtilities
      ? combinedUtilityDemandProfile(projection)
      : undefined;
  let prev = {
    ...state.timeline[0],
    deferredResidential: initialDeferred,
    deferredCharging: initialCharging,
  } as TickPresentFutureType;
  return state.timeline.map((t: TickPresentFutureType) => {
    if (
      t.minute >= state.date.minute &&
      !(preserveCurrentFrame && t.minute === state.date.minute)
    ) {
      const date = getDateFromMinute(t.minute, state.startingYear);
      const market = projection;
      advanceGamePolicies(
        market,
        date.monthsElapsed,
        representedTransportationW,
      );
      t = { ...t };
      t.expensesPolicy =
        (POLICY_IDS.reduce(
          (sum, id) => sum + (projection.policies?.programs[id].spending || 0),
          0,
        ) *
          tickScale) /
        TICKS_PER_MONTH;
      t.demandW = getDemandW(
        date,
        market,
        projection,
        prev,
        t,
        tickScale,
        profile,
      );
      prev = t;
      return t;
    }
    prev = t;
    return t;
  });
}

// Updates game state and now in place
export function advanceGamePolicies(
  state: GameType,
  month: number,
  representedTransportationW?: number,
) {
  return advancePolicies(state, month, representedTransportationW);
}
