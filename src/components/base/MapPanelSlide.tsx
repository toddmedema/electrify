import * as React from "react";
import { useMediaQuery } from "@mui/material";
import { CSSTransition } from "react-transition-group";
import { SIDE_TOOL_MIN_WIDTH } from "../../WorkspaceLayout";
import { useGameWorkspaceLayout } from "./GameWorkspaceContext";
import { focusMapPanelEntry } from "./MapPanelWindow";

const SLIDE_MS = 160;

/** Let a closed map panel finish moving while immediately removing its controls from input. */
export default function MapPanelSlide({
  in: present,
  onExited,
  pinned,
  children,
}: {
  in?: boolean;
  onExited?: () => void;
  pinned?: boolean;
  children: React.ReactNode;
}) {
  const layout = useGameWorkspaceLayout();
  const compact = useMediaQuery("(max-width: 699px), (pointer: coarse)");
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const sheet =
    compact && !!layout && layout.effectiveWidth < SIDE_TOOL_MIN_WIDTH;
  const node = React.useRef<HTMLDivElement>(null);
  const wasPresent = React.useRef(present);
  React.useLayoutEffect(() => {
    const wrapper = node.current;
    wrapper?.toggleAttribute("inert", present === false);
    // A panel reopened during its slide keeps the same mounted controls.
    if (present && wasPresent.current === false) {
      const project = wrapper?.querySelector(
        ".tileWorkspaceProject,.tileWorkspaceBuilding",
      );
      focusMapPanelEntry(
        wrapper?.querySelector<HTMLElement>(".gameToolTitle"),
        project?.querySelector<HTMLElement>(".gameToolBody"),
        project?.classList.contains("tileWorkspaceBuilding"),
      );
    }
    wasPresent.current = present;
  }, [present]);
  return (
    <CSSTransition
      nodeRef={node}
      in={present}
      onExited={onExited}
      classNames="mapPanelSlide"
      timeout={SLIDE_MS}
      enter={!reduceMotion && !pinned}
      exit={sheet && !reduceMotion}
      mountOnEnter
      unmountOnExit
    >
      <div
        ref={node}
        className="mapPanelSlide"
        aria-hidden={present === false || undefined}
        data-sheet={sheet || undefined}
        data-leaving={present === false || undefined}
      >
        {children}
      </div>
    </CSSTransition>
  );
}
