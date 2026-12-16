import type { Middleware, MiddlewareAPI } from "@reduxjs/toolkit";
import type { RunEffectDispatch } from "./RunEndEffects";
import {
  facilityCompletionsSince,
  sellFacility,
  setSpeed,
  tick,
} from "./reducers/Game";
import {
  advanceThroughMonth,
  cancelMonthAdvance,
  completeMonthAdvance,
  dismissFacilityCompletionPause,
  snackbarOpen,
  snackbarDiscardGroup,
  setMapFocus,
  EVENT_PAUSE_GROUP,
  selectBankruptcyNotice,
  showFacilityCompletionPause,
  showFastForwardBlackouts,
} from "./reducers/UI";
import { navigate } from "./reducers/Card";
import { pendingScenarioChoice } from "./helpers/ScenarioChoices";
import { forecastViewportBounds } from "./helpers/Projection";
import { legacyMonthOffset } from "./helpers/LegacyCampaign";
import { MINUTES_PER_MONTH } from "./helpers/DateTime";
import { getScenario } from "./data/Scenarios";
import { TICK_MINUTES, TICK_MS } from "./Constants";
import type { AppStateType, GameType, SpeedType } from "./Types";
import { captureLiveTick, type LiveTickReceipt } from "./LiveTick";
import { presentMonthEnd } from "./RunEndEffects";
import { constructionCompletionTitle } from "./helpers/BuildConsequences";
import { facilityDestination } from "./helpers/RegionalMap";
import { isSoloRegionalGame } from "./helpers/SoloMapVersion";
import { openEvidence } from "./helpers/Evidence";
import { selectTutorialActions } from "./reducers/Tutorial";
import {
  createBlackoutBatch,
  summarizeFastForwardBlackouts,
} from "./helpers/BlackoutToast";

/** Only the local solo clock may advance to a pinned calendar month. */
export function canAdvanceThroughMonth(game: GameType, month: number) {
  const scenario = getScenario(game.scenarioId, game.customScenario);
  const end = (scenario?.durationMonths ?? 0) + legacyMonthOffset(game);
  const close = (month + 1) * MINUTES_PER_MONTH;
  return (
    game.inGame &&
    !game.multiplayer &&
    !game.campaign?.pendingHandover &&
    Number.isSafeInteger(month) &&
    month >= game.date.monthsElapsed &&
    close <= forecastViewportBounds(game)[1] &&
    (game.date.monthsElapsed >= end || month < end) &&
    !scenario?.tutorialSteps &&
    !pendingScenarioChoice(game)
  );
}

// Snap compositor jitter within a quarter step; retain the remainder across frames.
const TICK_SNAP = 0.25;
const MAX_FRAME_GAP_MS = 1000;
const MIN_PRESENTATION_INTERVAL_MS = 1000 / 60;
const BLACKOUT_NOTICE_GROUP = "blackout-status";

function liveClock(api: MiddlewareAPI<RunEffectDispatch, AppStateType>) {
  let previous: number | undefined;
  let debt = 0;
  let cancel: (() => void) | undefined;

  const sync = () => {
    const { inGame, speed, multiplayer } = api.getState().game;
    if (!inGame || speed === "PAUSED" || multiplayer) {
      cancel?.();
      cancel = undefined;
      previous = undefined;
      debt = 0;
      return;
    }
    previous ??= performance.now();
    if (cancel) return;
    const onFrame = () => {
      cancel = undefined;
      const { speed: current } = api.getState().game;
      const elapsed = Math.max(0, performance.now() - (previous ?? 0));
      if (debt + elapsed >= TICK_MS[current] * (1 - TICK_SNAP))
        api.dispatch(tick());
      else sync();
    };
    if (typeof requestAnimationFrame === "function") {
      const frame = requestAnimationFrame(onFrame);
      cancel = () => cancelAnimationFrame(frame);
    } else {
      const timer = setTimeout(
        onFrame,
        Math.max(TICK_MS[speed], MIN_PRESENTATION_INTERVAL_MS),
      );
      cancel = () => clearTimeout(timer);
    }
  };
  function steps(speed: SpeedType): number {
    const now = performance.now();
    debt += Math.min(Math.max(0, now - (previous ?? now)), MAX_FRAME_GAP_MS);
    previous = now;
    const count = Math.floor(debt / TICK_MS[speed] + TICK_SNAP);
    debt -= count * TICK_MS[speed];
    return count;
  }
  return { steps, sync };
}
const isFastForward = (speed: SpeedType) =>
  speed === "FAST" || speed === "ULTRA";

