import { currencyForLocation } from "../../helpers/Currency";
import { useCurrency } from "./CurrencyContext";
import { HeaderTools, type HeaderToolsProps } from "./Navigation";
import { currentTick } from "../../helpers/GameSelectors";
import { topBarForecastEndMinute } from "../../helpers/Projection";
import * as React from "react";
import { Button, useMediaQuery } from "@mui/material";
import { TooltipGroup } from "./ThemedTooltip";
import { EvidenceTargetType, GameType } from "../../Types";
import {
  getMissionStatus,
  selectMissionRisk,
} from "../../helpers/MissionStatus";
import type { MissionRisk } from "../../helpers/MissionStatus";
import { TICK_MINUTES } from "../../Constants";
import {
  ActiveEventGroupType,
  UpcomingStoryEventType,
} from "../views/StoryEventSelectors";
import StatusReadout from "./StatusReadout";
import {
  projectionReady,
  requestProjection,
  signature,
  subscribeProjection,
} from "./DeferredProjection";

type MissionStatus = ReturnType<typeof getMissionStatus>;

// Risks selectMissionRisk returns before it reads the top-bar forecast.
function readsProjection(risk: MissionRisk | undefined): boolean {
  return !(
    risk &&
    (risk.id === "shortage" ||
      risk.id === "cash" ||
      risk.id.startsWith("objective:"))
  );
}

/**
 * Whether selectMissionRisk will return one of those early risks for this state: the same cheap
 * conditions it checks before the runway. When one holds, it returns without reading the
 * projection, so calling it costs nothing even while the projection is stale.
 */
function earlyRiskDue(game: GameType, mission: MissionStatus): boolean {
  const now = currentTick(game);
  if (
    now &&
    now.minute <= game.date.minute &&
    game.date.minute - now.minute < TICK_MINUTES &&
    (now.supplyW < now.demandW || now.cash < 0)
  ) {
    return true;
  }
  return mission.requirements.some(
    (row) =>
      row.status === "failed" && row.required !== false && row.definition,
  );
}

/**
 * selectMissionRisk, kept off the frame that invalidates the projection behind its runway check
 * (see DeferredProjection).
 *
 * The early risks (a shortage or negative cash now, a missed objective) are always
 * judged against the current state: when one is due,
 * selectMissionRisk runs as usual, since it returns before the runway check. Only when none is
 * due and the projection is stale does the previous risk stay up while the new projection is
 * computed in a worker. Until it arrives after a rollover or a rate change, only what comes
 * after the early checks can be stale: the runway warning, and the upcoming-event notice it would
 * otherwise give way to. A previous early risk that has since cleared is not kept, since it is no
 * longer true; it clears while the worker computes its replacement. On first render the
 * headline remains visible while the worker prepares the runway forecast.
 *
 * earlyRiskDue mirrors selectMissionRisk's early checks. If those ever change without it, the
 * cost is a stale frame or a synchronous projection, never a wrong settled result.
 */
function useMissionRisk(
  game: GameType,
  mission: MissionStatus,
  upcoming: UpcomingStoryEventType[],
  enabled = true,
): MissionRisk | undefined {
  const scope = game.runIdentity ?? game.location ?? game.monthlyHistory;
  const last = React.useRef<{
    risk: MissionRisk | undefined;
    scope: unknown;
    month: number;
  }>();
  const [, landed] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(
    () => (enabled ? subscribeProjection(landed, "top-bar") : undefined),
    [enabled],
  );
  const now = currentTick(game);
  const defer =
    enabled &&
    !!now &&
    game.date.minute < topBarForecastEndMinute(game) &&
    (!!last.current || typeof Worker !== "undefined") &&
    !projectionReady(game, "top-bar") &&
    !earlyRiskDue(game, mission);
  const previousRisk =
    last.current?.scope === scope &&
    last.current.month <= game.date.monthsElapsed &&
    readsProjection(last.current?.risk)
      ? last.current?.risk
      : undefined;
  const risk = !enabled
    ? undefined
    : defer
      ? previousRisk
      : selectMissionRisk(game, upcoming, mission, signature(game));
  React.useEffect(() => {
    if (!enabled) return;
    last.current = { risk, scope, month: game.date.monthsElapsed };
    if (defer && now) requestProjection(game, now, "top-bar");
  });
  return risk;
}

/** Prioritize active events or goal risks while keeping mission timing available for drill-down.
 * Shared couch presentation uses eventsOnly to prevent one company's finances becoming match news. */
