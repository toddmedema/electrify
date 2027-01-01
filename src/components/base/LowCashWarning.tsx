import { currencyOverride } from "../../helpers/DisplayCurrency";
import * as React from "react";
import {
  AppThunk,
  RootState,
  useAppDispatch,
  useAppSelector,
} from "../../Store";
import { NAV_CARDS } from "../../Constants";
import { getTimeFromTimeline, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { currentCash, currentTick } from "../../helpers/GameSelectors";
import {
  LOW_CASH_THRESHOLD,
  lowCashRateQuote,
} from "../../helpers/LowCashRate";
import { currencyForLocation } from "../../helpers/Currency";
import { formatDecimalNumber } from "../../helpers/Format";
import { formatSummaryNumber } from "../../helpers/SummaryFormat";
import { pendingScenarioChoice } from "../../helpers/ScenarioChoices";
import { delta, setSpeed } from "../../reducers/Game";
import { forecastMonthClosingCashAtCustomerRate } from "../../engine/Forecast";
import {
  BANKRUPTCY_NOTICE_GROUP,
  constructionNoticeHoldsClock,
  selectBankruptcyNotice,
  snackbarDiscardGroup,
  snackbarOpen,
} from "../../reducers/UI";
import { GameType, SpeedType } from "../../Types";
import { hasVisibleEscapeOverlay } from "./VisibleEscapeOverlay";

function selectWarningGame({ game, ui, user, card }: RootState) {
  const cash = currentTick(game)?.cash;
  const active = selectBankruptcyNotice(ui);
  if (active && game.multiplayer?.ending) return game;
  if (
    !game.inGame ||
    !!game.multiplayer?.ending ||
    (!active &&
      (cash === undefined ||
        cash >= LOW_CASH_THRESHOLD ||
        game.lowCashWarningMonth === game.date.monthsElapsed)) ||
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
  forecast?: SolventForecast;
  quotedGame?: GameType;
  quotedCurrency?: string;
  resumeSpeed?: SpeedType;
};
const sessions = new WeakMap<() => RootState, WarningSession>();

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
    if (!game) return;
    if (game.multiplayer?.ending) {
      dispatch(snackbarDiscardGroup(BANKRUPTCY_NOTICE_GROUP));
      return;
    }
    if (pendingScenarioChoice(game)) return;

    const runId = state.ui.evidenceRunId ?? 0;
    let session = sessions.get(getState);
    if (session?.runId !== runId) {
      session = { runId };
      sessions.set(getState, session);
    }
    const month = game.date.monthsElapsed;
    const active = selectBankruptcyNotice(state.ui);
    const existing = !!active && game.lowCashWarningMonth === month;
    const currency =
      currencyOverride(state.settings.displayCurrency) ??
      currencyForLocation(game.location, game.startingYear);
    if (
      existing &&
      session.quotedGame === game &&
      session.quotedCurrency === currency.code &&
      !afterModal
    )
      return;

    const dismiss = () =>
      dispatch(snackbarDiscardGroup(BANKRUPTCY_NOTICE_GROUP));
    const cash = currentTick(game)?.cash;
    if (cash === undefined || cash >= LOW_CASH_THRESHOLD) {
      if (active) dismiss();
      return;
    }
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
      if (active) dismiss();
      return;
    }
    session.forecast = undefined;

    const quote = lowCashRateQuote(game, projectedCash);
    const rate = quote.dollarsPerkWh;
    const increase =
      rate !== null && game.dollarsPerkWh > 0
        ? (rate / game.dollarsPerkWh - 1) * 100
        : undefined;
    const actionLabel =
      rate === null
        ? undefined
        : increase === undefined
          ? "Raise rates"
          : increase < 0.01
            ? "Raise rates <0.01%"
            : "Raise rates " +
              formatSummaryNumber(increase, { notation: "standard" }) +
              "%";
    session.quotedCurrency = currency.code;
    const price =
      rate === null
        ? ""
        : currency.code === "USD"
          ? `${formatDecimalNumber(rate * 100, { digits: 2, trim: true })}¢/kWh`
          : `${currency.symbol}${formatDecimalNumber(rate * currency.unitsPerDollar, { digits: 8, trim: true })}/kWh`;
    const detail =
      rate === null
        ? quote.capped
          ? "Even the maximum rate won’t cover this month’s costs."
          : "Electricity revenue won’t cover this month’s costs."
        : "New rate " + price;

    if (
      existing &&
      active.detail === detail &&
      active.actionLabel === actionLabel
    ) {
      session.quotedGame = game;
      return;
    }

    if (!existing) {
      session.resumeSpeed = game.multiplayer ? undefined : game.speed;
      if (!game.multiplayer) dispatch(setSpeed("PAUSED"));
      dispatch(delta({ lowCashWarningMonth: month }));
    }
    const quotedGame = getState().game;
    const resumeSpeed = session.resumeSpeed;
    session.quotedGame = quotedGame;
    const accept = () => {
      const live = getState();
      if (selectBankruptcyNotice(live.ui)?.action !== accept || rate === null)
        return;
      if (live.game !== quotedGame) {
        // Co-op snapshots can replace the game object even if the quote is unchanged.
        const latest = lowCashRateQuote(live.game);
        if (
          live.game.date.monthsElapsed !== month ||
          live.game.dollarsPerkWh !== quotedGame.dollarsPerkWh ||
          (currentTick(live.game)?.cash ?? Infinity) >= LOW_CASH_THRESHOLD ||
          latest.projectedCash >= 0 ||
          latest.dollarsPerkWh !== rate
        ) {
          dispatch(offerLowCashWarning(true));
          return;
        }
      }
      dispatch(delta({ dollarsPerkWh: rate }));
      dismiss();
      if (
        resumeSpeed &&
        resumeSpeed !== "PAUSED" &&
        NAV_CARDS.includes(live.card.name) &&
        !constructionNoticeHoldsClock(live.ui.facilityCompletionPause) &&
        !live.ui.snackbarQueue?.some((notice) => notice.keepsSlot) &&
        (getState().ui.evidenceRunId ?? 0) === runId
      )
        dispatch(setSpeed(resumeSpeed));
    };
    dispatch(
      snackbarOpen({
        open: true,
        message: "Bankruptcy imminent",
        detail,
        group: BANKRUPTCY_NOTICE_GROUP,
        runId,
        keepsSlot: true,
        timeout: null,
        actionPlacement: "secondary",
        actionLabel,
        action: rate === null ? undefined : accept,
      }),
    );
  };

export default function LowCashWarning() {
  const dispatch = useAppDispatch();
  const game = useAppSelector(selectWarningGame);
  const displayCurrency = useAppSelector(
    (state) => state.settings.displayCurrency,
  );
  const wasBlocked = React.useRef(false);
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
  }, [dispatch, game, displayCurrency]);
  return null;
}
