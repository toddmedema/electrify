import * as React from "react";
import { Checkbox, FormControlLabel, FormGroup, Popover } from "@mui/material";
import { Tooltip } from "./ThemedTooltip";
import AppIcon from "./AppIcon";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { focusInitialControllerDialogAction } from "./dialogFocus";

/** Workspace-only visibility; facility operation and its accessible status remain intact. */
export default function MapStatusLayers({
  showStatus,
  onStatusChange,
  showNames,
  onNamesChange,
  onKeyDown,
}: {
  showStatus: boolean;
  onStatusChange: (value: boolean) => void;
  showNames: boolean;
  onNamesChange: (value: boolean) => void;
  /** The owning map uses the toggle as its keyboard entry point. */
  onKeyDown?: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const [anchor, setAnchor] = React.useState<HTMLButtonElement>();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const close = () => {
    setAnchor(undefined);
    trigger.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <Tooltip title="Map layers" placement="top" arrow>
        <button
          className="territoryMapControl territoryMapLayerToggle"
          type="button"
          ref={trigger}
          aria-label="Map layers"
          aria-haspopup="dialog"
          aria-expanded={!!anchor}
          onClick={(event) => setAnchor(event.currentTarget)}
          onKeyDown={onKeyDown}
        >
          <AppIcon glyph={StackIcon} aria-hidden="true" />
        </button>
      </Tooltip>
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={close}
        transitionDuration={0}
        anchorOrigin={{ vertical: "top", horizontal: "right" }}
        transformOrigin={{ vertical: "bottom", horizontal: "right" }}
        slotProps={{
          transition: { onEntered: focusInitialControllerDialogAction },
          paper: {
            role: "dialog",
            "aria-label": "Map layers",
            className: "mapStatusLayersPanel",
          },
        }}
      >
        <FormGroup>
          <FormControlLabel
            control={
              <Checkbox
                checked={showStatus}
                slotProps={{
                  input: {
                    ref: (input: HTMLInputElement | null) => {
                      input?.setAttribute("data-dialog-primary", "");
                    },
                  },
                }}
                onChange={(_, checked) => onStatusChange(checked)}
              />
            }
            label="Facility status"
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={showNames}
                onChange={(_, checked) => onNamesChange(checked)}
              />
            }
            label="Names"
          />
        </FormGroup>
      </Popover>
    </>
  );
}