export default function MissionSummary({
  game,
  upcoming = [],
  activeEvents = [],
  onEvidence,
  headerTools,
  eventsOnly = false,
  gridSupplyRiskVisible = false,
}: {
  game: GameType;
  upcoming?: UpcomingStoryEventType[];
  activeEvents?: ActiveEventGroupType[];
  onEvidence?: (target: EvidenceTargetType) => void;
  headerTools?: HeaderToolsProps;
  /** The shared couch bar reports common events, rather than one company's risk. */
  eventsOnly?: boolean;
  /** The actionable grid status already owns this supply forecast warning. */
  gridSupplyRiskVisible?: boolean;
}) {
  const currency = useCurrency(
    currencyForLocation(game.location, game.startingYear),
  );
  const mission = getMissionStatus(game, currency);
  const goal = eventsOnly ? undefined : mission.headline;
  const goalId = React.useId();
  const calculatedRisk = useMissionRisk(game, mission, upcoming, !eventsOnly);
  const companyRisk =
    gridSupplyRiskVisible && calculatedRisk?.id.startsWith("supply-plan:")
      ? undefined
      : calculatedRisk;
  const nextEvent = eventsOnly
    ? upcoming
        .filter(
          (event) =>
            event.startsMinute !== undefined &&
            event.startsMinute > game.date.minute,
        )
        .slice()
        .sort(
          (a, b) =>
            a.startsMinute! - b.startsMinute! || a.key.localeCompare(b.key),
        )[0]
    : undefined;
  const risk = eventsOnly
    ? nextEvent
      ? {
          id: `event:${nextEvent.key}`,
          label: `Announced event: ${nextEvent.title || nextEvent.label}`,
          shortLabel: `Upcoming: ${nextEvent.title || nextEvent.label}`,
          target: { card: "EVENTS" as const, eventKey: nextEvent.key },
        }
      : undefined
    : companyRisk;
  const phone = useMediaQuery("(max-width:599px)", { noSsr: true });
  // The grid readout beside this already reports a shortage happening right now.
  const active = activeEvents[0];
  const shownRisk =
    active && (!risk || risk.id.startsWith("event:") || risk.id === "shortage")
      ? {
          id: `active:${active.key}`,
          shortLabel: `Active: ${active.title}${activeEvents.length > 1 ? ` +${activeEvents.length - 1}` : ""}`,
          label: activeEvents
            .map((event) => `${event.title}, ${event.throughLabel}`)
            .join("; "),
          target: { card: "EVENTS" as const, eventKey: active.key },
        }
      : risk && risk.id !== "shortage"
        ? risk
        : undefined;
  // Upcoming events are news to act on (a blue calendar beside body-contrast text); every
  // other risk threatens the goal (amber).
  const warning =
    shownRisk &&
    !shownRisk.id.startsWith("event:") &&
    !shownRisk.id.startsWith("active:");
  const eventsOpen = headerTools?.openTools.includes("EVENTS");
  const lastOpenedNotice = React.useRef<string>();
  React.useEffect(() => {
    if (!eventsOpen) lastOpenedNotice.current = undefined;
  }, [eventsOpen]);
  // The stable risk identity, not changing tick values, owns the polite announcement.
  // Phones keep the room for the event's name.
  const shortLabel = phone
    ? shownRisk?.shortLabel.replace(/^Upcoming: /, "Next: ")
    : shownRisk?.shortLabel;
  const announcement = React.useMemo(
    () => shownRisk?.label || "",
    [shownRisk?.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const term =
    mission.monthsRemaining === 0
      ? "Term complete"
      : `${mission.monthsRemaining} ${mission.monthsRemaining === 1 ? "month" : "months"} left`;
  const tooltip = goal
    ? `${goal.label}: ${goal.current}. ${goal.target}${goal.target.endsWith(".") ? "" : "."} ${goal.timing}`
    : undefined;
  const content = (
    <span className="missionTerm" id={headerTools ? goalId : undefined}>
      <span className="missionTime">{term}</span>{" "}
      {goal && (
        <span
          className="missionSummaryHeadline"
          id={headerTools ? undefined : goalId}
        >
          {goal.compact}
        </span>
      )}
    </span>
  );
  const riskButton = shownRisk && (
    <StatusReadout
      className={`missionRiskButton${warning ? "" : " missionRiskEvent"}`}
      textClassName="missionRiskText"
      concept={warning ? "danger" : "forecast"}
      color={warning ? "inherit" : "primary"}
      aria-label={`${shownRisk.shortLabel}. ${shownRisk.label}`}
      data-themed-tooltip={shownRisk.label}
      onClick={() => onEvidence?.(shownRisk.target)}
    >
      {shortLabel}
    </StatusReadout>
  );
  return (
    <div
      className={`missionSummary${warning ? " statusWarning" : ""}`}
      aria-label="Mission progress"
    >
      <TooltipGroup>
        <div className="missionSummaryCopy">
          {headerTools ? (
            <HeaderTools
              {...headerTools}
              event={
                shownRisk && !warning
                  ? {
                      text: shortLabel ?? shownRisk.shortLabel,
                      description: shownRisk.label,
                      onClick: (displayedEventKey) => {
                        const target = shownRisk.target;
                        if (
                          eventsOpen &&
                          lastOpenedNotice.current === shownRisk.id &&
                          typeof target === "object" &&
                          target.card === "EVENTS" &&
                          target.eventKey !== undefined &&
                          target.eventKey === displayedEventKey
                        ) {
                          headerTools.onToggle("EVENTS");
                        } else {
                          lastOpenedNotice.current = shownRisk.id;
                          onEvidence?.(target);
                        }
                      },
                    }
                  : undefined
              }
              warning={warning && riskButton}
              scenario={{ content, descriptionId: goalId, tooltip }}
            />
          ) : (
            <>
              {riskButton}
              <Button
                className="missionSummaryMonths"
                color="primary"
                aria-label={term}
                aria-describedby={goal ? goalId : undefined}
                data-themed-tooltip={tooltip}
                onClick={() => onEvidence?.("mission-details")}
              >
                {content}
              </Button>
            </>
          )}
        </div>
      </TooltipGroup>
      <span className="srOnly" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
