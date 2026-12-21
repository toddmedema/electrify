import { legacyMonthOffset } from "../helpers/LegacyCampaign";
import {
  BLACKOUT_OVER_TOAST,
  BLACKOUT_TOAST_PREFIX,
  observeFastForwardBlackout,
} from "../helpers/BlackoutToast";
import { desktopSimulationHooks } from "../achievements/SimulationHooks";
import { MonthEndVerdict } from "../helpers/ObjectiveRules";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import cloneDeep from "lodash.clonedeep";
import { current, isDraft } from "@reduxjs/toolkit";
import {
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
} from "../helpers/DateTime";
import { formatWatts, formatWattHours } from "../helpers/Format";
import {
  GAME_TO_REAL_YEARS,
  TICK_MINUTES,
  TICKS_PER_HOUR,
  TICKS_PER_MONTH,
  YEARS_PER_TICK,
} from "../Constants";
import { copyCommitmentMetadata } from "../helpers/Commitment";
import { getScenario, getTutorialStep } from "../data/Scenarios";
import { GameType, PeerPlan, PeerSettlement, isStorage } from "../Types";
import {
  copyUtilityExpansionForDispatch,
  type CompletedMonthObserver,
  type TickOptions,
} from "./WorkingState";
import { completeRetrofits } from "./Conversions";
import { recordWildfireDamage, logWeatherRepairsCompleted } from "./Hazards";
import { supplyFacilitiesFinancesPhases } from "./Dispatch";
import { reforecastSupply } from "./Forecast";
import { logGameEvent, blackoutLength } from "./Notices";
import { closeMonth } from "./MonthClose";

/**
 * Give a live tick private mutable outputs while keeping large read-only inputs plain.
 * Only the frame being settled is written, preserving untouched chart rows.
 */
export function tickWorkingState(state: GameType): GameType {
  return {
    ...state,
    timeline: [...state.timeline],
    facilities: state.facilities.map((facility) => {
      const copy = {
        ...facility,
        ...(facility.expansionInProgress && {
          expansionInProgress: {
            ...facility.expansionInProgress,
            ...(facility.expansionInProgress.loan && {
              loan: { ...facility.expansionInProgress.loan },
            }),
          },
        }),
        ...(facility.expansionLoans && {
          expansionLoans: facility.expansionLoans.map((loan) => ({ ...loan })),
        }),
      };
      if (!isStorage(copy) && copy.repowerLoan)
        copy.repowerLoan = { ...copy.repowerLoan };
      return copy;
    }),
    ...(state.transmission && {
      transmission:
        state.transmission.lines.length || state.utilityExpansion
          ? {
              ...state.transmission,
              ...(state.transmission.agreementAccounts !== undefined && {
                agreementAccounts: cloneDeep(
                  state.transmission.agreementAccounts,
                ),
              }),
              lines: state.transmission.lines.map((line) => ({
                ...line,
              })),
            }
          : state.transmission,
    }),
    eventLog: [...state.eventLog],
    reportedEventKeys: [...state.reportedEventKeys],
    utilityExpansion: copyUtilityExpansionForDispatch(state.utilityExpansion),
    ...(state.campaign && {
      campaign: {
        ...state.campaign,
        completedTerms: [...state.campaign.completedTerms],
      },
    }),
    commissionedHydroSiteIds: [...state.commissionedHydroSiteIds],
    ...(state.blackout && { blackout: { ...state.blackout } }),
    ...(state.tutorialIntertieStress && {
      tutorialIntertieStress: { ...state.tutorialIntertieStress },
    }),
  };
}

/** Isolate each frame just before it is settled, including frames after a batch rolls over. */
function completedMonthCount(state: GameType): number {
  const latest = state.monthlyHistory[0];
  return Math.max(
    legacyMonthOffset(state),
    (state.objectiveProgress?.completedMonths ?? 0) + legacyMonthOffset(state),
    latest ? (latest.year - state.startingYear) * 12 + latest.month : 0,
  );
}

