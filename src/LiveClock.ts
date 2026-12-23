import type { Middleware, MiddlewareAPI } from "@reduxjs/toolkit";
import type { RunEffectDispatch } from "./RunEndEffects";
import { facilityCompletionsSince } from "./engine/Notices";
import { sellFacility, setSpeed, tick } from "./reducers/Game";
import {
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
import { TICK_MS } from "./Constants";
import type { AppStateType, SpeedType } from "./Types";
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
    const receipt: LiveTickReceipt = {
      steps: clock.steps(game.speed),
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
            actionPlacement: "view",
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
              actionPlacement: "view",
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
              actionPlacement: "view",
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
