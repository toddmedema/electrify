import * as React from "react";
import { Badge, Button } from "@mui/material";
import { Tooltip } from "./ThemedTooltip";

import { useAppSelector } from "../../Store";
import { CardNameType } from "../../Types";
import { getScenario } from "../../data/Scenarios";
import { GAME_TOOLS, type GameTool } from "./GameNavigation";
import useDockLabels from "./useDockLabels";
import {
  controllerReplacesPointer,
  useControllerInput,
} from "../../desktop/InputPresentation";
import { selectTutorialActions } from "../../reducers/Tutorial";

export function gameToolForCard(card: CardNameType): GameTool | undefined {
  // Old in-session destinations still resolve, without opening a retired Build tab.
  if (card === "BUILD_INTERTIES") return "AGREEMENTS";
  return card.startsWith("BUILD_")
    ? "BUILD_GENERATORS"
    : GAME_TOOLS.find((tool) => tool.id === card)?.id;
}

function useEventStatus() {
  const unreadEvents = useAppSelector(
    (state) =>
      (state.game.eventLog[0]?.id || 0) > state.game.eventLogReadThroughId,
  );
  const emergency = useAppSelector((state) =>
    state.game.worldEvents.active.some(
      (event) =>
        event.importance === "CRITICAL" &&
        event.startsMinute <= state.game.date.minute &&
        event.endsMinute > state.game.date.minute,
    ),
  );
  return { unreadEvents, emergency };
}

// Tools that own a dedicated top-bar readout (the events notice on the left, the scenario tool on
// the right) and therefore stay out of the bottom dock.
const headerTools = GAME_TOOLS.filter(
  ({ id }) => id === "EVENTS" || id === "SCENARIO",
);

export interface HeaderToolsProps {
  openTools: GameTool[];
  onToggle: (tool: GameTool) => void;
}

interface HeaderReadouts {
  event?: {
    text: string;
    description: string;
    onClick: (displayedEventKey?: string) => void;
  };
  warning?: React.ReactNode;
  scenario?: {
    content: React.ReactNode;
    descriptionId: string;
    tooltip?: string;
  };
}

