import * as React from "react";
import {
  AppThunk,
  RootState,
  useAppDispatch,
  useAppSelector,
} from "../../Store";
import { NAV_CARDS } from "../../Constants";
import { getTimeFromTimeline, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { openEvidence } from "../../helpers/Evidence";
import { currentCash, currentTick } from "../../helpers/GameSelectors";
import {
  LOW_CASH_THRESHOLD,
  lowCashRateQuote,
} from "../../helpers/LowCashRate";
import { currencyForLocation } from "../../helpers/Currency";
import { formatNumber, formatDecimalNumber } from "../../helpers/Format";
import { pendingScenarioChoice } from "../../helpers/ScenarioChoices";
import {
  delta,
  forecastMonthClosingCashAtCustomerRate,
} from "../../reducers/Game";
import { selectTutorialActions } from "../../reducers/Tutorial";
import {
  dialogClose,
  dialogOpen,
  snackbarClose,
  snackbarDiscardGroup,
  snackbarOpen,
} from "../../reducers/UI";
import { GameType } from "../../Types";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";

function selectWarningGame({ game, ui, user, card }: RootState) {
  const cash = currentTick(game)?.cash;
  if (
    !game.inGame ||
    cash === undefined ||
    cash >= LOW_CASH_THRESHOLD ||
    game.lowCashWarningMonth === game.date.monthsElapsed ||
    (!NAV_CARDS.includes(card.name) && !card.name.startsWith("BUILD_")) ||
    ui.dialog.open ||
    ui.victory ||
    ui.feedback ||
    ui.manualHelpEntry ||
    ui.dataCenterGuideRequested ||
    user.needsDisplayName
  )
    return undefined;

  return game;
}

type SolventForecast = {
  month: number;
  rate: number;
  timeline: GameType["timeline"];
  closingCash: number;
};
type WarningSession = {
  runId: number;
  hintedMonth?: number;
  forecast?: SolventForecast;
};
const CASH_BUFFER_NOTICE = "cash-buffer";
const sessions = new WeakMap<() => RootState, WarningSession>();

function selectCashBufferGame({ game, ui }: RootState) {
  if (
    ui.snackbar.group === CASH_BUFFER_NOTICE ||
    ui.snackbarQueue?.some((notice) => notice.group === CASH_BUFFER_NOTICE)
  )
    return game;
}

function reusableForecast(previous: SolventForecast, game: GameType) {
  const month = game.date.monthsElapsed;
  const closesMinute = (month + 1) * MINUTES_PER_MONTH;
  if (
    previous.month !== month ||
    previous.rate !== game.dollarsPerkWh ||
    getTimeFromTimeline(closesMinute, previous.timeline) !==
      getTimeFromTimeline(closesMinute, game.timeline)
  )
    return false;

  // A normal tick settles one frame without replacing the remaining forecast. Recheck
  // if the balance has fallen far enough below that forecast to spend the closing buffer.
  const expected = getTimeFromTimeline(game.date.minute, previous.timeline);
  return expected && currentCash(game) + previous.closingCash >= expected.cash;
}

/** Reads the live store again after any other modal has finished closing. */
export const offerLowCashWarning =
  (afterModal = false): AppThunk =>
  (dispatch, getState) => {
    const state = getState();
    const game = selectWarningGame(state);
    if (!game || pendingScenarioChoice(game)) return;

    const runId = state.ui.evidenceRunId ?? 0;
    let session = sessions.get(getState);
    if (session?.runId !== runId) {
      session = { runId };
      sessions.set(getState, session);
    }
    const month = game.date.monthsElapsed;
    const previous = session.forecast;
    const reusable =
      !afterModal && previous && reusableForecast(previous, game);
    const projectedCash = reusable
      ? previous.closingCash
      : forecastMonthClosingCashAtCustomerRate(game, game.dollarsPerkWh);
    if (projectedCash >= 0) {
      if (!reusable) {
        session.forecast = {
          month,
          rate: game.dollarsPerkWh,
          timeline: game.timeline,
          closingCash: projectedCash,
        };
      }
      // The opening campaign utility can operate comfortably with a much smaller balance.
      if (
        game.campaign ||
        session.hintedMonth === month ||
        state.ui.snackbar.open
      )
        return;
      const tools = selectTutorialActions(state);
      if (tools && !tools.includes("INSIGHTS")) return;

      session.hintedMonth = month;
      const viewFinances = () => {
        const { game, ui } = getState();
        if (!game.inGame || (ui.evidenceRunId ?? 0) !== runId) return;
        if (ui.snackbar.action === viewFinances) dispatch(snackbarClose());
        dispatch(openEvidence("finances"));
      };
      dispatch(
        snackbarOpen({
          open: true,
          message: "Cash is low. This month’s forecast covers costs.",
          group: CASH_BUFFER_NOTICE,
          routine: true,
          timeout: 6000,
          runId,
          actionLabel: "View finances",
          action: viewFinances,
        }),
      );
      return;
    }
    session.forecast = undefined;
    dispatch(snackbarDiscardGroup(CASH_BUFFER_NOTICE));

    const quote = lowCashRateQuote(game, projectedCash);
    const rate = quote.dollarsPerkWh;
    const increase =
      rate !== null && game.dollarsPerkWh > 0
        ? `+${formatNumber((rate / game.dollarsPerkWh - 1) * 100)}%`
        : undefined;
    const currency = currencyForLocation(game.location, game.startingYear);
    const price =
      rate === null
        ? ""
        : currency.code === "USD"
          ? `${formatDecimalNumber(rate * 100, { digits: 2, trim: true })}¢/kWh`
          : `${currency.symbol}${formatDecimalNumber(rate * currency.unitsPerDollar, { digits: 8, trim: true })}/kWh`;
    const message =
      rate === null
        ? `Rates can't prevent bankruptcy this month. ${quote.capped ? "Even the maximum rate won't cover your costs." : "Electricity revenue won't cover your costs."}`
        : `Raise rates to ${price}${increase ? ` (${increase})` : ""} to avoid bankruptcy this month.`;
    dispatch(delta({ lowCashWarningMonth: month }));
    dispatch(
      dialogOpen({
        open: true,
        title: rate !== null ? "Low on cash. Raise rates?" : "Low on cash",
        message,
        notCancellable: true,
        actionLabel: rate !== null ? "Raise rates" : undefined,
        action:
          rate !== null
            ? () => {
                dispatch(delta({ dollarsPerkWh: rate }));
                dispatch(dialogClose());
              }
            : undefined,
        secondaryLabel: "Go bankrupt",
        secondaryAction: () => dispatch(dialogClose()),
      }),
    );
  };

export default function LowCashWarning() {
  const dispatch = useAppDispatch();
  const game = useAppSelector(selectWarningGame);
  const noticeOpen = useAppSelector((state) => state.ui.snackbar.open);
  const cashBufferGame = useAppSelector(selectCashBufferGame);
  const wasBlocked = React.useRef(false);
  // Retire advice even when a dialog prevents us from offering a new warning.
  React.useLayoutEffect(() => {
    if (!cashBufferGame) return;
    dispatch((send, getState) => {
      const { game, ui } = getState();
      const session = sessions.get(getState);
      const cash = currentTick(game)?.cash;
      if (
        !game.inGame ||
        cash === undefined ||
        cash >= LOW_CASH_THRESHOLD ||
        session?.runId !== (ui.evidenceRunId ?? 0) ||
        !session.forecast ||
        !reusableForecast(session.forecast, game)
      )
        send(snackbarDiscardGroup(CASH_BUFFER_NOTICE));
    });
  }, [cashBufferGame, dispatch]);
  React.useEffect(() => {
    if (!game) return;
    let cancelled = false;
    let observer: MutationObserver | undefined;
    const checkWarning = () => {
      const afterModal = wasBlocked.current;
      wasBlocked.current = false;
      dispatch(offerLowCashWarning(afterModal));
    };
    // A review can mount its portal in a second commit during the same interaction.
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (!hasVisibleEscapeOverlay(null, true)) {
        checkWarning();
        return;
      }
      wasBlocked.current = true;

      // Cancel can close a purchase review without a Redux update or clock tick.
      // Wait through the exit before reading a fresh rate quote.
      observer = new MutationObserver(() => {
        if (hasVisibleEscapeOverlay(null, true)) return;
        observer?.disconnect();
        checkWarning();
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-hidden", "hidden", "inert", "class", "style"],
      });
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [dispatch, game, noticeOpen]);
  return null;
}
