import * as React from "react";
import AppIcon from "./AppIcon";
import { ChartBarIcon } from "@phosphor-icons/react/dist/csr/ChartBar";
import { FactoryIcon } from "@phosphor-icons/react/dist/csr/Factory";
import { HandshakeIcon } from "@phosphor-icons/react/dist/csr/Handshake";
import type { GameToolType, MapWorkspaceView } from "../../Types";
import ConceptIcon from "./ConceptIcon";

export type GameTool = GameToolType;
export type MapPanelView = Exclude<MapWorkspaceView, "FACILITIES">;
// One letter per tool, taken from the nav label, so a new player can guess a shortcut from the
// name instead of learning a second code
export const GAME_TOOLS: {
  id: GameTool;
  label: string;
  triggerId: string;
  icon: React.ReactElement;
  keys: string[];
}[] = [
  {
    id: "FLEET",
    label: "Fleet",
    triggerId: "fleetNav",
    icon: <AppIcon glyph={FactoryIcon} />,
    keys: ["F"],
  },
  {
    id: "BUILD_GENERATORS",
    label: "Build",
    triggerId: "buildNav",
    icon: <ConceptIcon concept="build" />,
    keys: ["B"],
  },
  {
    id: "AGREEMENTS",
    label: "Agreements",
    triggerId: "agreementsNav",
    icon: <AppIcon glyph={HandshakeIcon} />,
    keys: ["T"],
  },
  {
    id: "PROGRAMS",
    label: "Programs",
    triggerId: "programsNav",
    icon: <ConceptIcon concept="customers" />,
    keys: ["P"],
  },
  {
    id: "INSIGHTS",
    label: "Insights",
    triggerId: "insightsNav",
    icon: <AppIcon glyph={ChartBarIcon} />,
    keys: ["I"],
  },
  {
    id: "EVENTS",
    label: "Events",
    triggerId: "eventsNav",
    // The same calendar the top-bar upcoming-event readout and the event cards wear, so the
    // symbol for "events" is one glyph everywhere.
    icon: <ConceptIcon concept="forecast" color="inherit" />,
    keys: ["E"],
  },
  {
    id: "SCENARIO",
    label: "Scenario",
    triggerId: "scenarioNav",
    icon: <ConceptIcon concept="goal" color="inherit" />,
    keys: ["S"],
  },
];

export function GameNavigationLabel({
  destination,
  children,
}: {
  destination: GameTool;
  children: React.ReactNode;
}): React.JSX.Element {
  const item = GAME_TOOLS.find(({ id }) => id === destination)!;
  return (
    <strong className="gameNavigationLabel">
      <span aria-hidden="true">{item.icon}</span>
      {children}
    </strong>
  );
}
