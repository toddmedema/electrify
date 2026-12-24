import { completeRenewal } from "../helpers/FacilityRenewal";
import { expansionRetentionBaseline } from "../helpers/Expansion";
import { completeGasConversion } from "../helpers/GasConversion";
import {
  coalRepowerConstructionEmissions,
  completeCoalRepower,
} from "../helpers/CoalRepower";
import cloneDeep from "lodash.clonedeep";
import { current, isDraft } from "@reduxjs/toolkit";
import {
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
} from "../helpers/DateTime";
import { TICK_MINUTES, TICKS_PER_DAY } from "../Constants";
import {
  copyCommitmentMetadata,
  prepareGeneratorCommitment,
} from "../helpers/Commitment";
import {
  DateType,
  FacilityOperatingType,
  GameType,
  TickPresentFutureType,
  FuelProductionType,
  isCoalRepower,
  WorldEventEffectsType,
  isStorage,
} from "../Types";
import { createDispatchScratch } from "./DispatchPlan";
import {
  copyUtilityExpansionForDispatch,
  copyTransmissionForForecast,
} from "./WorkingState";
import {
  advanceGamePolicies,
  reforecastWeatherAndPrices,
  reforecastDemand,
} from "./Demand";
import { updateSupplyFacilitiesFinances } from "./Dispatch";
import { getNetWorth } from "./Finance";
import { completeRetrofits } from "./Conversions";
import { forecastIndexAt, minimumStableOperatingCost } from "./DispatchCosts";
import { storyEffectsAt } from "./Stories";
import { currentFuelCosts } from "./FuelCosts";

export type ForecastObserver = (
  state: GameType,
  tick: TickPresentFutureType,
) => void;

/** Apply a finished technology conversion to a private forecast copy of a facility. */
function completeForecastConversion(
  facility: FacilityOperatingType,
  state: GameType,
): boolean {
  const project = facility.upgradeInProgress;
  if (!project) return false;
  const context = {
    ...state,
    date: getDateFromMinute(project.completesMinute, state.startingYear),
  };
  if (isCoalRepower(project.upgrade)) {
    if (!completeCoalRepower(facility, context, project)) return false;
  } else if (project.upgrade === "renewal") {
    completeRenewal(facility, project);
  } else if (
    project.upgrade === "combinedCycle" &&
    facility.gasCycle === "simple"
  ) {
    completeGasConversion(facility, context);
  } else {
    return false;
  }
  delete facility.upgradeInProgress;
  return true;
}

/** Settle construction and commission technology before a private forecast interval dispatches. */
function advanceForecastConversions(
  state: GameType,
  minute: number,
  elapsedMinutes: number,
  withoutMinimumStableOutput?: boolean,
): number {
  let emissions = 0;
  for (const facility of state.facilities) {
    const work = facility.upgradeInProgress;
    if (!work) continue;
    const repower = isCoalRepower(work.upgrade);
    if (repower && elapsedMinutes > 0) {
      emissions += coalRepowerConstructionEmissions(
        work,
        minute,
        elapsedMinutes,
      );
    }
    if (
      minute < work.completesMinute ||
      (!repower &&
        work.upgrade !== "combinedCycle" &&
        work.upgrade !== "renewal")
    )
      continue;
    if (
      completeForecastConversion(facility, state) &&
      withoutMinimumStableOutput &&
      !isStorage(facility)
    ) {
      facility.minimumStableOutput = undefined;
    }
  }
  return emissions;
}

interface SupplyForecastOptions {
  simulated?: boolean;
  stepMinutes?: number;
  observe?: ForecastObserver;
  preserveCurrentFrame?: boolean;
  excludedAgreementId?: string;
}

