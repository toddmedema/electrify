import * as React from "react";
import { IconButton, Typography } from "@mui/material";
import AppIcon from "./AppIcon";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { getStorageBoolean, setStorageKeyValue } from "../../LocalStorage";

const SEEN_KEY = "hydroPrimerSeen";

/**
 * Hydro breaks two assumptions every other generator on the list teaches: that you can build as
 * many as you can afford, and that output is limited only by the plant. Said once, where the
 * player first meets it, then out of the way for good.
 */
export function useHydroPrimer(): [boolean, () => void] {
  const [visible, setVisible] = React.useState(
    () => !getStorageBoolean(SEEN_KEY, false),
  );
  const dismiss = React.useCallback(() => {
    setStorageKeyValue(SEEN_KEY, true);
    setVisible(false);
  }, []);
  return [visible, dismiss];
}

export default function HydroPrimer(props: {
  onDismiss: () => void;
}): React.JSX.Element {
  const titleId = React.useId();
  return (
    <section className="buildPrimer" aria-labelledby={titleId}>
      <div className="buildPrimerCopy">
        <Typography id={titleId} variant="subtitle2" component="h2">
          About Hydro
        </Typography>
        <Typography variant="body2">
          Each plant uses a whole hydro site, even a smaller one. Reservoirs
          refill from rain and snowmelt.
        </Typography>
      </div>
      <IconButton
        className="buildPrimerDismiss"
        size="small"
        aria-label="Dismiss About Hydro"
        onClick={props.onDismiss}
      >
        <AppIcon glyph={XIcon} weight="bold" fontSize="small" />
      </IconButton>
    </section>
  );
}