/** Keep the same triggers mounted as notices and alerts come and go. */
export function HeaderTools({
  openTools,
  onToggle,
  event,
  warning,
  scenario,
}: HeaderToolsProps & HeaderReadouts) {
  const { labelId, fromTouch, buttonLabels, dockLabels } =
    useDockLabels<HTMLDivElement>();
  const actions = useAppSelector(selectTutorialActions);
  const tutorial = useAppSelector(
    ({ game }) =>
      !!getScenario(game.scenarioId, game.customScenario)?.tutorialSteps,
  );
  // EventLog acknowledges the focus request, but navigation retains its destination.
  const displayedEventKey = useAppSelector(({ card }) =>
    card.storyTarget?.card === "EVENTS" ? card.storyTarget.eventKey : undefined,
  );
  const { unreadEvents, emergency } = useEventStatus();
  const visible = headerTools.filter(
    ({ id }) =>
      (!tutorial || id !== "SCENARIO") && (!actions || actions.includes(id)),
  );
  if (!visible.length) return null;
  return (
    <div
      className="gameStatusTools"
      role="group"
      aria-label="Game status tools"
      {...dockLabels}
    >
      {visible.map((tool) => {
        const events = tool.id === "EVENTS";
        const open = openTools.includes(tool.id);
        const status = events
          ? [emergency && "Ongoing emergency", unreadEvents && "Unread events"]
              .filter(Boolean)
              .join(" ")
          : "";
        const notice = events ? event : undefined;
        const term = events ? undefined : scenario;
        const description = [status, notice?.description]
          .filter(Boolean)
          .join(" ");
        const details = term?.tooltip;
        return (
          <React.Fragment key={tool.id}>
            {!events && warning}
            <Tooltip
              open={labelId === tool.triggerId && (!details || fromTouch)}
              disableHoverListener
              disableFocusListener
              disableTouchListener
              disableInteractive
              title={
                description && !fromTouch
                  ? `${tool.label} · ${description}`
                  : tool.label
              }
            >
              <Button
                {...buttonLabels}
                id={tool.triggerId}
                className={
                  events
                    ? `mapEventStatus${notice ? " statusReadout missionRiskButton missionRiskEvent" : ""}`
                    : `mapScenarioStatus${term ? " missionSummaryMonths" : ""}`
                }
                color="primary"
                data-emergency={events && emergency}
                aria-label={tool.label}
                aria-keyshortcuts={tool.keys.join(" ")}
                aria-describedby={
                  description ? "eventStatusLabel" : term?.descriptionId
                }
                data-themed-tooltip={details}
                aria-expanded={open}
                aria-controls={open ? `tool-${tool.id}` : undefined}
                data-game-destination={tool.id}
                onClick={
                  notice
                    ? () => notice.onClick(displayedEventKey)
                    : () => onToggle(tool.id)
                }
              >
                {events ? (
                  <>
                    <Badge
                      color="primary"
                      variant="dot"
                      invisible={!unreadEvents}
                    >
                      {tool.icon}
                    </Badge>
                    {notice && (
                      <span className="statusReadoutText missionRiskText">
                        {notice.text}
                      </span>
                    )}
                    {description && (
                      <span className="srOnly" id="eventStatusLabel">
                        {description}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    {term?.content}
                    {tool.icon}
                  </>
                )}
              </Button>
            </Tooltip>
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** Map tool actions, with labels that follow the player's input device and tutorial progress. */
export default function Navigation({
  openTools,
  onToggle,
  buildDestination,
  showMapBuild,
}: {
  buildDestination?: CardNameType;
  showMapBuild: boolean;
  openTools: GameTool[];
  onToggle: (tool: GameTool) => void;
}) {
  const controllerInput = useControllerInput();
  const tutorialActions = useAppSelector(selectTutorialActions);
  const { labelId, fromTouch, buttonLabels, dockLabels } = useDockLabels();
  const offers = useAppSelector(
    ({ game }) =>
      game.multiplayer?.peers?.filter(
        ({ trading, retired }) =>
          !retired &&
          trading?.season &&
          !trading.season.accepted &&
          trading.side !== trading.season.proposer &&
          trading.season.end >= game.date.monthsElapsed,
      ).length ?? 0,
  );
  const tutorialDock = !!tutorialActions;
  const showLabels = window.electrifyCouch?.role !== "seat";
  const tools = GAME_TOOLS.filter(
    (tool) =>
      !headerTools.includes(tool) &&
      (showMapBuild || tool.id !== "BUILD_GENERATORS") &&
      (!tutorialActions || tutorialActions.includes(tool.id)),
  );
  if (!tools.length) return null;
  return (
    <nav
      id="navfooter"
      className="gameActionDock"
      data-tutorial-dock={tutorialDock || undefined}
      aria-label="Game actions"
      {...dockLabels}
    >
      {tools.map((tool) => {
        const open = openTools.includes(tool.id);
        const pending = tool.id === "AGREEMENTS" && offers > 0;
        const label =
          fromTouch || (controllerInput && controllerReplacesPointer())
            ? tool.label
            : `${tool.label} (${tool.keys.join(", ")})`;
        return (
          <Tooltip
            key={tool.id}
            title={pending ? `${label} · Incoming offer` : label}
            placement="top"
            open={labelId === tool.triggerId}
            disableHoverListener
            disableFocusListener
            disableTouchListener
            disableInteractive
          >
            <Button
              disableRipple
              id={tool.triggerId}
              {...buttonLabels}
              className={`gameDockAction ${tool.id === "BUILD_GENERATORS" ? "button-buildFacility gameDockBuild" : ""}${open ? " gameDockActionOpen" : ""}`}
              aria-expanded={open}
              aria-description={pending ? "Incoming trade offer" : undefined}
              aria-label={tool.label}
              aria-keyshortcuts={tool.keys.join(" ")}
              aria-controls={open ? `tool-${tool.id}` : undefined}
              data-game-destination={
                tool.id === "BUILD_GENERATORS" ? buildDestination : tool.id
              }
              onClick={() => onToggle(tool.id)}
            >
              {pending ? (
                <Badge
                  color="primary"
                  badgeContent={offers}
                  aria-label="Incoming trade offers"
                >
                  {tool.icon}
                </Badge>
              ) : (
                tool.icon
              )}
              {showLabels && (
                <span className="gameDockLabel" aria-hidden>
                  {tool.label}
                </span>
              )}
            </Button>
          </Tooltip>
        );
      })}
    </nav>
  );
}