function supplyForecastPass(
  state: GameType,
  scratch: ReturnType<typeof createDispatchScratch>,
  {
    simulated,
    withoutMinimumStableOutput = false,
    stepMinutes = TICK_MINUTES,
    observe,
    preserveCurrentFrame = false,
    excludedAgreementId,
  }: SupplyForecastOptions & { withoutMinimumStableOutput?: boolean },
): TickPresentFutureType[] {
  // updateSupplyFacilitiesFinances ramps generators, charges batteries and pays down loans by
  // mutating the facilities in place, so forecasting has to run against a copy of them. A shallow
  // spread shares the same facility objects, which let a forecast leave the real fleet sitting at
  // its end-of-horizon state -- resuming a paused nuclear plant snapped straight to full output
  // instead of ramping, and every reforecast silently aged construction and loans by a whole day.
  const newState = {
    ...state,
    policies: cloneDeep(state.policies),
    utilityExpansion: copyUtilityExpansionForDispatch(state.utilityExpansion),
    commissionedHydroSiteIds: [...state.commissionedHydroSiteIds],
    facilities: cloneDeep(state.facilities),
    transmission: copyTransmissionForForecast(state.transmission),
  };
  if (withoutMinimumStableOutput) {
    newState.facilities.forEach((facility) => {
      if (!isStorage(facility)) {
        facility.minimumStableOutput = undefined;
      }
    });
  }
  const current = getTimeFromTimeline(state.date.minute, state.timeline);
  const currentCash = current?.cash;
  const currentCustomers = current?.customers;
  let prev = newState.timeline[0];
  return newState.timeline.map((t: TickPresentFutureType, index) => {
    const sourceTick = t;
    if (
      t.minute >= state.date.minute &&
      !(preserveCurrentFrame && t.minute === state.date.minute)
    ) {
      advanceGamePolicies(newState, Math.floor(t.minute / MINUTES_PER_MONTH));
      const repowerEmissions = advanceForecastConversions(
        newState,
        t.minute,
        t.minute === state.date.minute ? 0 : stepMinutes,
        withoutMinimumStableOutput,
      );
      t = { ...t };
      copyCommitmentMetadata(sourceTick, t);
      t = updateSupplyFacilitiesFinances(newState, prev, t, {
        simulated,
        optimizeCommitment: !withoutMinimumStableOutput,
        stepMinutes,
        // Re-evaluating the settled frame must not advance the construction clock.
        advanceConstruction: t.minute !== state.date.minute,
        excludedAgreementId,
        settleAgreementAccounts: true,
        repowerEmissions,
        scratch,
      });
      // The current tick already happened. Reforecast its supply against the player's action,
      // but keep the transaction and customer balance that caused this reforecast. Otherwise
      // rebuilding from the previous tick erases a purchase refund (and, symmetrically, a cost).
      if (t.minute === state.date.minute) {
        // A player's action changes the forecast, not emissions already recorded this tick.
        t.constructionKgco2e = current?.constructionKgco2e || 0;
        t.kgco2e =
          (t.localKgco2e || 0) + (t.importedKgco2e || 0) + t.constructionKgco2e;
        if (currentCash !== undefined) {
          t.cash = currentCash;
        }
        if (currentCustomers !== undefined) {
          t.customers = currentCustomers;
        }
        t.netWorth = getNetWorth(
          state.facilities,
          t.cash,
          t.minute,
          // Just like currentCash, the live transmission balance already represents this tick.
          state.transmission?.lines,
          state,
        );
        // The clone just re-dispatched this very tick against the action that triggered the
        // reforecast, so its per-line flow is the fresh answer and the live lines' is the one
        // from before it. Copy it back, or an intertie row keeps last tick's reading until the
        // clock moves again -- and the clock is paused for every policy decision.
        const forecastFlows = new Map(
          newState.transmission.lines.map((line) => [
            line.id,
            line.currentFlowW,
          ]),
        );
        state.transmission?.lines.forEach((line) => {
          const flow = forecastFlows.get(line.id);
          if (flow !== undefined) {
            line.currentFlowW = flow;
          }
        });
      }
    }
    // Live rollover settles one more elapsed interval against the last frame. Include that
    // exclusive closing payment in the ordinary month forecast too, on the same private ledger.
    // Longer horizons already settle internal boundaries on their next frame.
    const closesMinute = t.minute + stepMinutes;
    if (
      index === newState.timeline.length - 1 &&
      closesMinute % MINUTES_PER_MONTH === 0 &&
      t.minute > state.date.minute &&
      newState.transmission.agreementAccounts?.length
    ) {
      const repowerEmissions = advanceForecastConversions(
        newState,
        closesMinute,
        stepMinutes,
        withoutMinimumStableOutput,
      );
      // The extra settlement shares the result frame, but its gas dispatch must not
      // overwrite the preceding interval's commitment targets on the same asset ID.
      const closing = { ...t };
      if (!withoutMinimumStableOutput) copyCommitmentMetadata(t, closing);
      const settled = updateSupplyFacilitiesFinances(
        newState,
        closing,
        closing,
        {
          simulated,
          optimizeCommitment: !withoutMinimumStableOutput,
          stepMinutes,
          excludedAgreementId,
          settleAgreementAccounts: true,
          settlementEndMinute: closesMinute,
          repowerEmissions,
          scratch,
        },
      );
      copyCommitmentMetadata(t, settled);
      t = settled;
    }
    observe?.(newState, t);
    prev = t;
    return t;
  });
}

