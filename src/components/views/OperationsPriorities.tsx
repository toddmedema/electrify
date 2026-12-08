import * as React from "react";
import { Button, Menu, MenuItem, Typography } from "@mui/material";
import AppIcon from "../base/AppIcon";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { PushPinIcon } from "@phosphor-icons/react/dist/csr/PushPin";
import { EvidenceTargetType, GameType } from "../../Types";
import { getMissionStatus } from "../../helpers/MissionStatus";
import { getStorageJson, setStorageKeyValue } from "../../LocalStorage";
import ConceptIcon from "../base/ConceptIcon";
import EventCard from "../base/EventCard";
import StoryEventCard from "./StoryEventCard";
import { UpcomingStoryEventType } from "./StoryEventSelectors";
import "./OperationsPriorities.scss";

interface Props {
  game: GameType;
  upcoming: UpcomingStoryEventType[];
  onHoldUpcoming: (event?: UpcomingStoryEventType) => void;
  onEvidence: (target: EvidenceTargetType) => void;
}

const GOAL_STATUS = {
  pending: "Upcoming",
  "in-progress": "In progress",
  completed: "Met",
  failed: "Failed",
  unknown: "Not yet verified",
  waived: "Waived",
};

export function goalEvidence(id: string): EvidenceTargetType {
  if (id === "cash") return "finances";
  if (id === "reliability" || id === "survival") return "supply-demand";
  return "mission-details";
}

/**
 * An overview of decisions still in play. It reads the game's existing requirements and authored
 * announcements; it never generates another economic forecast. The grid's current state lives in
 * the top bar's status readout, so it is not repeated here.
 */
export default function OperationsPriorities({
  game,
  upcoming,
  onHoldUpcoming,
  onEvidence,
}: Props) {
  const mission = getMissionStatus(game);
  const preferenceKey = `operationsGoals:${game.scenarioId}`;
  const [pinned, setPinned] = React.useState<string[]>(() => {
    // Every goal shows until the player chooses otherwise; a hidden one can still end the run.
    const initial = mission.requirements.map((goal) => goal.id);
    const stored = getStorageJson<unknown[]>(preferenceKey, initial);
    return Array.isArray(stored)
      ? mission.requirements
          .filter((goal) => stored.includes(goal.id))
          .map((goal) => goal.id)
      : initial;
  });
  React.useEffect(() => {
    setStorageKeyValue(preferenceKey, pinned);
  }, [preferenceKey, pinned]);
  const [goalAnchor, setGoalAnchor] = React.useState<HTMLElement | null>(null);
  return (
    <div className="operationsPriorities" data-operations-priorities>
      <section
        aria-labelledby="operationsGoalsTitle"
        className="eventLogSection"
      >
        <header className="eventLogSectionHeader">
          <Typography
            id="operationsGoalsTitle"
            component="h3"
            variant="subtitle2"
          >
            Goals
          </Typography>
          <Button
            className="eventLogSectionAction"
            size="small"
            startIcon={<AppIcon glyph={PushPinIcon} fontSize="small" />}
            onClick={(event) => setGoalAnchor(event.currentTarget)}
            aria-label="Choose pinned goals"
            aria-haspopup="menu"
            aria-expanded={!!goalAnchor}
          >
            Pin
          </Button>
        </header>
        <Menu
          transitionDuration={0}
          anchorEl={goalAnchor}
          open={!!goalAnchor}
          onClose={() => setGoalAnchor(null)}
          slotProps={{
            list: {
              "aria-label": "Pinned goals",
              sx: {
                "& .MuiMenuItem-root": {
                  minHeight: "var(--control-size, 40px)",
                  "@media (pointer: coarse)": {
                    minHeight: "max(44px, var(--control-size, 44px))",
                  },
                },
              },
            },
          }}
        >
          {mission.requirements.map((goal) => (
            <MenuItem
              key={goal.id}
              role="menuitemcheckbox"
              aria-checked={pinned.includes(goal.id)}
              onClick={() =>
                setPinned((previous) =>
                  previous.includes(goal.id)
                    ? previous.filter((id) => id !== goal.id)
                    : [...previous, goal.id],
                )
              }
            >
              <span className="operationsPinCheck">
                {pinned.includes(goal.id) && (
                  <AppIcon glyph={CheckIcon} weight="bold" fontSize="small" />
                )}
              </span>
              {goal.label}
              {goal.required === false ? " · Optional" : ""}
            </MenuItem>
          ))}
        </Menu>
        <ul className="eventLogList operationsGoals">
          {pinned.map((id) => {
            const goal = mission.requirements.find((item) => item.id === id);
            if (!goal) return null;
            return (
              <EventCard
                key={id}
                // A failed goal is harmful, so it takes the same red edge as a critical event.
                className={`status-${goal.status}${goal.status === "failed" ? " importance-CRITICAL" : ""}`}
                icon={<ConceptIcon concept="goal" fontSize="small" />}
                heading={`${goal.label}${goal.required === false ? " · Optional" : ""}`}
                // The always-on system goals never complete, so their "In progress"
                // and "Not yet verified" states add nothing; only a failure is news.
                meta={
                  goal.id === "cash" || goal.id === "survival"
                    ? goal.status === "failed"
                      ? GOAL_STATUS[goal.status]
                      : undefined
                    : GOAL_STATUS[goal.status]
                }
                onActivate={() => onEvidence(goalEvidence(id))}
                tooltip={`${goal.target}${goal.target.endsWith(".") ? "" : "."} ${goal.timing}`}
              >
                {goal.definition && (
                  <span className="operationsGoalTarget">
                    {goal.definition}
                  </span>
                )}
                {goal.current}
                <span className="operationsGoalTarget">{goal.target}</span>
              </EventCard>
            );
          })}
        </ul>
        {pinned.length === 0 && (
          <Typography
            className="eventLogEmpty"
            variant="body2"
            color="textSecondary"
          >
            Pin a goal to keep it in view.
          </Typography>
        )}
      </section>

      <section
        aria-labelledby="operationsNextTitle"
        className="eventLogSection"
      >
        <header className="eventLogSectionHeader">
          <Typography
            id="operationsNextTitle"
            component="h3"
            variant="subtitle2"
          >
            Upcoming
          </Typography>
        </header>
        {upcoming.length ? (
          <ul className="eventLogList">
            {upcoming.map((event) => (
              <StoryEventCard
                key={event.key}
                className="upcoming"
                event={event}
                data-event-key={event.key}
                onPointerEnter={({ currentTarget }) => {
                  const active = document.activeElement;
                  // Moving the pointer over the replacement must preserve keyboard focus
                  // on the held announcement until the player moves it themselves.
                  if (
                    currentTarget.contains(active) ||
                    !currentTarget.parentElement?.contains(active)
                  )
                    onHoldUpcoming(event);
                }}
                onPointerLeave={(pointer) => {
                  if (
                    !pointer.currentTarget.parentElement?.contains(
                      document.activeElement,
                    )
                  )
                    onHoldUpcoming();
                }}
                onFocus={() => onHoldUpcoming(event)}
                onBlur={(focus) => {
                  if (!focus.currentTarget.matches(":hover")) onHoldUpcoming();
                }}
                onActivate={() =>
                  onEvidence({ card: "INSIGHTS", eventKey: event.key })
                }
              />
            ))}
          </ul>
        ) : (
          <Typography
            className="eventLogEmpty"
            variant="body2"
            color="textSecondary"
          >
            No announced events ahead.
          </Typography>
        )}
      </section>
    </div>
  );
}