export function tickWorkingStateStep(
  state: GameType,
  onCompletedMonth?: CompletedMonthObserver,
  options?: TickOptions,
) {
  const minute = state.date.minute + TICK_MINUTES;
  const frame = getTimeFromTimeline(minute, state.timeline);
  if (frame) {
    const copy = { ...frame };
    copyCommitmentMetadata(frame, copy);
    state.timeline[state.timeline.indexOf(frame)] = copy;
  }
  if (completedMonthCount(state) < Math.floor(minute / MINUTES_PER_MONTH)) {
    state.monthlyHistory = [...state.monthlyHistory];
    if (state.policies) state.policies = cloneDeep(state.policies);
    state.worldEvents = {
      ...state.worldEvents,
      active: [...state.worldEvents.active],
      occurrences: [...state.worldEvents.occurrences],
      checkedKeys: [...state.worldEvents.checkedKeys],
    };
  }
  return tickState(state, onCompletedMonth, options);
}

export function adoptTickWorkingState(
  draft: GameType,
  snapshot: GameType,
  working: GameType,
) {
  // An ordinary tick does not change these append-only records. Keep their references stable
  // for selectors and mounted event/history panes, just as Immer's original path did.
  if (
    working.eventLog.length === snapshot.eventLog.length &&
    working.eventLog[0] === snapshot.eventLog[0]
  )
    working.eventLog = snapshot.eventLog;
  if (working.reportedEventKeys.length === snapshot.reportedEventKeys.length)
    working.reportedEventKeys = snapshot.reportedEventKeys;
  if (
    working.commissionedHydroSiteIds.length ===
    snapshot.commissionedHydroSiteIds.length
  )
    working.commissionedHydroSiteIds = snapshot.commissionedHydroSiteIds;
  // A pending choice can pause immediately before a rollover. No monthly inputs changed then.
  if (working.monthlyHistory.length === snapshot.monthlyHistory.length) {
    working.monthlyHistory = snapshot.monthlyHistory;
    if (working.date.minute === snapshot.date.minute)
      working.worldEvents = snapshot.worldEvents;
    if (
      snapshot.policies &&
      working.customerMarketSize === snapshot.customerMarketSize
    )
      working.policies = snapshot.policies;
  }
  if (snapshot.blackout && !working.blackout) delete draft.blackout;
  // Compare against the plain snapshot so unchanged fields never enter Immer's set trap.
  function publish<K extends keyof GameType>(key: K) {
    const value = working[key];
    if (
      !Object.is(value, snapshot[key]) ||
      (value === undefined && !Object.hasOwn(snapshot, key))
    )
      draft[key] = value;
  }
  (Object.keys(working) as (keyof GameType)[]).forEach(publish);
}

// Ticks the state forward in place
// Exported so the headless simulator (src/testing/Simulator.tsx) can drive the sim
// without the wall-clock timers that the `tick` action uses.
export function tickState(
  state: GameType,
  onCompletedMonth?: CompletedMonthObserver,
  options?: TickOptions,
) {
  const phases = tickStatePhases(state, onCompletedMonth, options);
  let step = phases.next();
  while (!step.done) step = phases.next();
  return step.value;
}

/** Plan every grid before resuming any grid's settlement. */
export function* tickStatePhases(
  state: GameType,
  onCompletedMonth?: CompletedMonthObserver,
  options?: TickOptions,
): Generator<
  PeerPlan,
  MonthEndVerdict | undefined,
  PeerSettlement | undefined