/** Forecast a rate choice through the bankruptcy check at rollover, on a private copy. */
export function forecastMonthClosingTimelineAtCustomerRate(
  state: GameType,
  dollarsPerkWh: number,
): TickPresentFutureType[] | undefined {
  const forecast = cloneDeep(state);
  forecast.dollarsPerkWh = dollarsPerkWh;
  forecast.rateFollowsInflation = false;
  // The current frame already includes peer trades that a single-grid replay cannot settle.
  forecast.timeline = reforecastSupply(forecast, {
    simulated: true,
    preserveCurrentFrame: true,
  });
  const closesMinute = (state.date.monthsElapsed + 1) * MINUTES_PER_MONTH;
  for (
    let minute = state.date.minute + TICK_MINUTES;
    minute <= closesMinute;
    minute += TICK_MINUTES
  ) {
    forecast.date = getDateFromMinute(minute, forecast.startingYear);
    const repowerEmissions = completeRetrofits(forecast, { simulated: true });
    const now = getTimeFromTimeline(minute, forecast.timeline);
    const prev = getTimeFromTimeline(minute - TICK_MINUTES, forecast.timeline);
    if (!now || !prev) return undefined;
    // Replay elapsed settlements on this private ledger, including the exclusive month end.
    updateSupplyFacilitiesFinances(forecast, prev, now, {
      simulated: true,
      settleAgreementAccounts: true,
      settlementEndMinute: minute,
      repowerEmissions,
    });
  }
  return forecast.timeline;
}

/** The rate-choice warning and finance projection share the exclusive closing settlement. */
export function forecastMonthClosingCashAtCustomerRate(
  state: GameType,
  dollarsPerkWh: number,
): number {
  const timeline = forecastMonthClosingTimelineAtCustomerRate(
    state,
    dollarsPerkWh,
  );
  const closesMinute = (state.date.monthsElapsed + 1) * MINUTES_PER_MONTH;
  return (
    (timeline && getTimeFromTimeline(closesMinute, timeline)?.cash) ?? -Infinity
  );
}

