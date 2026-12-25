import { ChevronDownGlyph, ChevronUpGlyph } from "./Glyphs";
import { HeaderTools, type HeaderToolsProps } from "./Navigation";
import { tutorialPresentation } from "../tutorials/Presentation";
import { CouchPlayerText } from "../../couch/PlayerColor";
import { useMoney } from "./CurrencyContext";
import { useGameWorkspaceLayout } from "./GameWorkspaceContext";
import type { AppDispatch } from "../../Store";
import * as React from "react";
import { createPortal } from "react-dom";
import { Button, Toolbar, Typography, useMediaQuery } from "@mui/material";
import { Tooltip } from "./ThemedTooltip";
import { getTimeFromTimeline, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { signature as projectionSignature } from "./DeferredProjection";
import { TICK_MINUTES, TICK_MS } from "../../Constants";
import { formatNumber } from "../../helpers/Format";
import { navigate } from "../../reducers/Card";
import { SIDE_LAYOUT_MEDIA, SIDE_TOOL_MIN_WIDTH } from "../../Globals";
import {
  getNextTutorial,
  getScenario,
  getTutorialStep,
  TUTORIALS,
} from "../../data/Scenarios";
import {
  confirmTutorialChapterAdvance,
  hasTutorialPracticeGrid,
  isActiveTutorialCampaign,
  leaveTutorialCampaign,
  practiceTutorialGrid,
  tutorialChapterName,
  TUTORIAL_PRACTICE_STEP,
} from "../../TutorialCampaign";
import { getStore } from "../../StoreRegistry";
import { generateForecastTimeline } from "../../engine/Forecast";
import { setSpeed, startTutorial } from "../../reducers/Game";
import { quitSavedGame, runSaveTransition } from "../../SaveSession";
import {
  AppStateType,
  ClockType,
  GameType,
  SpeedType,
  TutorialActionType,
  TickPresentFutureType,
} from "../../Types";
import { connectToStore } from "./ConnectToStore";
import { useOnline } from "./OnlineStatus";
import {
  buildSpeedOptions,
  sharedClockSpeedProps,
  StartingGridCountdown,
} from "./SpeedControls";
import MissionSummary from "./MissionSummary";
import { EvidenceRequestType, EvidenceTargetType } from "../../Types";
import {
  acknowledgeEvidence,
  constructionNoticeHoldsClock,
  dialogOpen,
  feedbackOpen,
} from "../../reducers/UI";
import { evidenceCard, openEvidence } from "../../helpers/Evidence";
import {
  ActiveEventGroupType,
  selectActiveEventGroups,
  selectUpcomingStoryEvents,
  UpcomingStoryEventType,
} from "../views/StoryEventSelectors";
import { getDesktop, isDesktopApp } from "../../Desktop";
import { restoreMenuFocus } from "./useMenuKeys";
import { createSelector } from "@reduxjs/toolkit";
import GameMenu from "./GameMenu";
import { GameDate, YearProgressBar } from "./GameCalendar";
import GridStatus, { useGridGaugeCeiling } from "./GridStatus";
import { getGridHealth } from "../../helpers/GridStatus";
import { selectTutorialActions } from "../../reducers/Tutorial";
import TutorialPrompt from "../tutorials/TutorialPrompt";
import UtilityLogoIcon from "./UtilityLogoIcon";
import { gamePlayerColor } from "./PlayerColor";
import { selectedPlayerLogo } from "../../helpers/UtilityBranding";
import { shuffledUtilityLogos } from "../../helpers/UtilityLogoAssignment";
import "./GameAppBar.scss";

function staticTutorialPrompts(content: React.JSX.Element): React.ReactNode {
  if (content.type === TutorialPrompt) return content;
  if (content.type !== React.Fragment) return null;
  return React.Children.map(content.props.children, (child) =>
    React.isValidElement(child) && child.type === TutorialPrompt ? child : null,
  );
}

export {
  getGridHealth,
  reserveCapacityW,
  stableGridSummary,
} from "../../helpers/GridStatus";

/**
 * The game's global state: cash, monthly profit, the date, speed, year progress,
 * and whether the lights are currently out.
 *
 * This used to live inside whichever pane happened to be showing, which on desktop meant all of
 * it was reported from the top-left corner of column one. None of it belongs to a single pane,
 * so it spans the app instead -- one bar above the panes on desktop, and the card's own header
 * on a phone, where there is only ever one pane anyway.
 *
 * Narrower windows stack it in two rows: cash, profit, date and speed above, then the grid readout and
 * the mission. On a wide map those rows fold into one bar, in the
 * order a player checks them: cash, profit and date, the grid, the mission (the only part that
 * gives up width), then the speed controls pinned right where they always are.
 */

export interface StateProps {
  buildPayment?: AppStateType["ui"]["buildPayment"];
  activeEvents?: ActiveEventGroupType[];
  upcomingEvents?: UpcomingStoryEventType[];
  game: GameType;
  clockType?: ClockType;
  tutorialActions?: TutorialActionType[];
  evidenceRequest?: EvidenceRequestType;
  facilityDragActive?: boolean;
  hasConstructionPause?: boolean;
  tutorialReviewing?: boolean;
  activeSave?: { id: string; name: string };
  saveState?: "idle" | "saving" | "saved" | "failed";
  savedAt?: string;
  saveError?: string;
}

type TutorialCampaignMenuAction = "earlier" | "next" | "practice";

export interface DispatchProps {
  onEvidence?: (target: EvidenceTargetType) => void;
  onEvidenceAcknowledged?: (request: EvidenceRequestType) => void;
  onManual: () => void;
  onSettings: () => void;
  onSavedGames?: () => void;
  onSpeedChange: (speed: SpeedType) => void;
  onNextTutorial: (scenarioId: number) => void;
  onCampaignAction?: (action: TutorialCampaignMenuAction) => void;
  onFeedback?: (scenarioId: number) => void;
  onQuit: () => void;
}

export interface Props extends StateProps, DispatchProps {
  headerTools?: HeaderToolsProps;
  beforeOpenInsights?: (dated: boolean) => void;
}

/** Status controls retain focus when the row moves between header layouts. */
const RESTORABLE_STATUS_FOCUS = [
  ".gridHealthSummary",
  ".missionRiskButton",
  ".missionSummaryMonths",
  ".mapEventStatus",
  ".mapScenarioStatus",
];
const NO_ACTIVE_EVENTS: ActiveEventGroupType[] = [];
const SINGLE_ROW_MIN_WIDTH = 1120;

/**
 * This month's profit, bit-identical to deriveExpandedSummary(summarizeTimeline(...)).profit
 * but without the rest of the month summary: the same fields, summed in timeline order from
 * zero, then associated the way deriveExpandedSummary does.
 */
export function monthProfit(
  timeline: TickPresentFutureType[],
  monthsElapsed: number,
): number {
  let revenue = 0;
  let fuel = 0;
  let om = 0;
  let carbon = 0;
  let interest = 0;
  let policy = 0;
  let imports = 0;
  for (let i = 0; i < timeline.length; i++) {
    const t = timeline[i];
    if (Math.floor(t.minute / MINUTES_PER_MONTH) !== monthsElapsed) continue;
    revenue += t.revenue;
    fuel += t.expensesFuel;
    om += t.expensesOM;
    carbon += t.expensesCarbonFee;
    interest += t.expensesInterest;
    policy += t.expensesPolicy || 0;
    imports += t.expensesImports || 0;
  }
  const expenses = fuel + om + carbon + interest + (policy || 0);
  return revenue - (expenses + (imports || 0));
}

let upcomingProfitCache:
  | { key: string; history: GameType["monthlyHistory"]; profit: number }
  | undefined;

/**
 * Next month's operating profit at the current rate and scheduled programs.
 * The figure follows a pricing or program change immediately. Ordinary ticks
 * reuse the last result until the month or another decision changes it.
 */
export function upcomingMonthProfit(game: GameType): number {
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  if (!now) return 0;
  const key = projectionSignature(game);
  if (
    upcomingProfitCache?.key === key &&
    upcomingProfitCache.history === game.monthlyHistory
  )
    return upcomingProfitCache.profit;
  const nextMonth = game.date.monthsElapsed + 1;
  const end = (nextMonth + 1) * MINUTES_PER_MONTH;
  const ticks = Math.max(1, Math.ceil((end - game.date.minute) / TICK_MINUTES));
  const profit = monthProfit(
    generateForecastTimeline(game, now.cash, now.customers, ticks),
    nextMonth,
  );
  upcomingProfitCache = { key, history: game.monthlyHistory, profit };
  return profit;
}

// The analog hands transition for this long (the `transform` duration in GameCalendar.scss).
// Change one and change the other.
const CLOCK_HAND_TRANSITION_MS = 160;

// At fast forward, publish one coherent reading per hand transition, while keeping warnings,
// pause and speed changes immediate.
function useStatusReading(
  game: GameType,
  now: TickPresentFutureType | null,
  payment?: StateProps["buildPayment"],
) {
  const { date, seed, speed } = game;
  const health = now && getGridHealth(game, now);
  const next = {
    payment,
    date,
    now,
    seed,
    speed,
    health,
    negative: now && now.cash < 0,
  };
  const [reading, setReading] = React.useState<typeof next | null>(null);
  const fast = speed === "FAST" || speed === "ULTRA";
  if (!fast || !game.inGame || !now) {
    if (reading) setReading(null);
    return next;
  }
  if (!reading) {
    setReading(next);
    return next;
  }
  const interval =
    Math.round(CLOCK_HAND_TRANSITION_MS / TICK_MS[speed]) * TICK_MINUTES;
  const elapsed = date.minute - reading.date.minute;
  if (
    reading.payment === payment &&
    elapsed > 0 &&
    elapsed < interval &&
    reading.speed === speed &&
    reading.seed === seed &&
    reading.health?.state === health?.state &&
    next.negative === reading.negative
  )
    return reading;
  if (
    reading.payment !== payment ||
    reading.date !== date ||
    reading.now !== now ||
    reading.speed !== speed ||
    reading.seed !== seed ||
    reading.health?.state !== health?.state
  )
    setReading(next);
  return next;
}

const BUILD_PAYMENT_MS = 1700;

function BuildPayment({
  amount,
  at,
  balance,
}: NonNullable<StateProps["buildPayment"]> & {
  balance: React.RefObject<HTMLSpanElement>;
}) {
  const { formatPurchasePrice } = useMoney();
  const label = React.useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = React.useState(
    () => Date.now() - at < BUILD_PAYMENT_MS,
  );
  React.useLayoutEffect(() => {
    const cash = balance.current?.querySelector(".gameStatusValue");
    const bar = cash?.closest("#topbar");
    const node = label.current;
    if (!cash || !bar || !node) return;
    // Keep the debit under the cash row even when the gauge wraps below it.
    const place = () => {
      const rect = cash.getBoundingClientRect();
      node.style.left = rect.left + rect.width / 2 + "px";
      node.style.top = bar.getBoundingClientRect().bottom + 4 + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(bar);
    observer.observe(cash);
    const timer = window.setTimeout(
      () => setVisible(false),
      at + BUILD_PAYMENT_MS - Date.now(),
    );
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [at, balance, visible]);
  return visible
    ? createPortal(
        <span
          ref={label}
          className="buildPayment"
          style={{ animationDuration: BUILD_PAYMENT_MS + "ms" }}
          aria-hidden="true"
        >
          −{formatPurchasePrice(amount)}
        </span>,
        document.body,
      )
    : null;
}

/** Present the current company's money, grid status and requested shared-clock speed.
 * Couch seats leave common calendar/menu chrome to the shell; memoized controls avoid tick churn. */

export function GameAppBar(props: Props) {
  const { formatMoneyStable, formatForecastMoney } = useMoney();
  const {
    evidenceRequest,
    facilityDragActive,
    onEvidence: dispatchEvidence,
    onEvidenceAcknowledged,
    beforeOpenInsights,
  } = props;
  const openStatusEvidence = React.useCallback(
    (target: EvidenceTargetType) => {
      if (evidenceCard(target) === "INSIGHTS")
        beforeOpenInsights?.(
          typeof target === "object" &&
            target.card === "INSIGHTS" &&
            target.forecastMonth !== undefined,
        );
      dispatchEvidence?.(target);
    },
    [beforeOpenInsights, dispatchEvidence],
  );
  const onEvidence = dispatchEvidence && openStatusEvidence;
  const { game, onManual, onNextTutorial, onQuit, onSettings, onSpeedChange } =
    props;
  const date = game.date;
  const now = getTimeFromTimeline(date.minute, game.timeline);
  const reading = useStatusReading(game, now, props.buildPayment);
  const gaugeCeilingW = useGridGaugeCeiling(game, now);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const statusId = React.useId();
  const status = React.useRef<HTMLDivElement>(null);
  const [statusOpen, setStatusOpen] = React.useState(false);
  const activeTool = props.headerTools?.openTools.at(-1);
  React.useEffect(() => setStatusOpen(false), [activeTool]);
  React.useLayoutEffect(() => {
    const row = status.current;
    const bar = row?.parentElement;
    if (!statusOpen || !row || !bar) return;
    // A late warning can push Scenario below the fold on a short phone.
    const reveal = () => {
      bar.scrollTop = bar.scrollHeight;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => {
      observer.disconnect();
      bar.scrollTop = 0;
    };
  }, [statusOpen]);
  const online = useOnline();
  // The Scenario tool opens by navigation (see evidenceCard); there is nothing in it to point at
  React.useEffect(() => {
    if (evidenceRequest?.target === "mission-details" && !facilityDragActive) {
      onEvidenceAcknowledged?.(evidenceRequest);
    }
  }, [evidenceRequest, facilityDragActive, onEvidenceAcknowledged]);

  // Tracks resizes even while paused, when the bar otherwise has no reason to re-render.
  const workspace = useGameWorkspaceLayout();
  const wideRow = useMediaQuery(`(min-width:${SINGLE_ROW_MIN_WIDTH}px)`, {
    noSsr: true,
  });
  const wideSpeedControls = useMediaQuery(SIDE_LAYOUT_MEDIA, { noSsr: true });
  const phoneToolbar = useMediaQuery("(max-width: 599px)", { noSsr: true });
  const singleRow = workspace
    ? workspace.effectiveWidth >= SINGLE_ROW_MIN_WIDTH
    : wideRow;
  const monthlyProfit = upcomingMonthProfit(game);
  // Crossing the breakpoint moves the status row to another parent, which remounts its
  // controls; a player tabbed onto one keeps their place rather than dropping to the page.
  const narrowStatus = useMediaQuery("(max-width: 699px)", { noSsr: true });
  const layout = narrowStatus ? "phone" : singleRow ? "wide" : "regular";
  const balance = React.useRef<HTMLSpanElement>(null);
  const layoutSeen = React.useRef(layout);
  const refocus = React.useRef<string>();
  if (layoutSeen.current !== layout) {
    layoutSeen.current = layout;
    const focused = document.activeElement;
    refocus.current = RESTORABLE_STATUS_FOCUS.find((selector) =>
      focused?.matches(`#appbar ${selector}`),
    );
  }
  React.useLayoutEffect(() => {
    const selector = refocus.current;
    refocus.current = undefined;
    if (selector) {
      document
        .querySelector<HTMLElement>(`#appbar ${selector}`)
        ?.focus({ preventScroll: true });
    }
  }, [layout]);
  const couchSeat = !!window.electrifyCouch;
  const multiplayer = game.multiplayer;
  const inMultiplayer = !!multiplayer;
  const clock = multiplayer?.clock;
  const startingGridDeadline = clock?.startingGridDeadline;
  const inlineCountdown = couchSeat && startingGridDeadline !== undefined;
  const speed = clock?.selectedSpeed ?? game.speed;
  // Undefined outside a tutorial, and on the last one - so this doubles as "is there a next
  // tutorial to offer?" for the menu item below.
  const tutorialSteps = getScenario(
    game.scenarioId,
    game.customScenario,
  )?.tutorialSteps;
  const isTutorial = !!tutorialSteps;
  const inCampaign = game.tutorialCampaign === true;
  const chapterIndex = inCampaign
    ? TUTORIALS.findIndex(({ id }) => id === game.scenarioId)
    : -1;
  const chapterComplete =
    inCampaign && !!tutorialSteps && game.tutorialStep >= tutorialSteps.length;
  const hasPracticeGrid = inCampaign && hasTutorialPracticeGrid();
  const nextTutorial =
    game.tutorialStep === TUTORIAL_PRACTICE_STEP
      ? undefined
      : getNextTutorial(game.scenarioId);
  const { onCampaignAction } = props;
  const campaignAction = React.useCallback(
    (action: TutorialCampaignMenuAction) => {
      setMenuOpen(false);
      onCampaignAction?.(action);
    },
    [onCampaignAction],
  );
  const handleMenuClick = () => setMenuOpen(true);
  const handleMenuClose = () => setMenuOpen(false);
  const handleQuit = React.useCallback(() => {
    setMenuOpen(false);
    onQuit();
    restoreMenuFocus("[data-main-action]");
  }, [onQuit]);

  /**
   * The bar has to re-render every tick to keep the cash and the clock honest, which at FAST is
   * a hundred times a second. Everything else in it -- the speed toggles, menu button and
   * kept-mounted menu -- only changes when the player clicks something, so those subtrees are
   * built once per actual change and handed back as the same elements. React then skips them
   * entirely on the frames in between, which is where a good quarter of the frame budget went.
   */
  const desktop = workspace
    ? workspace.effectiveWidth >= SIDE_TOOL_MIN_WIDTH || !!window.electrifyCouch
    : wideSpeedControls;
  const speedDisabled = !!(
    multiplayer?.ending ||
    props.tutorialReviewing ||
    getTutorialStep(game)?.resultReview
  );
  const { hasConstructionPause } = props;
  const speedOptions = React.useMemo(
    () =>
      buildSpeedOptions({
        speed,
        onSpeedChange,
        desktop,
        disabled: speedDisabled,
        hideTooltips: hasConstructionPause,
        multiplayer: sharedClockSpeedProps(multiplayer),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      speed,
      onSpeedChange,
      desktop,
      speedDisabled,
      hasConstructionPause,
      clock,
      multiplayer?.seat,
      multiplayer?.buildingStartingGrid,
    ],
  );
  // A window narrowed below desktop width loses the ULTRA button, so it can't stay the selected
  // speed. Re-checked whenever the speed changes too: a card that paused the clock can restore
  // ULTRA after the window has already shrunk.
  React.useEffect(() => {
    if (!multiplayer && speed === "ULTRA" && !desktop) {
      onSpeedChange("FAST");
    }
  }, [speed, desktop, onSpeedChange, multiplayer]);

  const menu = React.useMemo(
    () => (
      <GameMenu
        open={menuOpen}
        online={online}
        onOpen={handleMenuClick}
        onClose={handleMenuClose}
      >
        <Button size="large" onClick={onManual}>
          Manual
        </Button>
        <Button
          size="large"
          onClick={() => {
            if (window.electrifyCouch) {
              handleMenuClose();
              window.electrifyCouch.post({
                kind: "global-settings",
                requestId: crypto.randomUUID(),
              });
            } else onSettings();
          }}
        >
          Settings
        </Button>
        {!inMultiplayer && (
          <Button size="large" onClick={props.onSavedGames}>
            Saved games
          </Button>
        )}
        {props.onFeedback && (
          <Button
            size="large"
            onClick={() => {
              handleMenuClose();
              props.onFeedback?.(game.scenarioId);
            }}
          >
            Share feedback
          </Button>
        )}
        {/* Mid-tutorial, the thing a player who has seen enough wants is the next tutorial,
              not the scenario list they would have to go back through to reach it. A chapter
              advances when it is done; the menu offers no way to cut it short */}
        {inCampaign && chapterIndex > 0 && (
          <Button size="large" onClick={() => campaignAction("earlier")}>
            Earlier chapters
          </Button>
        )}
        {inCampaign
          ? chapterComplete &&
            nextTutorial && (
              <Button size="large" onClick={() => campaignAction("next")}>
                Next chapter
              </Button>
            )
          : nextTutorial && (
              <Button
                size="large"
                onClick={() => onNextTutorial(nextTutorial.id)}
              >
                Next tutorial
              </Button>
            )}
        {hasPracticeGrid && (
          <Button size="large" onClick={() => campaignAction("practice")}>
            Practice on your grid
          </Button>
        )}
        <Button size="large" onClick={handleQuit}>
          {isTutorial ? "Main menu" : inMultiplayer ? "Leave" : "Save & Quit"}
        </Button>
        {process.env.REACT_APP_DESKTOP === "true" &&
          isDesktopApp() &&
          !window.electrifyCouch && (
            <Button
              size="large"
              onClick={() => {
                handleMenuClose();
                void getDesktop()?.quit();
              }}
            >
              Quit
            </Button>
          )}
      </GameMenu>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      menuOpen,
      online,
      onManual,
      onSettings,
      props.onSavedGames,
      inMultiplayer,
      onNextTutorial,
      props.onFeedback,
      game.scenarioId,
      handleQuit,
      nextTutorial,
      isTutorial,
      inCampaign,
      chapterIndex,
      chapterComplete,
      hasPracticeGrid,
      campaignAction,
    ],
  );

  if (!game.inGame || !now || !reading.now || !reading.health) {
    return <span />;
  }

  const gridHealth = reading.health;
  const cashNegative = now.cash < 0;
  const logo = multiplayer
    ? (selectedPlayerLogo(
        game.utilityLogo,
        multiplayer.utilityLogos,
        multiplayer.seat,
      ) ?? shuffledUtilityLogos(game.seed)[0])
    : undefined;
  const inBlackout = gridHealth.state === "blackout";
  const activeEvents = (!isTutorial && props.activeEvents) || NO_ACTIVE_EVENTS;
  const statusRow = (
    <div
      className="gameStatusBar"
      ref={status}
      id={statusId}
      onClickCapture={statusOpen ? () => setStatusOpen(false) : undefined}
    >
      <GridStatus
        game={game}
        now={reading.now}
        liveTick={now}
        gaugeCeilingW={gaugeCeilingW}
        tutorialActions={props.tutorialActions}
        onEvidence={onEvidence}
      />
      {/* Tutorials have no term goal to track; their own HUD carries the objective. */}
      {!isTutorial && !couchSeat ? (
        <MissionSummary
          game={game}
          gridSupplyRiskVisible
          upcoming={props.upcomingEvents}
          activeEvents={activeEvents}
          onEvidence={onEvidence}
          headerTools={props.headerTools}
        />
      ) : (
        props.headerTools && <HeaderTools {...props.headerTools} />
      )}
    </div>
  );

  return (
    <div id="appbar" className={singleRow ? "appbarSingleRow" : undefined}>
      <div id="topbar">
        <Toolbar className={inBlackout ? "blackout-pulsing" : ""}>
          {!couchSeat && menu}
          <Typography variant="h6" component="div" className="gameStatus">
            <span className="gameBalance" ref={balance}>
              {logo && (
                <UtilityLogoIcon
                  logo={logo}
                  color={gamePlayerColor(multiplayer)}
                  className="gameCompanyLogo"
                />
              )}
              <CouchPlayerText
                seatId={multiplayer?.seat}
                useSeatColor={!cashNegative}
                className={`gameStatusValue${cashNegative ? " gameCashNegative" : ""}`}
              >
                {formatMoneyStable(reading.now.cash)}
              </CouchPlayerText>
              <Tooltip title="Next month forecast: revenue minus operating expenses, including interest and imports.">
                <Typography
                  // Tutorials lock navigation, so the figure opens nothing there.
                  {...(isTutorial
                    ? { component: "span" }
                    : {
                        component: "button",
                        type: "button",
                        onClick: () => onEvidence?.("finances"),
                      })}
                  className={`gameMonthlyProfit${isTutorial ? "" : " gameMonthlyProfitButton"}`}
                  color={
                    monthlyProfit < 0
                      ? "error"
                      : monthlyProfit > 0
                        ? "success"
                        : "textSecondary"
                  }
                  aria-label={`Next month profit forecast ${formatForecastMoney(monthlyProfit)}`}
                >
                  {monthlyProfit > 0 ? "+" : ""}
                  {formatForecastMoney(monthlyProfit)}/mo
                </Typography>
              </Tooltip>
            </span>
            {props.buildPayment && (
              <BuildPayment
                balance={balance}
                key={`${props.buildPayment.id}:${props.buildPayment.at}`}
                {...props.buildPayment}
              />
            )}
            {!couchSeat && (
              <GameDate
                date={reading.date}
                location={game.location}
                clockType={
                  inMultiplayer && phoneToolbar ? "compact" : props.clockType
                }
              />
            )}
          </Typography>
          {singleRow && statusRow}
          <div id="speedChangeButtons">{speedOptions}</div>
        </Toolbar>
      </div>
      {!isTutorial && props.saveState === "failed" && (
        <Typography
          className="saveStatus"
          data-save-state={props.saveState}
          data-active-save-id={props.activeSave?.id}
          role="alert"
          variant="caption"
          color="warning.main"
          sx={{ px: 2, pb: 0.5 }}
        >
          <Tooltip title={props.saveError} describeChild>
            <button className="saveStatusAction" onClick={props.onSavedGames}>
              Save failed · Manage saves
            </button>
          </Tooltip>
        </Typography>
      )}
      {!isTutorial && props.saveState !== "failed" && (
        <span
          hidden
          data-save-state={props.saveState}
          data-active-save-id={props.activeSave?.id}
        />
      )}
      {multiplayer?.buildingStartingGrid && (
        <Typography
          component="p"
          variant="body2"
          sx={{
            px: 2,
            py: 0.5,
            ...(inlineCountdown && {
              "@media (max-width: 480px)": {
                fontSize: "var(--font-size-caption-sm)",
              },
            }),
          }}
          role="status"
        >
          {inlineCountdown && (
            <>
              <StartingGridCountdown
                key={startingGridDeadline}
                deadline={startingGridDeadline}
              />
              {". "}
            </>
          )}
          {clock?.ready
            ? "Waiting for the other companies."
            : startingGridDeadline !== undefined
              ? "Finish your grid before the countdown ends."
              : "Setup phase: Facilities and connections built instantly."}
        </Typography>
      )}
      {!singleRow && activeTool && !isTutorial && (
        <button
          type="button"
          className="gameStatusToggle"
          aria-controls={statusId}
          aria-expanded={statusOpen}
          onClick={() => setStatusOpen(!statusOpen)}
        >
          Grid and events
          {statusOpen ? (
            <ChevronUpGlyph aria-hidden />
          ) : (
            <ChevronDownGlyph aria-hidden />
          )}
        </button>
      )}
      {!singleRow && statusRow}
      {game.customScenario?.mod && (
        <Typography
          className="modRunStatus"
          variant="caption"
          color="textSecondary"
          sx={{ px: 2, pb: 0.5 }}
        >
          Modded · Unranked
        </Typography>
      )}
      {game.challenge && (
        <Typography
          variant="caption"
          color="textSecondary"
          sx={{ px: 2, pb: 0.5 }}
        >
          Friend’s target: {formatNumber(game.challenge.target)} · Shared score
          · unverified
        </Typography>
      )}
      <span className="srOnly" aria-live="polite">
        {gridHealth.announcement}
      </span>
      {!couchSeat && <YearProgressBar date={reading.date} />}
    </div>
  );
}

// The mapped props are compared shallowly, so the active save keeps one object per id and name
// rather than a fresh one on every store update.
const selectActiveSave = createSelector(
  [
    (state: AppStateType) => state.saves?.activeId,
    (state: AppStateType) => {
      const id = state.saves?.activeId;
      return id
        ? state.saves?.entries.find((entry) => entry.id === id)?.name ||
            state.saves?.pendingName ||
            "Current game"
        : undefined;
    },
  ],
  (id, name): StateProps["activeSave"] =>
    id && name ? { id, name } : undefined,
);

const mapStateToProps = (state: AppStateType): StateProps => ({
  activeEvents: selectActiveEventGroups(state),
  upcomingEvents: selectUpcomingStoryEvents(state),
  game: state.game,
  clockType: state.settings.clockType,
  tutorialActions: selectTutorialActions(state),
  buildPayment: state.ui.buildPayment,
  evidenceRequest: state.ui.evidenceRequest,
  facilityDragActive: state.ui.facilityDragActive,
  hasConstructionPause: constructionNoticeHoldsClock(
    state.ui.facilityCompletionPause,
  ),
  tutorialReviewing: !!state.ui.tutorialReview,
  activeSave: selectActiveSave(state),
  saveState: state.saves?.saveState,
  savedAt: state.saves?.savedAt,
  saveError: state.saves?.saveError,
});

const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => {
  return {
    onEvidence: (target) => {
      dispatch(openEvidence(target));
    },
    onEvidenceAcknowledged: (request) => {
      dispatch(acknowledgeEvidence(request));
    },
    onManual: () => {
      dispatch(navigate("MANUAL"));
    },
    onSettings: () => {
      dispatch(navigate("SETTINGS"));
    },
    onSavedGames: () => {
      dispatch(navigate("SAVED_GAMES"));
    },
    onSpeedChange: (speed: SpeedType) => {
      dispatch(setSpeed(speed));
    },
    onFeedback: (scenarioId) => {
      dispatch(feedbackOpen({ source: "game-menu", scenarioId }));
    },
    onNextTutorial: (scenarioId: number) => {
      void runSaveTransition(() => startTutorial(dispatch, scenarioId));
    },
    onCampaignAction: (action) => {
      const { game } = getStore().getState();
      if (!isActiveTutorialCampaign()) return;
      switch (action) {
        case "earlier":
          dispatch(
            dialogOpen({
              title: "Earlier chapters",
              message: (
                <div>
                  {TUTORIALS.slice(
                    0,
                    TUTORIALS.findIndex(({ id }) => id === game.scenarioId),
                  ).map(({ id, tutorialSteps }) => (
                    <details key={id}>
                      <summary>{tutorialChapterName(id)}</summary>
                      <ol>
                        {tutorialSteps?.map((rule) => {
                          const step = tutorialPresentation(rule);
                          return (
                            <li key={step.action}>
                              <strong>{step.action}</strong>
                              {step.reviewText ? (
                                <TutorialPrompt text={step.reviewText} />
                              ) : (
                                staticTutorialPrompts(step.content)
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </details>
                  ))}
                </div>
              ),
              open: true,
            }),
          );
          break;
        case "next": {
          const next = getNextTutorial(game.scenarioId);
          const steps = getScenario(game.scenarioId)?.tutorialSteps;
          if (!next || !steps || game.tutorialStep < steps.length) break;
          confirmTutorialChapterAdvance(dispatch, game.scenarioId, next.id);
          break;
        }
        case "practice":
          practiceTutorialGrid(dispatch);
          break;
      }
    },
    onQuit: () => {
      if (isActiveTutorialCampaign()) leaveTutorialCampaign(dispatch);
      else void quitSavedGame();
    },
  };
};

const GameAppBarContainer = connectToStore(
  mapStateToProps,
  mapDispatchToProps,
)(GameAppBar);

export default GameAppBarContainer;
