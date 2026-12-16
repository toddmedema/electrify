import { createAction, createSlice, PayloadAction } from "@reduxjs/toolkit";
import {
  DialogType,
  SnackbarType,
  UIType,
  VictoryType,
  EvidenceTargetType,
  EvidenceRequestType,
  FastForwardBlackoutSummary,
  MapFocusTarget,
  PresentedSnackbar,
} from "../Types";
import {
  launchRun,
  quit,
  start,
  resume,
  loaded,
  multiplayerSnapshot,
} from "./GameActions";
import {
  manualHelpOpen,
  manualHelpClose,
  dialogOpen,
  dialogClose,
  snackbarOpen,
  victoryOpen,
  victoryClose,
} from "./GameActions";
import type { FeedbackContext } from "../Feedback";
import { navigate, navigateBack } from "./Card";

// Re-evaluate layout-dependent tutorial gates even while the simulation is paused.
export const layoutChanged = createAction("ui/layoutChanged");

export const initialUI: UIType = {
  dialog: {
    title: "",
    message: "",
    open: false,
  },
  snackbar: {
    message: "",
    open: false,
    timeout: 3500,
  },
  victory: null,
  selectedFacilityId: null,
  facilityDragActive: false,
};

// One active notice plus five waiting notices. The host only shows two waiting edges.
const MAX_NOTICES = 6;
export const EVENT_PAUSE_GROUP = "event-pause";
export const BANKRUPTCY_NOTICE_GROUP = "bankruptcy";

export function selectBankruptcyNotice({ snackbar, snackbarQueue }: UIType) {
  return snackbar.open && snackbar.group === BANKRUPTCY_NOTICE_GROUP
    ? snackbar
    : snackbarQueue?.find(({ group }) => group === BANKRUPTCY_NOTICE_GROUP);
}

function snackbarPriority(notice: SnackbarType): number {
  if (notice.overModal) return 0;
  if (notice.group === BANKRUPTCY_NOTICE_GROUP) return 1;
  if (notice.keepsSlot) return 2;
  return notice.routine ? 4 : 3;
}

function snackbarStack(state: UIType): PresentedSnackbar[] {
  return [
    ...(state.snackbar.open ? [state.snackbar] : []),
    ...(state.snackbarQueue ?? []),
  ];
}

function setSnackbarStack(state: UIType, notices: PresentedSnackbar[]) {
  state.snackbar = notices[0] ?? initialUI.snackbar;
  if (notices.length > 1) state.snackbarQueue = notices.slice(1);
  else delete state.snackbarQueue;
}

