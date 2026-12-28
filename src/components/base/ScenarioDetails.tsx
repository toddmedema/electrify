import { useCurrency } from "./CurrencyContext";
import { useToolScroll } from "./GameToolMemory";
import { currencyForLocation } from "../../helpers/Currency";
import { activeScenario, currentTick } from "../../helpers/GameSelectors";
import * as React from "react";
import {
  Box,
  CircularProgress,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { GameType, ScenarioType, ScoreCategoryType } from "../../Types";
import { DIFFICULTY_LABELS, MONTHS } from "../../Constants";
import { getScenarioLocation } from "../../helpers/Locations";
import {
  deriveExpandedSummary,
  summarizeHistory,
  MINUTES_PER_MONTH,
} from "../../helpers/DateTime";
import {
  computeScoreBreakdown,
  legacyCampaignScore,
  totalScore,
  scoredPublicRateTarget,
  scoreLabel,
  scoreRuleText,
  startingDollarRevenue,
} from "../../helpers/Scoring";
import { useUnits } from "./UnitsContext";
import { formatLargeMassApprox } from "../../helpers/Units";
import CustomerGrowthChallenge from "../tutorials/CustomerGrowthChallenge";
import { formatScore, formatForecastNumber } from "../../helpers/Format";
import {
  getMissionStatus,
  type MissionRequirement,
} from "../../helpers/MissionStatus";
import { scenarioObjectiveDefinitions } from "../../helpers/ObjectiveRules";
import {
  objectiveGoalGroups,
  objectiveStatusText,
} from "../../helpers/ObjectivePresentation";
import {
  legacyCompletedMonths,
  legacyMonthOffset,
} from "../../helpers/LegacyCampaign";
import { ScoreProjectionType } from "../../helpers/ScoreProjection";
import { useAppSelector } from "../../Store";
import GameCard from "./GameCard";

import ChartFinances from "./ChartFinances";
import CoopScoreOutlook from "./CoopScoreOutlook";
import type { ProjectionView } from "../../helpers/Projection";
import {
  scenarioLossSummary,
  scenarioScoreProjection,
} from "./ScenarioOutlook";
import {
  projectMission,
  MissionProjection,
} from "../../helpers/MissionProjection";
import {
  projectionReady,
  readProjection,
  requestProjection,
  subscribeProjection,
} from "./DeferredProjection";

const SCORE_POINT_TOOLTIP = {
  hideForecastNotes: true,
  formatValue: (formatted: number | string) =>
    `${formatted} ${Math.abs(Number(formatted)) === 1 ? "point" : "points"}`,
};

function useScenarioForecast(
  game: GameType,
  enabled: boolean,
): ProjectionView | undefined {
  const [, refresh] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(
    () => (enabled ? subscribeProjection(refresh) : undefined),
    [enabled],
  );
  const now = currentTick(game);
  const ended =
    legacyCompletedMonths(game) >= (activeScenario(game)?.durationMonths ?? 0);
  const ready = enabled && projectionReady(game);
  React.useEffect(() => {
    if (enabled && now && !ended && !ready) requestProjection(game, now);
  }, [game, now, ended, ready, enabled]);
  if (!enabled || !now || ended || (!ready && typeof Worker !== "undefined"))
    return undefined;
  return readProjection(game, now);
}

/**
 * The run's score so far, drawn month by month, and where it is heading if the forecast holds,
 * including the rate in force now: one solid line for the record, one fainter dashed one for the
 * projection, meeting at today.
 */
function ScoreOutlook(props: {
  projection: ScoreProjectionType | null;
  history: GameType["monthlyHistory"];
  game: GameType;
  outlook: MissionProjection | undefined;
  updating: boolean;
}): React.JSX.Element {
  // Keep the completed chart, figures and outcome together while the worker refreshes them.
  const completed = React.useRef<typeof props>();
  React.useEffect(() => {
    if (!props.updating) completed.current = props;
  }, [props]);
  const { projection, history, game, outlook } =
    props.updating && completed.current ? completed.current : props;
  const offset = legacyMonthOffset(game);
  const timeline = React.useMemo(() => {
    if (!projection)
      return [
        {
          month: game.startingYear * 12 + offset,
          year: game.startingYear + Math.floor((offset - 1) / 12),
          value: 0,
          projected: false,
        },
      ];
    const last = history[0];
    const first = last
      ? last.year * 12 + last.month - projection.actual.length + 1
      : game.startingYear * 12 + offset;
    const point = (index: number, value: number, projected: boolean) => {
      const month = first + index;
      const format = projected ? formatForecastNumber : formatScore;
      const details = () =>
        Object.entries(projection.breakdowns[index])
          .map(
            ([category, points = 0]) =>
              `${scoreLabel(category)}: ${points > 0 ? "+" : ""}${format(points)}`,
          )
          .join("\n");
      return {
        month,
        year: Math.floor((month - 1) / 12),
        value,
        projected,
        details,
      };
    };
    return [
      ...projection.actual.map((value, i) => point(i, value, false)),
      ...projection.projected.map((value, i) =>
        point(projection.actual.length + i, value, true),
      ),
    ];
  }, [projection, history, game.startingYear, offset]);
  const campaignTotal = React.useMemo(
    () =>
      game.campaign
        ? totalScore(legacyCampaignScore(game.monthlyHistory))
        : undefined,
    [game.campaign, game.monthlyHistory],
  );
  const current = projection?.actual.at(-1) ?? 0;
  const change = projection ? projection.final - current : 0;
  const duration = activeScenario(game)!.durationMonths;
  const ended = legacyCompletedMonths(game) >= duration;
  const loss = scenarioLossSummary(
    game,
    outlook,
    useCurrency(currencyForLocation(game.location, game.startingYear)),
  );
  const warningSpans = React.useMemo<Array<[number, number]>>(
    () =>
      loss.firstMonth === undefined
        ? []
        : [
            [
              loss.firstMonth * MINUTES_PER_MONTH,
              (offset + duration) * MINUTES_PER_MONTH,
            ],
          ],
    [loss.firstMonth, duration, offset],
  );
  const domain = React.useMemo<[number, number]>(
    () => [
      offset * MINUTES_PER_MONTH,
      (offset + duration - 1) * MINUTES_PER_MONTH,
    ],
    [duration, offset],
  );
  // The chart's height scales with its width, so a phone needs more to keep its axis readable
  const phone = useMediaQuery("(max-width: 599px)");
  return (
    <Box
      component="section"
      aria-labelledby="scenario-outlook-title"
      className="scenarioOutlook"
    >
      <Box className="scenarioOutlookHeading">
        <Typography
          id="scenario-outlook-title"
          variant="subtitle1"
          component="h3"
          sx={{ fontWeight: 600 }}
        >
          Score outlook
        </Typography>
        {props.updating && (
          <Box
            component="span"
            role="status"
            aria-label="Updating score outlook"
            className="scenarioOutlookUpdating"
          >
            Updating...
            <CircularProgress
              size="0.75rem"
              color="inherit"
              aria-hidden="true"
            />
          </Box>
        )}
      </Box>
      {campaignTotal !== undefined && (
        <Typography variant="body2">
          Campaign score so far · {formatScore(campaignTotal)}
        </Typography>
      )}
      <Box component="dl" className="scenarioOutlookFigures">
        <div>
          <dt>
            {game.campaign ? "This term" : ended ? "Final score" : "Score now"}
          </dt>
          <dd>{formatScore(current)}</dd>
        </div>
        {!ended && (
          <div>
            {/* A projected loss ends the run early, so the full-term score is hypothetical */}
            <dt>
              {outlook?.status === "loss"
                ? "If the run continued"
                : game.campaign
                  ? "Projected term score"
                  : "Projected final"}
            </dt>
            <dd>
              {projection ? formatForecastNumber(projection.final) : "—"}
              {change !== 0 && (
                <Box
                  component="span"
                  className="scenarioOutlookChange"
                  data-direction={change > 0 ? "up" : "down"}
                  sx={{ color: change > 0 ? "success.main" : "error.main" }}
                >
                  {change > 0 ? "+" : "−"}
                  {formatForecastNumber(Math.abs(change))}
                </Box>
              )}
            </dd>
          </div>
        )}
      </Box>
      <ChartFinances
        hideTitle
        id="scenarioScoreChart"
        height={phone ? 150 : 120}
        timeline={timeline}
        title="score"
        format={formatScore}
        formatProjected={formatForecastNumber}
        projectedNote="Projected"
        pointTooltip={SCORE_POINT_TOOLTIP}
        startingYear={game.startingYear}
        domain={domain}
        warningSpans={warningSpans}
        warningNote="Projected loss"
      />
      {!ended && outlook && (
        <Typography
          component="div"
          variant="body2"
          role="status"
          aria-label="Scenario forecast"
          className={
            outlook?.status === "loss" ? "insightsWarning" : "scenarioOutcome"
          }
          data-status={outlook?.status ?? "loading"}
        >
          {outlook?.status === "loss" ? (
            <div>
              <strong>Projected loss:</strong>
              <Box
                component="ul"
                sx={{ m: 0, mt: 0.5, pl: 2.5, "& li + li": { mt: 0.5 } }}
              >
                {loss.failures.map((failure) => (
                  <li key={failure.id}>{failure.text}</li>
                ))}
              </Box>
            </div>
          ) : (
            loss.text
          )}
        </Typography>
      )}
    </Box>
  );
}

/**
 * The score chart leads, with loss periods and their causes directly beneath it.
 */
export default function ScenarioDetails(): React.JSX.Element | null {
  const game = useAppSelector((state) => state.game);
  const scroll = useToolScroll<HTMLDivElement>("scenario.scroll");
  const scenario = activeScenario(game);
  if (!scenario) {
    return null;
  }
  return (
    <GameCard className="scenarioDetails" title="Scenario" id="scenarioPane">
      {/* Focusable so a keyboard can scroll it; mostly text, with few controls to tab through */}
      <div
        ref={scroll}
        className="scrollable"
        tabIndex={0}
        role="region"
        aria-label="Scenario details"
      >
        <ScenarioDetailsContent game={game} scenario={scenario} />
      </div>
    </GameCard>
  );
}

function GoalHeading({
  run,
  status,
  label,
  required,
}: {
  run: GameType["runIdentity"] | GameType["location"];
  status?: MissionRequirement["status"];
  label: string;
  required?: boolean;
}) {
  const term = React.useRef<HTMLElement>(null);
  const previous = React.useRef({ run, status });
  const met = status === "completed";
  React.useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { run, status };
    const heading = term.current;
    if (
      !heading ||
      before.run !== run ||
      !met ||
      (before.status !== "pending" && before.status !== "in-progress")
    )
      return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches) return;
    const settle = () => heading.classList.remove("goalJustMet");
    heading.classList.add("goalJustMet");
    // Reducing motion cancels the animation without firing animationend.
    motion.addEventListener("change", settle, { once: true });
    return () => {
      motion.removeEventListener("change", settle);
      settle();
    };
  }, [run, status, met]);

  return (
    <dt
      ref={term}
      aria-live="polite"
      aria-atomic="true"
      aria-relevant="additions"
      onAnimationEnd={(event) =>
        event.currentTarget.classList.remove("goalJustMet")
      }
    >
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        {met ? (
          <>
            <circle cx="10" cy="10" r="10" fill="var(--delta-good)" />
            <path
              d="M5.25 10.1 8.6 13.4 14.8 6.8"
              fill="none"
              stroke="var(--bg-primary)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength="1"
            />
          </>
        ) : (
          <circle
            cx="10"
            cy="10"
            r="9.25"
            stroke="var(--font-color-disabled)"
            strokeWidth="1.5"
            fill="none"
          />
        )}
      </svg>
      <span>{label}</span>
      {required === false && <span className="goalOptional">Optional</span>}
      {met && <span className="goalMet">{objectiveStatusText.completed}</span>}
    </dt>
  );
}