/** A subscriber may replace the run between two notifications from one tick. */
function sameSoloRun(before: AppStateType, current: AppStateType): boolean {
  return (
    current.game.inGame &&
    !current.game.multiplayer &&
    current.ui.evidenceRunId === before.ui.evidenceRunId &&
    current.game.scenarioId === before.game.scenarioId &&
    current.game.seed === before.game.seed
  );
}

/** Commissioning pauses and blackout summaries both belong to the live solo clock. */
export const liveClockMiddleware: Middleware<
  object,
  AppStateType,
  RunEffectDispatch
> = (api) => {
  let groupingBlackouts = false;
  const clock = liveClock(api);

  return (next) => (action) => {
    if (!tick.match(action)) {
      const previous = api.getState();
      const starting = advanceThroughMonth.match(action);
      if (starting) {
        if (
          previous.ui.planningMonth !== action.payload ||
          !canAdvanceThroughMonth(previous.game, action.payload) ||
          selectBankruptcyNotice(previous.ui) ||
          previous.ui.victory ||
          previous.ui.dialog.open
        )
          return action;
        // Only a deliberate resume may restart an interrupted advance.
        next(setSpeed("FAST"));
      }
      if (
        !starting &&
        previous.ui.advanceMonth !== undefined &&
        previous.game.speed === "PAUSED" &&
        setSpeed.match(action) &&
        action.payload !== "PAUSED"
      )
        return action;
      if (
        setSpeed.match(action) &&
        action.payload !== "PAUSED" &&
        selectBankruptcyNotice(api.getState().ui)
      )
        return action;
      const beforeSale = sellFacility.match(action)
        ? api.getState().game.facilities
        : undefined;
      const result = next(action);
      const { game, ui } = api.getState();
      if (
        !starting &&
        previous.ui.advanceMonth !== undefined &&
        sameSoloRun(previous, api.getState()) &&
        game.speed !== "PAUSED" &&
        (previous.game.speed === "PAUSED" || ui.advanceMonth === undefined)
      ) {
        api.dispatch(setSpeed("PAUSED"));
        return result;
      }
      if (
        !game.multiplayer &&
        game.speed !== "PAUSED" &&
        selectBankruptcyNotice(ui)
      ) {
        api.dispatch(setSpeed("PAUSED"));
        return result;
      }
      clock.sync();
      if (!isFastForward(game.speed)) groupingBlackouts = false;
      const completion = ui.facilityCompletionPause;
      const soldLastProject =
        !!beforeSale &&
        beforeSale !== game.facilities &&
        !!completion &&
        !game.facilities.some(({ id }) => completion.facilityIds.includes(id));
      // A project list that does not hold the clock stays up while play continues.
      if (
        completion &&
        ((completion.holdsClock !== false && game.speed !== "PAUSED") ||
          soldLastProject)
      )
        api.dispatch(dismissFacilityCompletionPause());
      if (game.speed !== "PAUSED") {
        if (
          ui.snackbar.group === EVENT_PAUSE_GROUP ||
          ui.snackbarQueue?.some(({ group }) => group === EVENT_PAUSE_GROUP)
        )
          api.dispatch(snackbarDiscardGroup(EVENT_PAUSE_GROUP));
      }
      return result;
    }
    const before = api.getState();
    const { game, settings } = before;
    if (!game.inGame || game.multiplayer || game.speed === "PAUSED")
      return next(action);

    const continuingGroup = groupingBlackouts;
    const batch = isFastForward(game.speed)
      ? createBlackoutBatch(
          continuingGroup && before.ui.fastForwardBlackouts?.ongoing,
        )
      : undefined;
    // Bound catch-up before dispatch. The reducer can still stop sooner for
    // commissioning, critical events, choices and terminal verdicts.
    const target = before.ui.advanceMonth;
    const close =
      target === undefined ? Infinity : (target + 1) * MINUTES_PER_MONTH;
    const remaining = Math.max(0, (close - game.date.minute) / TICK_MINUTES);
    const receipt: LiveTickReceipt = {
      steps: Math.min(remaining, clock.steps(game.speed)),
      notices: [],
      blackouts: batch,
    };
    const liveTick = tick(
      settings.autoPauseOnFacilityCompletion === false ? action.payload : true,
    );
    const result = next(captureLiveTick(liveTick, receipt));
    clock.sync();
    const after = api.getState();
    if (!sameSoloRun(before, after)) {
      groupingBlackouts = false;
      return result;
    }

    if (
      target !== undefined &&
      after.ui.advanceMonth === target &&
      (after.game.date.minute >= close ||
        (receipt.verdict && receipt.verdict.outcome !== "inProgress"))
    ) {
      // A pause from the reducer belongs to the event, choice or construction
      // notice. Keep Results accessible without opening over that interruption.
      const quiet =
        after.game.speed !== "PAUSED" &&
        after.game.date.minute >= close &&
        (!receipt.verdict || receipt.verdict.outcome === "inProgress") &&
        !receipt.notices?.some(
          (n) => n.kind === "construction" || n.kind === "upgrade",
        );
      api.dispatch(quiet ? completeMonthAdvance(target) : cancelMonthAdvance());
      if (!sameSoloRun(before, api.getState())) return result;
    }
    const previous = after.ui.fastForwardBlackouts;
    const settledBatch = batch && after.game.date.minute !== game.date.minute;
    const summary = settledBatch
      ? summarizeFastForwardBlackouts(
          continuingGroup ? previous : undefined,
          batch,
        )
      : undefined;
    if (settledBatch) {
      // A quiet tick can keep the burst alive, but doesn't open a new notice.
      groupingBlackouts = !!summary && isFastForward(after.game.speed);
    }
    if (summary && summary !== previous) {
      if (
        after.ui.snackbar.group === BLACKOUT_NOTICE_GROUP ||
        after.ui.snackbarQueue?.some(
          ({ group }) => group === BLACKOUT_NOTICE_GROUP,
        )
      )
        api.dispatch(snackbarDiscardGroup(BLACKOUT_NOTICE_GROUP));
      if (!sameSoloRun(before, api.getState())) return result;
      api.dispatch(showFastForwardBlackouts(summary));
      const state = api.getState();
      const tools = selectTutorialActions(state);
      if (
        !continuingGroup &&
        sameSoloRun(before, state) &&
        (!tools || tools.includes("EVENTS"))
      ) {
        api.dispatch(
          snackbarOpen({
            open: true,
            message: "Blackouts during fast-forward",
            runId: before.ui.evidenceRunId ?? 0,
            timeout: 6000,
            actionLabel: "View blackouts",
            group: "fast-forward-blackout-history",
            routine: true,
            action: () => {
              if (!sameSoloRun(before, api.getState())) return;
              api.dispatch(
                openEvidence({ card: "EVENTS", history: "BLACKOUTS" }),
              );
            },
          }),
        );
      }
    } else if (
      !summary &&
      previous?.ongoing &&
      game.blackout &&
      !after.game.blackout
    ) {
      api.dispatch(showFastForwardBlackouts({ ...previous, ongoing: false }));
    }

    const notices = receipt.notices ?? [];
    const completionIdsByMinute =
      settings.autoPauseOnFacilityCompletion === false && notices.length > 1
        ? new Map<number, number[]>()
        : undefined;
    if (completionIdsByMinute) {
      for (const notice of notices) {
        if (notice.kind !== "construction") continue;
        const ids = completionIdsByMinute.get(notice.minute);
        if (ids) ids.push(notice.facilityId);
        else completionIdsByMinute.set(notice.minute, [notice.facilityId]);
      }
    }
    if (
      settings.autoPauseOnFacilityCompletion !== false &&
      after.game.eventLog !== game.eventLog &&
      sameSoloRun(before, api.getState())
    ) {
      const facilityIds = facilityCompletionsSince(
        after.game.eventLog,
        game.eventLog[0]?.id ?? 0,
      );
      if (facilityIds.length)
        api.dispatch(
          showFacilityCompletionPause({
            facilityIds,
            minute: after.game.date.minute,
            resumeSpeed: game.speed,
          }),
        );
    } else if (
      completionIdsByMinute?.size &&
      sameSoloRun(before, api.getState())
    ) {
      // A catch-up frame may settle multiple ticks. Only projects from the same tick form a group.
      const groups = [...completionIdsByMinute].filter(
        ([, ids]) => ids.length > 1,
      );
      const latest = groups.at(-1);
      if (latest)
        api.dispatch(
          showFacilityCompletionPause({
            facilityIds: groups.flatMap(([, ids]) => ids),
            minute: latest[0],
            resumeSpeed: game.speed,
            holdsClock: false,
          }),
        );
    }
    for (const notice of notices) {
      if (
        notice.kind === "construction" &&
        (completionIdsByMinute?.get(notice.minute)?.length ?? 0) > 1
      )
        continue;
      setTimeout(() => {
        const state = api.getState();
        if (!sameSoloRun(before, state)) return;
        const { game: current, ui } = state;
        const listed = ui.facilityCompletionPause;
        if (
          notice.kind === "construction" &&
          listed?.minute === notice.minute &&
          listed.facilityIds.includes(notice.facilityId)
        )
          return;
        if (notice.kind === "blackout") {
          if (
            current.date.minute < notice.minute ||
            !!current.blackout !== notice.inBlackout
          )
            return;
          const eventId = current.eventLog.find(
            ({ kind }) =>
              kind === (notice.inBlackout ? "BLACKOUT" : "BLACKOUT_OVER"),
          )?.id;
          api.dispatch(
            snackbarOpen({
              message: notice.message,
              open: true,
              timeout: 4000,
              runId: before.ui.evidenceRunId ?? 0,
              group: BLACKOUT_NOTICE_GROUP,
              routine: true,
              actionLabel: "View blackouts",
              action: () =>
                api.dispatch(
                  openEvidence({
                    card: "EVENTS",
                    history: "BLACKOUTS",
                    eventId,
                  }),
                ),
            }),
          );
        } else {
          const facility = current.facilities.find(
            ({ id }) => id === notice.facilityId,
          );
          if (!facility) return;
          const destination = facilityDestination(
            isSoloRegionalGame(current),
            facility,
            current.startingMonth,
          );
          api.dispatch(
            snackbarOpen({
              open: true,
              message:
                notice.kind === "construction"
                  ? constructionCompletionTitle(facility.name)
                  : notice.message,
              timeout: 0,
              runId: before.ui.evidenceRunId ?? 0,
              group:
                notice.kind === "construction"
                  ? `commissioning:${notice.facilityId}`
                  : `upgrade:${notice.facilityId}`,
              routine: true,
              actionLabel:
                destination === "FLEET" ? "Show in Fleet" : "Show on map",
              action: () => {
                const { card, game } = api.getState();
                if (!game.facilities.some(({ id }) => id === notice.facilityId))
                  return;
                if (destination === "FLEET") {
                  api.dispatch(
                    openEvidence({
                      card: "FACILITIES",
                      facilityId: facility.id,
                    }),
                  );
                  return;
                }
                if (card.name !== "FACILITIES")
                  api.dispatch(navigate("FACILITIES"));
                api.dispatch(
                  setMapFocus({ flashFacilityId: notice.facilityId }),
                );
              },
            }),
          );
        }
      }, 0);
    }
    if (receipt.verdict && sameSoloRun(before, api.getState()))
      presentMonthEnd(api, after.game, receipt.verdict);
    return result;
  };
};