export function reforecastSupply(
  state: GameType,
  options: SupplyForecastOptions = {},
): TickPresentFutureType[] {
  const { stepMinutes = TICK_MINUTES, preserveCurrentFrame } = options;
  // First record the merit-order request each generator would receive without minimum-load
  // constraints. The optimized pass then scans those per-facility requests to compare the cost
  // of remaining online with the cost of the next start. Keeping this as two linear passes avoids
  // recursively re-simulating the fleet for every plant on every tick.
  // Both private dispatch passes keep the ownership receipts fixed, even
  // as facility construction, loans and policies advance.
  const scratch = createDispatchScratch(
    state.utilityExpansion?.networkAssets.length
      ? expansionRetentionBaseline(state)
      : undefined,
  );
  const baseline = supplyForecastPass(state, scratch, {
    ...options,
    simulated: true,
    withoutMinimumStableOutput: true,
    observe: undefined,
  });
  // Recorded ticks can be Immer drafts when this is called from a reducer. Commitment metadata
  // is deliberately attached with Object.defineProperty, which Immer forbids on a draft; the
  // optimizer only reads from the current tick onwards anyway, so leave the recorded past alone.
  const futureBaseline = baseline.slice(
    forecastIndexAt(state, state.date.minute) + (preserveCurrentFrame ? 1 : 0),
  );
  // The commitment pass prices every plant from the same unchanged
  // scenario state. Share each tick's resolved effects across the fleet.
  const commitmentEffects = new Map<number, WorldEventEffectsType>();
  const effectsAt = (date: DateType) => {
    let effects = commitmentEffects.get(date.minute);
    if (!effects) {
      effects = storyEffectsAt(date, state);
      commitmentEffects.set(date.minute, effects);
    }
    return effects;
  };
  for (const facility of state.facilities) {
    if (isStorage(facility)) continue;
    const project = facility.upgradeInProgress;
    const repower = isCoalRepower(project?.upgrade);
    const conversionMinute =
      project?.upgrade === "combinedCycle" ||
      project?.upgrade === "renewal" ||
      repower
        ? project?.completesMinute
        : undefined;
    const converted =
      conversionMinute !== undefined &&
      (futureBaseline.at(-1)?.minute ?? -Infinity) >= conversionMinute
        ? { ...facility }
        : undefined;
    if (converted) completeForecastConversion(converted, state);

    if (repower && converted && conversionMinute !== undefined) {
      // The replacement starts cold. Coal running costs and avoided starts belong to the old unit.
      const boundary = futureBaseline.findIndex(
        (tick) => tick.minute >= conversionMinute,
      );
      for (const [unit, frames] of [
        [facility, futureBaseline.slice(0, boundary)],
        [converted, futureBaseline.slice(boundary)],
      ] as const) {
        if ((unit.minimumStableOutput || 0) <= 0) continue;
        prepareGeneratorCommitment({
          facilityId: unit.id,
          forecast: frames,
          minimumOperatingCost: (tick) =>
            minimumStableOperatingCost(
              state,
              unit,
              tick,
              stepMinutes,
              effectsAt,
            ),
        });
      }
    } else if ((facility.minimumStableOutput || 0) > 0) {
      prepareGeneratorCommitment({
        facilityId: facility.id,
        forecast: futureBaseline,
        minimumOperatingCost: (tick) =>
          minimumStableOperatingCost(
            state,
            converted &&
              conversionMinute !== undefined &&
              tick.minute >= conversionMinute
              ? converted
              : facility,
            tick,
            stepMinutes,
            effectsAt,
          ),
      });
    }
  }
  return supplyForecastPass({ ...state, timeline: baseline }, scratch, options);
}

/** The actual weather trajectory used to settle live ticks and resumed games. */
export function generateNewTimeline(
  state: GameType,
  cash: number,
  customers: number,
  ticks = TICKS_PER_DAY,
  stepMinutes = TICK_MINUTES,
  observe?: ForecastObserver,
): TickPresentFutureType[] {
  return generateTimeline(
    state,
    cash,
    customers,
    ticks,
    stepMinutes,
    false,
    observe,
  );
}