export const uiSlice = createSlice({
  name: "ui",
  initialState: initialUI,
  reducers: {
    feedbackOpen: (state, action: PayloadAction<FeedbackContext>) => {
      state.feedback = action.payload;
    },
    feedbackClose: (state) => {
      delete state.feedback;
    },
    // Highlight the new row without expanding it: its controls are rarely the next decision
    facilityPurchased: (state, action: PayloadAction<number>) => {
      state.arrivingFacilityId = action.payload;
    },
    acknowledgeFacilityArrival: (state, action: PayloadAction<number>) => {
      if (state.arrivingFacilityId === action.payload) {
        delete state.arrivingFacilityId;
      }
    },
    setPlanningMonth: (state, action: PayloadAction<number | undefined>) => {
      if (state.planningMonth !== action.payload) {
        state.planningRevision = (state.planningRevision ?? 0) + 1;
        delete state.advanceMonth;
        delete state.completedAdvance;
        delete state.planningComparison;
      }
      state.planningMonth = action.payload;
    },
    setPlanningComparison: (
      state,
      action: PayloadAction<UIType["planningComparison"]>,
    ) => {
      if (!action.payload || action.payload.month === state.planningMonth)
        state.planningComparison = action.payload;
    },
    advanceThroughMonth: (state, action: PayloadAction<number>) => {
      if (state.planningMonth === action.payload)
        state.advanceMonth = action.payload;
    },
    completeMonthAdvance: (state, action: PayloadAction<number>) => {
      if (state.advanceMonth === action.payload) {
        delete state.advanceMonth;
        state.completedAdvance = action.payload;
      }
    },
    cancelMonthAdvance: (state) => {
      delete state.advanceMonth;
      delete state.completedAdvance;
    },
    requestEvidence: (state, action: PayloadAction<EvidenceTargetType>) => {
      const id = (state.evidenceSequence ?? 0) + 1;
      state.evidenceSequence = id;
      state.evidenceRequest = {
        id,
        runId: state.evidenceRunId ?? 0,
        target: action.payload,
      };
    },
    acknowledgeEvidence: (
      state,
      action: PayloadAction<Pick<EvidenceRequestType, "id" | "runId">>,
    ) => {
      if (
        state.evidenceRequest?.id === action.payload.id &&
        state.evidenceRequest.runId === action.payload.runId
      ) {
        delete state.evidenceRequest;
      }
    },
    viewForecastingOpening: (state, action: PayloadAction<number>) => {
      state.forecastingOpeningViewed = action.payload;
    },
    setMapFocus: (state, action: PayloadAction<MapFocusTarget | undefined>) => {
      if (action.payload) state.mapFocus = action.payload;
      else delete state.mapFocus;
    },
    insightsChartExpanded: (
      state,
      action: PayloadAction<string | undefined>,
    ) => {
      if (action.payload) state.insightsChartExpanded = action.payload;
      else delete state.insightsChartExpanded;
    },
    delta: (state, action: PayloadAction<Partial<UIType>>) => {
      const next = { ...state, ...action.payload };
      if (!state.coop && next.coop)
        next.soloPreviewDifficulty = state.previewDifficulty;
      if (state.coop && !next.coop) {
        next.previewDifficulty = state.soloPreviewDifficulty;
        delete next.soloPreviewDifficulty;
      }
      return next;
    },
    showFastForwardBlackouts: (
      state,
      action: PayloadAction<FastForwardBlackoutSummary>,
    ) => {
      state.fastForwardBlackouts = action.payload;
    },
    showFacilityCompletionPause: (
      state,
      action: PayloadAction<NonNullable<UIType["facilityCompletionPause"]>>,
    ) => {
      const previous = state.facilityCompletionPause;
      const incoming = action.payload;
      state.facilityCompletionPause =
        previous?.holdsClock === false && incoming.holdsClock === false
          ? {
              ...incoming,
              facilityIds: [
                ...new Set([...previous.facilityIds, ...incoming.facilityIds]),
              ],
            }
          : incoming;
    },
    dismissFacilityCompletionPause: (state) => {
      delete state.facilityCompletionPause;
    },
    snackbarClose: (state, action: PayloadAction<number | undefined>) => {
      if (action.payload !== undefined && state.snackbar.id !== action.payload)
        return;
      setSnackbarStack(state, state.snackbarQueue ?? []);
    },
    snackbarDismiss: (state, action: PayloadAction<number>) => {
      const stack = snackbarStack(state);
      const remaining = stack.filter((notice) => notice.id !== action.payload);
      if (remaining.length !== stack.length) setSnackbarStack(state, remaining);
    },
    snackbarDiscardGroup: (state, action: PayloadAction<string>) => {
      const stack = snackbarStack(state);
      const remaining = stack.filter(
        (notice) => notice.group !== action.payload,
      );
      if (remaining.length !== stack.length) setSnackbarStack(state, remaining);
    },
    // Null deselects. Clicking the row that's already selected sends null rather than its own id,
    // so the pane doesn't need a second action to close itself
    selectFacility: (state, action: PayloadAction<number | null>) => {
      state.selectedFacilityId = action.payload;
    },
    setFacilityDragActive: (state, action: PayloadAction<boolean>) => {
      state.facilityDragActive = action.payload;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(multiplayerSnapshot, (state, action) => {
      if (!action.meta.replacesNoticeScope) return;
      setSnackbarStack(state, []);
      delete state.evidenceRequest;
      delete state.mapFocus;
      delete state.planningMonth;
      delete state.advanceMonth;
      delete state.completedAdvance;
      delete state.planningComparison;
      state.evidenceRunId = (state.evidenceRunId ?? 0) + 1;
    });
    builder.addCase(manualHelpOpen, (state, action: PayloadAction<string>) => {
      state.manualHelpEntry = action.payload;
    });
    builder.addCase(manualHelpClose, (state) => {
      delete state.manualHelpEntry;
    });
    builder.addCase(
      snackbarOpen,
      (state, action: PayloadAction<string | SnackbarType>) => {
        const notice =
          typeof action.payload === "string"
            ? {
                message: action.payload,
                open: true,
                timeout: initialUI.snackbar.timeout,
              }
            : action.payload;
        if (
          !notice.message ||
          (notice.runId !== undefined &&
            notice.runId !== (state.evidenceRunId ?? 0))
        )
          return;

        // Ungrouped feedback has always described the latest outcome. A dialog's own
        // feedback has a separate slot so copying there never replaces a deferred notice.
        const group =
          notice.group ?? (notice.overModal ? "dialog-feedback" : "feedback");
        const stack = snackbarStack(state);
        const existing = stack.findIndex((queued) => queued.group === group);
        const id = (state.snackbarSequence ?? 0) + 1;
        const next: PresentedSnackbar = {
          ...notice,
          open: true,
          timeout:
            notice.timeout === null
              ? null
              : notice.timeout || initialUI.snackbar.timeout,
          group,
          id,
        };
        if (existing >= 0) stack[existing] = next;
        else stack.push(next);
        // Stable sort preserves the front and arrival order among notices of equal priority.
        stack.sort((a, b) => snackbarPriority(a) - snackbarPriority(b));
        const visible = stack.slice(0, MAX_NOTICES);
        if (!visible.includes(next)) return;
        state.snackbarSequence = id;
        setSnackbarStack(state, visible);
      },
    );
    builder.addCase(dialogOpen, (state, action: PayloadAction<DialogType>) => {
      state.dialog = { ...action.payload };
    });
    builder.addCase(dialogClose, (state) => {
      state.dialog = { ...initialUI.dialog };
    });
    builder.addCase(
      victoryOpen,
      (state, action: PayloadAction<VictoryType>) => {
        state.victory = { ...action.payload };
      },
    );
    builder.addCase(victoryClose, (state) => {
      state.victory = null;
    });
    builder.addCase(quit, (state, action) => {
      if (action.payload?.continueMusic) {
        state.musicContinuation = {
          runId: state.musicContinuation?.runId ?? state.evidenceRunId ?? 0,
          pending: true,
        };
      } else {
        delete state.musicContinuation;
      }
      delete state.feedback;
      delete state.facilityCompletionPause;
      delete state.fastForwardBlackouts;
      delete state.dataCenterGuideRequested;
      delete state.arrivingFacilityId;
      setSnackbarStack(state, []);
      state.dialog = { ...initialUI.dialog };
      state.victory = null;
      delete state.manualHelpEntry;
      delete state.tutorialReview;
      delete state.forecastingOpeningViewed;
      state.selectedFacilityId = null;
      state.facilityDragActive = false;
      delete state.evidenceRequest;
      delete state.mapFocus;
      delete state.insightsViewport;
      delete state.insightsChartExpanded;
      delete state.planningMonth;
      delete state.advanceMonth;
      delete state.completedAdvance;
      delete state.planningComparison;
      state.evidenceRunId = (state.evidenceRunId ?? 0) + 1;
    });
    builder.addCase(loaded, (state) => {
      if (state.musicContinuation) state.musicContinuation.pending = false;
    });
    builder.addMatcher(
      (action) =>
        [start.type, resume.type, launchRun.type].includes(action.type),
      (state, action) => {
        delete state.dataCenterGuideRequested;
        if (!start.match(action)) delete state.musicContinuation;
      },
    );
    builder.addMatcher(
      (action) =>
        [
          start.type,
          resume.type,
          launchRun.type,
          loaded.type,
          "game/initGame",
        ].includes(action.type),
      (state) => {
        delete state.arrivingFacilityId;
        delete state.facilityCompletionPause;
        delete state.fastForwardBlackouts;
        // Leave app-level feedback (such as an audio warning) visible through loading.
        // Waiting notices and anything tied to the outgoing run or an action end here.
        const active = state.snackbar;
        setSnackbarStack(
          state,
          active.open &&
            active.runId === undefined &&
            !active.action &&
            !active.overModal &&
            !active.routine
            ? [active]
            : [],
        );
        delete state.tutorialReview;
        delete state.forecastingOpeningViewed;
        delete state.evidenceRequest;
        delete state.mapFocus;
        delete state.insightsViewport;
        delete state.insightsChartExpanded;
        delete state.planningMonth;
        delete state.advanceMonth;
        delete state.completedAdvance;
        delete state.planningComparison;
        state.evidenceRunId = (state.evidenceRunId ?? 0) + 1;
      },
    );
    builder.addMatcher(
      (action) => navigate.match(action) || navigateBack.match(action),
      (state, action) => {
        delete state.evidenceRequest;
        delete state.mapFocus;
        if (state.musicContinuation?.pending) {
          const destination =
            typeof action.payload === "string"
              ? action.payload
              : action.payload?.name;
          if (
            destination !== "NEW_GAME" &&
            destination !== "NEW_GAME_DETAILS" &&
            destination !== "LOADING"
          )
            delete state.musicContinuation;
        }
      },
    );
  },
});

export {
  manualHelpOpen,
  manualHelpClose,
  dialogOpen,
  dialogClose,
  snackbarOpen,
  victoryOpen,
  victoryClose,
} from "./GameActions";
export const {
  feedbackOpen,
  feedbackClose,
  facilityPurchased,
  acknowledgeFacilityArrival,
  setPlanningMonth,
  setPlanningComparison,
  advanceThroughMonth,
  cancelMonthAdvance,
  completeMonthAdvance,
  requestEvidence,
  acknowledgeEvidence,
  setMapFocus,
  viewForecastingOpening,
  insightsChartExpanded,
  delta,
  snackbarClose,
  snackbarDismiss,
  snackbarDiscardGroup,
  showFastForwardBlackouts,
  showFacilityCompletionPause,
  dismissFacilityCompletionPause,
  selectFacility,
  setFacilityDragActive,
} = uiSlice.actions;

/** A completion card holds the clock unless it only lists projects while play continues. */
export function constructionNoticeHoldsClock(
  notice: { holdsClock?: boolean } | undefined,
): boolean {
  return !!notice && notice.holdsClock !== false;
}

export default uiSlice.reducer;