> {
  const live = options?.live;
  let verdict: MonthEndVerdict | undefined;
  if (isDraft(state)) {
    const snapshot = current(state);
    const working = tickWorkingState(snapshot);
    verdict = tickWorkingStateStep(working, onCompletedMonth, options);
    adoptTickWorkingState(state, snapshot, working);
    return verdict;
  }
  if (
    state.tutorialIntertieStress?.active &&
    getTutorialStep(state)?.phase !== "INTERTIE_STRESS_SUPPLY"
  ) {
    state.speed = "PAUSED";
    return;
  }
  if (state.campaign?.pendingHandover) {
    state.speed = "PAUSED";
    return;
  }
  const speedBeforeTick = state.speed;
  const stressWasActive = !!state.tutorialIntertieStress?.active;
  if (pendingScenarioChoice(state)) {
    state.scenarioChoicePause ??= speedBeforeTick;
    state.speed = "PAUSED";
    return;
  }
  state.date = getDateFromMinute(
    state.date.minute + TICK_MINUTES,
    state.startingYear,
  );
  const repowerEmissions = completeRetrofits(state, { live });
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  const prev = getTimeFromTimeline(
    state.date.minute - TICK_MINUTES,
    state.timeline,
  );
  if (now && prev) {
    // Contact is planned before live construction settles on this same tick.
    const fireHit = recordWildfireDamage(state, YEARS_PER_TICK);
    yield* supplyFacilitiesFinancesPhases(state, prev, now, {
      simulated: false,
      settleAgreementAccounts: true,
      settlementEndMinute: state.date.minute,
      repowerEmissions,
      realSettlement: true,
      companyName: options?.companyName,
      live,
    });
    const rollingOver = completedMonthCount(state) < state.date.monthsElapsed;
    desktopSimulationHooks()?.tick(state, now);
    logWeatherRepairsCompleted(state);
    if (fireHit)
      state.timeline = reforecastSupply(state, {
        simulated: true,
        preserveCurrentFrame: true,
      });

    const exercise = state.tutorialIntertieStress;
    if (exercise?.active) {
      exercise.suppliedTicks =
        now.supplyW >= now.demandW ? exercise.suppliedTicks + 1 : 0;
      if (exercise.suppliedTicks >= TICKS_PER_MONTH) {
        exercise.active = false;
        exercise.completed = true;
        state.speed = "PAUSED";
      }
    }
    // The pulsing top bar only tells a player who is looking at it, and by default they're
    // looking at Finances or Forecasts. Fire on the edges only, never per tick.
    // Edge-detected against the slice, so a sustained blackout announces itself once rather than
    // four times an hour of game time, and a resumed save picks up the one it was taken during
    const shortfallW = now.demandW - now.supplyW;
    const inBlackout = shortfallW > 0;
    const wasInBlackout = state.blackout !== undefined;
    if (inBlackout) {
      if (!state.blackout) {
        state.blackout = { startMinute: state.date.minute, unservedWh: 0 };
        logGameEvent(
          state,
          "BLACKOUT",
          `Blackout: ${formatWatts(shortfallW)} short.`,
        );
      }
      // What the lights being out is actually costing, in the same units the score is docked in.
      // Accumulated per tick rather than worked out at the end, since the gap moves the whole
      // time the blackout lasts
      state.blackout.unservedWh +=
        (shortfallW / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS;
    } else if (state.blackout) {
      // The toast that says this vanishes in four seconds and the pulsing bar stops the moment
      // it's over, so without this a player who was looking elsewhere never learns what it cost
      logGameEvent(
        state,
        "BLACKOUT_OVER",
        `Blackout ended after ${blackoutLength(state.date.minute - state.blackout.startMinute)}. The grid could not supply ${formatWattHours(state.blackout.unservedWh)} of electricity demand.`,
      );
      delete state.blackout;
    }
    if (
      !state.multiplayer &&
      live &&
      !observeFastForwardBlackout(live.blackouts, shortfallW, wasInBlackout) &&
      inBlackout !== wasInBlackout
    ) {
      const retainsCustomers = getScenario(
        state.scenarioId,
        state.customScenario,
      )?.retainCustomersDuringShortages;
      const message = inBlackout
        ? `${BLACKOUT_TOAST_PREFIX} ${formatWatts(shortfallW)} short.${retainsCustomers ? " Blackouts reduce your score." : ""}`
        : BLACKOUT_OVER_TOAST;
      live.notices?.push({
        kind: "blackout",
        message,
        minute: state.date.minute,
        inBlackout,
      });
    }

    if (rollingOver) {
      verdict = closeMonth(state, now, onCompletedMonth, options);
      if (state.multiplayer) return verdict;
    }
  }

  if (stressWasActive && state.tutorialIntertieStress?.completed)
    state.timeline = reforecastSupply(state, { simulated: true });

  // A choice that came due during this tick pauses the clock before the next one
  if (pendingScenarioChoice(state)) {
    state.scenarioChoicePause ??= speedBeforeTick;
    state.speed = "PAUSED";
  }
  return verdict;
}
