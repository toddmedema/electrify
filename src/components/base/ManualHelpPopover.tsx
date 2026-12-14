import "./ManualHelpPopover.scss";
import "./ManualContent.scss";
import * as React from "react";
import { IconButton, Popover, Typography } from "@mui/material";
import AppIcon from "./AppIcon";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import {
  MANUAL_ENTRIES,
  ManualEntryTitleType,
  ManualSectionType,
} from "./ManualEntries";
import { ManualEntryNavigation } from "./ManualEntryLink";
import { useControllerInput } from "../../desktop/InputPresentation";
import { useScreenEdgeMargin } from "../../ScreenEdgePadding";
import { focusInitialControllerDialogAction } from "./dialogFocus";

// The term the player tapped. A DOM node has no place in the store, so it lives here beside the
// popover that reads it; ManualLink records it just before asking for the entry
import { getManualHelpAnchor } from "./ManualHelpAnchor";
export { setManualHelpAnchor } from "./ManualHelpAnchor";

type HelpEntry = { title: ManualEntryTitleType; entry: React.JSX.Element };

const ENTRIES_BY_TITLE: Record<string, HelpEntry> = {};
MANUAL_ENTRIES.forEach((entry) => {
  ENTRIES_BY_TITLE[entry.title] = {
    title: entry.title,
    entry: (
      <>
        {entry.entry}
        {entry.sections?.map((section) => (
          <section key={section.title}>
            <h3>{section.title}</h3>
            {section.entry}
          </section>
        ))}
      </>
    ),
  };
  entry.sections?.forEach((section: ManualSectionType) => {
    ENTRIES_BY_TITLE[section.title] = section;
  });
});

export function manualEntryByTitle(title: string): HelpEntry | undefined {
  return ENTRIES_BY_TITLE[title];
}

interface ContentProps {
  entry: HelpEntry;
  onClose: () => void;
  // Opens an entry the body links to, in place of this one
  onRelated: (title: ManualEntryTitleType) => void;
  scrollRef?: React.Ref<HTMLDivElement>;
}

// One entry's title, close button and scrolling body.
export function ManualHelpContent(props: ContentProps): React.JSX.Element {
  const { entry, onClose, onRelated } = props;
  return (
    <>
      <div className="manual-popover-header">
        <Typography variant="subtitle1" component="h2">
          {entry.title}
        </Typography>
        <IconButton
          onClick={onClose}
          aria-label="close"
          data-dialog-primary
          color="primary"
          size="small"
        >
          <AppIcon glyph={XIcon} weight="bold" fontSize="small" />
        </IconButton>
      </div>
      <div className="manual-popover-body" ref={props.scrollRef}>
        <ManualEntryNavigation.Provider value={onRelated}>
          {entry.entry}
        </ManualEntryNavigation.Provider>
      </div>
    </>
  );
}

interface Props {
  // The entry to show, or undefined when closed
  entry?: string;
  onClose: () => void;
  onRelated: (title: string) => void;
}

// A term's manual entry, beside the term. The full-screen manual took the player out of the
// decision they were in the middle of; this keeps it on screen, capped at half the viewport so
// the choice underneath stays readable, and a tap anywhere outside puts it away
export default function ManualHelpPopover(
  props: Props,
): React.JSX.Element | null {
  const { onClose, onRelated } = props;
  const controllerInput = useControllerInput();
  const edgeMargin = useScreenEdgeMargin();
  // Kept through the exit transition, so the content doesn't blank out as it fades
  const [shown, setShown] = React.useState(props.entry);
  if (props.entry && props.entry !== shown) {
    setShown(props.entry);
  }
  const scrollRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    // A linked entry replaces this one in place, and should start at its top
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [shown]);

  const entry = shown ? ENTRIES_BY_TITLE[shown] : undefined;
  const open = !!props.entry && !!entry;
  // A row can re-render its term away while the entry is open. Without a node still on the page
  // to point at, the popover centres itself instead of flying to the corner
  const helpAnchor = getManualHelpAnchor();
  const anchored = !controllerInput && !!helpAnchor?.isConnected;

  return (
    <Popover
      open={open}
      onClose={onClose}
      anchorEl={anchored ? helpAnchor : null}
      anchorReference={anchored ? "anchorEl" : "anchorPosition"}
      anchorPosition={{
        top: window.innerHeight / 2,
        left: window.innerWidth / 2,
      }}
      anchorOrigin={
        anchored
          ? { vertical: "bottom", horizontal: "center" }
          : { vertical: "center", horizontal: "center" }
      }
      transformOrigin={
        anchored
          ? { vertical: "top", horizontal: "center" }
          : { vertical: "center", horizontal: "center" }
      }
      marginThreshold={edgeMargin}
      data-manual-help="true"
      slotProps={{
        transition: { onEntered: focusInitialControllerDialogAction },
        paper: {
          className: "manual-popover",
          role: "dialog",
          "aria-label": "Manual help",
        },
      }}
    >
      {entry && (
        <ManualHelpContent
          entry={entry}
          onClose={onClose}
          onRelated={onRelated}
          scrollRef={scrollRef}
        />
      )}
    </Popover>
  );
}
