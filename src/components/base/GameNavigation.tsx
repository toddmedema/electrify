import * as React from "react";
import AppIcon from "./AppIcon";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/dist/csr/ClockCounterClockwise";
import { ChartBarIcon } from "@phosphor-icons/react/dist/csr/ChartBar";
import { FactoryIcon } from "@phosphor-icons/react/dist/csr/Factory";
import { HandshakeIcon } from "@phosphor-icons/react/dist/csr/Handshake";
import type { GameToolType, MapWorkspaceView } from "../../Types";
import ConceptIcon from "./ConceptIcon";

export type GameTool = GameToolType;
export type MapPanelView = Exclude<MapWorkspaceView, "FACILITIES">;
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
    keys: ["Q", "F"],
  },
  {
    id: "AGREEMENTS",
    label: "Trade",
    triggerId: "agreementsNav",
    icon: <AppIcon glyph={HandshakeIcon} />,
    keys: ["W", "A"],
  },
  {
    id: "EVENTS",
    label: "Events",
    triggerId: "eventsNav",
    icon: <AppIcon glyph={ClockCounterClockwiseIcon} />,
    keys: ["E"],
  },
  {
    id: "PROGRAMS",
    label: "Programs",
    triggerId: "programsNav",
    icon: <ConceptIcon concept="customers" />,
    keys: ["R", "P"],
  },
  {
    id: "INSIGHTS",
    label: "Insights",
    triggerId: "insightsNav",
    icon: <AppIcon glyph={ChartBarIcon} />,
    keys: ["T", "I"],
  },
  {
    id: "SCENARIO",
    label: "Scenario",
    triggerId: "scenarioNav",
    icon: <ConceptIcon concept="goal" />,
    keys: ["Y", "S"],
  },
  {
    id: "BUILD_GENERATORS",
    label: "Build",
    triggerId: "buildNav",
    icon: <ConceptIcon concept="build" />,
    keys: ["B"],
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