export function ScenarioDetailsContent({
  game,
  scenario,
}: {
  game: GameType;
  scenario: ScenarioType;
}): React.JSX.Element {
  const units = useUnits();
  const currency = useCurrency(
    currencyForLocation(game.location, game.startingYear),
  );
  const location = getScenarioLocation(scenario);
  const mission = getMissionStatus(game, currency);
  const objectives = scenarioObjectiveDefinitions(scenario, game);
  const objectiveIds = new Set(objectives.map((objective) => objective.id));
  // Authored goals always specify required, including optional mod goals.
  // Built-in obligations have no such flag and can share an authored ID.
  const statuses = new Map(
    mission.requirements
      .filter((row) => row.required !== undefined)
      .map(({ id, status }) => [id, status]),
  );
  const goals = [
    ...objectiveGoalGroups(
      objectives,
      game.startingYear,
      scenario.durationMonths,
      legacyMonthOffset(game),
      currency,
    ).map((goal) => ({ ...goal, status: statuses.get(goal.id) })),
    ...mission.requirements
      .filter((row) => row.required === undefined || !objectiveIds.has(row.id))
      .map((requirement) => ({
        ...requirement,
        goals: [requirement.target],
      })),
  ];
  const coop = !!game.multiplayer;
  const forecast = useScenarioForecast(game, !coop);
  const missionProjection = forecast
    ? projectMission(game, forecast, currency)
    : undefined;
  const offset = legacyMonthOffset(game);
  const history = React.useMemo(
    () =>
      offset
        ? game.monthlyHistory.filter(
            (row) =>
              (row.year - game.startingYear) * 12 + row.month - 1 >= offset,
          )
        : game.monthlyHistory,
    [game.monthlyHistory, game.startingYear, offset],
  );
  // Both read only the completed months, which change once a month rather than every tick
  const breakdown = React.useMemo(
    () =>
      history.length > 0
        ? computeScoreBreakdown(
            scenario,
            deriveExpandedSummary(summarizeHistory(history)),
            startingDollarRevenue(history, game.startingYear, game.seed),
          )
        : null,
    [scenario, history, game.startingYear, game.seed],
  );
  const projection = React.useMemo(
    () =>
      coop
        ? null
        : scenarioScoreProjection(
            {
              monthlyHistory: history,
              startingYear: game.startingYear,
              seed: game.seed,
            },
            scenario,
            forecast,
          ),
    [history, game.startingYear, game.seed, scenario, forecast, coop],
  );
  const rules = scoreRuleText(
    scenario.ownership,
    scoredPublicRateTarget(scenario),
    (kg) => formatLargeMassApprox(kg, units),
    currency,
    scenario.id,
  );
  const timeframe = scenario.startingMonth
    ? `${MONTHS[scenario.startingMonth - 1]} ${scenario.startingYear}–${MONTHS[(scenario.startingMonth - 1 + scenario.durationMonths - 1) % 12]} ${scenario.startingYear + Math.floor((scenario.startingMonth - 1 + scenario.durationMonths - 1) / 12)}`
    : `${scenario.startingYear}–${scenario.startingYear + Math.ceil(scenario.durationMonths / 12) - 1}`;
  const facts = [
    { label: "Timeframe", value: timeframe },
    ...(location ? [{ label: "Location", value: location.name }] : []),
    { label: "Difficulty", value: DIFFICULTY_LABELS[game.difficulty] },
    { label: "Ownership", value: `${scenario.ownership}-owned` },
  ];

  return (
    <div className="scenarioDetailsBody">
      {game.multiplayer && <CoopScoreOutlook multiplayer={game.multiplayer} />}
      <div className="scenarioGoalGroup">
        <h3 className="scenarioDetailsName">
          <span>{scenario.name.replace(` (${timeframe})`, "")}</span> ·{" "}
          {timeframe}
        </h3>
        <Box component="section" aria-labelledby="scenario-goals-title">
          <h4 id="scenario-goals-title">Goals</h4>
          {scenario.id === 3 && <CustomerGrowthChallenge />}
          <Box component="dl" className="missionRequirements">
            {goals
              .sort(
                (a, b) =>
                  Number(a.required === false) - Number(b.required === false),
              )
              .map((requirement) => (
                <div
                  key={`${scenario.id}:${requirement.required === undefined ? "builtin" : "objective"}:${requirement.id}`}
                >
                  <GoalHeading
                    run={game.runIdentity ?? game.location}
                    status={requirement.status}
                    label={requirement.label}
                    required={requirement.required}
                  />
                  <Typography
                    component="dd"
                    variant="body2"
                    sx={{ overflowWrap: "anywhere" }}
                  >
                    {requirement.goals.length === 1 ? (
                      requirement.goals[0]
                    ) : (
                      <Box
                        component="ul"
                        sx={{ m: 0, pl: 2.5, "& li + li": { mt: 0.5 } }}
                      >
                        {requirement.goals.map((goal) => (
                          <li key={goal}>{goal}</li>
                        ))}
                      </Box>
                    )}
                  </Typography>
                </div>
              ))}
          </Box>
        </Box>
      </div>
      {!game.multiplayer && (
        <ScoreOutlook
          key={`${game.seed}:${scenario.id}:${game.startingYear}:${offset}`}
          updating={
            !forecast && legacyCompletedMonths(game) < scenario.durationMonths
          }
          projection={projection}
          history={history}
          game={game}
          outlook={missionProjection}
        />
      )}
      <Box component="dl" className="scenarioFacts">
        {facts.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </Box>
      <Box
        component="section"
        aria-labelledby="scenario-score-title"
        className="scenarioBreakdown"
      >
        <Typography
          id="scenario-score-title"
          variant="subtitle1"
          component="h3"
          sx={{ fontWeight: 600 }}
        >
          {game.multiplayer
            ? "Your score breakdown"
            : game.campaign
              ? "Term score breakdown"
              : "Score breakdown"}
        </Typography>
        {breakdown ? (
          <Box component="dl" sx={{ m: 0, mt: 1 }}>
            {Object.entries(breakdown).map(([category, score = 0]) => (
              <Box
                key={category}
                sx={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 2,
                  py: 1,
                  borderTop: "1px solid",
                  borderColor: "divider",
                  typography: "body2",
                }}
              >
                <Box>
                  <Box
                    component="dt"
                    sx={{
                      "&::first-letter": { textTransform: "uppercase" },
                    }}
                  >
                    {scoreLabel(category)}
                  </Box>
                  {rules[category as ScoreCategoryType] && (
                    <Box
                      component="dd"
                      sx={{
                        m: 0,
                        color: "text.secondary",
                        typography: "caption",
                      }}
                    >
                      {rules[category as ScoreCategoryType]}
                    </Box>
                  )}
                </Box>
                <Box
                  component="dd"
                  sx={{
                    m: 0,
                    flexShrink: 0,
                    fontWeight: 600,
                    fontVariantNumeric: "tabular-nums",
                    color:
                      score < 0
                        ? "var(--delta-bad)"
                        : score > 0
                          ? "var(--delta-good)"
                          : "text.secondary",
                  }}
                >
                  {score > 0 ? "+" : ""}
                  {formatScore(score)}
                </Box>
              </Box>
            ))}
          </Box>
        ) : (
          <Typography variant="body2" sx={{ mt: 1, color: "text.secondary" }}>
            Breakdown appears after your first month.
          </Typography>
        )}
      </Box>
    </div>
  );
}