/** Player-facing projections run the same demand/dispatch engine on estimated weather. */
export function generateForecastTimeline(
  state: GameType,
  cash: number,
  customers: number,
  ticks = TICKS_PER_DAY,
  stepMinutes = TICK_MINUTES,
  observe?: ForecastObserver,
  excludedAgreementId?: string,
  _options: { estimateHistory?: boolean } = {},
): TickPresentFutureType[] {
  return generateTimeline(
    state,
    cash,
    customers,
    ticks,
    stepMinutes,
    true,
    observe,
    excludedAgreementId,
  );
}

function generateTimeline(
  readOnlyState: GameType,
  cash: number,
  customers: number,
  ticks: number,
  stepMinutes: number,
  forecastWeather: boolean,
  observe?: ForecastObserver,
  excludedAgreementId?: string,
): TickPresentFutureType[] {
  // Forecasts only read the live state. Snapshot a draft once so the horizon does not repeatedly
  // traverse Immer proxies for location, events, history and other shared inputs. `current`, not
  // `original`, includes this tick's completed construction, policies and month-boundary events.
  if (isDraft(readOnlyState)) readOnlyState = current(readOnlyState);
  const tickScale = stepMinutes / TICK_MINUTES;
  // Everything below runs against a private copy, because reforecastSupply ramps generators and
  // pays down loans by mutating the facilities it is handed. Only the facilities need the deep
  // clone though: the timeline is overwritten on the very next line, and by the end of a long
  // scenario the monthly history is hundreds of entries that nothing in the forecast reads.
  // Deep cloning either of them was work thrown away, on a function that can run a year of
  // simulation several times a second.
  const state = {
    ...readOnlyState,
    utilityExpansion: copyUtilityExpansionForDispatch(
      readOnlyState.utilityExpansion,
    ),
    commissionedHydroSiteIds: [...readOnlyState.commissionedHydroSiteIds],
    facilities: cloneDeep(readOnlyState.facilities),
    transmission: copyTransmissionForForecast(readOnlyState.transmission),
    // Story checkpoints only need the trailing year, and scheduled forecast effects resolve from
    // the same immutable facts as live play. Keeping twelve entries is cheap and avoids a second
    // forecast-only narrative state.
    monthlyHistory: readOnlyState.monthlyHistory.slice(0, 12),
    timeline: new Array(ticks) as TickPresentFutureType[],
  };
  // Loop invariant: the fleet is fixed across the horizon and the cash is a parameter, so this
  // was the same number recomputed for every one of up to a year's worth of ticks
  const netWorth = getNetWorth(
    state.facilities,
    cash,
    state.date.minute,
    state.transmission?.lines,
    state,
  );
  const settledFrame = getTimeFromTimeline(
    readOnlyState.date.minute,
    readOnlyState.timeline,
  );
  const currentCustomerRate =
    settledFrame?.customerRate || readOnlyState.customerRate;
  // Retention responds to the last delivered-energy bill, with one tick of lag.
  // Carry that signal across month boundaries and isolated forecast horizons.
  const currentBillingRate =
    getTimeFromTimeline(readOnlyState.date.minute, readOnlyState.timeline)
      ?.customerBillingRate ??
    readOnlyState.timeline.at(-1)?.customerBillingRate ??
    readOnlyState.dollarsPerkWh;
  for (let i = 0; i < ticks; i++) {
    state.timeline[i] = {
      minute: state.date.minute + i * stepMinutes,
      ...(i === 0 &&
        settledFrame?.minute === state.date.minute && {
          ...(settledFrame.expensesRenewal !== undefined && {
            expensesRenewal: settledFrame.expensesRenewal,
          }),
          ...(settledFrame.expensesRetrofit !== undefined && {
            expensesRetrofit: settledFrame.expensesRetrofit,
          }),
        }),
      supplyW: 0,
      demandW: 0,
      demandByType: {
        Residential: 0,
        Commercial: 0,
        Industrial: 0,
        Transportation: 0,
        Mining: 0,
        "Data Centers": 0,
      },
      solarIrradianceWM2: 0,
      windKph: 0,
      windAirborneKph: 0,
      temperatureC: 0,
      cash,
      customers,
      customerRate: currentCustomerRate,
      customerBillingRate: currentBillingRate,
      netWorth,
      revenue: 0,
      expensesFuel: 0,
      expensesOM: 0,
      expensesCarbonFee: 0,
      expensesInterest: 0,
      expensesPolicy: 0,
      expensesImports: 0,
      revenueExports: 0,
      revenueGrants: 0,
      importedW: 0,
      exportedW: 0,
      transmissionCapacityW: 0,
      marketPricePerMWh: 0,
      kgco2e: 0,
      localKgco2e: 0,
      importedKgco2e: 0,
      constructionKgco2e: 0,
      reserveW: 0,
      importKgco2ePerMWh: 0,
      // Both overwritten by updateSupplyFacilitiesFinances, from each tick's own date
      interestRate: 0,
      inflationRate: 0,
      // reforecastWeatherAndPrices sets both of these on the next line, for every tick from
      // the current minute onwards -- which is all of them, since the timeline starts there.
      // Initialised anyway so a tick is a complete TickPresentFutureType the moment it exists,
      // rather than one that happens to be patched up before anything reads it.
      storedWh: 0,
      precipitationMm: 0,
      snowpackMm: 0,
      hydroRunoffMm: 0,
      hydroReservoirWh: 0,
      hydroReservoirCapacityWh: 0,
      hydroSpillWh: 0,
      hydroMandatedReleaseW: 0,
      storageLossWh: 0,
      supplyByFuel: {} as FuelProductionType,
      // Asserted because FuelPricesType carries a `[index: string]: number` index signature,
      // which a fresh object literal with a non-number field cannot satisfy. Same reason
      // reforecastWeatherAndPrices asserts its own tick literal.
    } as TickPresentFutureType;
  }
  const previousDemandTick = readOnlyState.timeline.findLast(
    (tick) => tick.minute < state.date.minute,
  );
  state.timeline = reforecastWeatherAndPrices(state, forecastWeather);
  state.timeline = reforecastDemand(
    state,
    tickScale,
    previousDemandTick?.deferredResidential ??
      getTimeFromTimeline(state.date.minute, readOnlyState.timeline)
        ?.deferredResidentialStart ??
      [],
    previousDemandTick?.deferredCharging ??
      getTimeFromTimeline(state.date.minute, readOnlyState.timeline)
        ?.deferredChargingStart ??
      [],
    readOnlyState.timeline.length
      ? readOnlyState.timeline.reduce(
          (sum, tick) => sum + tick.demandByType.Transportation,
          0,
        ) / readOnlyState.timeline.length
      : 0,
    false,
  );
  const batteryCarry =
    previousDemandTick?.customerBatteryWh ??
    getTimeFromTimeline(state.date.minute, readOnlyState.timeline)
      ?.customerBatteryWhStart ??
    0;
  if (state.timeline[0] && batteryCarry > 0) {
    state.timeline[0].customerBatteryWhStart = batteryCarry;
    state.timeline[0].customerBatteryWh = batteryCarry;
  }
  state.timeline = reforecastSupply(state, {
    simulated: true,
    stepMinutes,
    observe,
    excludedAgreementId,
  });
  return state.timeline;
}

export function preRollOpeningSupply(state: GameType) {
  for (let i = 0; i < 4; i++) {
    updateSupplyFacilitiesFinances(
      state,
      state.timeline[0],
      state.timeline[0],
      { simulated: true, preRoll: true },
    );
  }
}

/** Setup is over: settle the finished fleet as initGame settles an inherited one. */
export function openStartingGrid(state: GameType) {
  // While the flag is still set, the pre-roll leaves cash, customers and stored energy alone.
  preRollOpeningSupply(state);
  delete state.multiplayer!.buildingStartingGrid;
  state.timeline = reforecastSupply(state);
  state.fuelCostSnapshot = currentFuelCosts(state);
}
