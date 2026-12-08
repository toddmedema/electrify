import * as React from "react";
import { Fade, FadeProps } from "@mui/material";

/** The fade for every dialog: it reports an exit only for a dialog that is still closed.
 *
 * MUI calls `onExited` when the exit fade finishes even if `in` turned true again in the
 * same React batch. The Modal then drops the open dialog: its next close skips the fade
 * and never unregisters it, so the dialog opened after it stays hidden from screen readers.
 * @mui/material 9.6.0 still does this.
 */
const DialogFade = React.forwardRef<unknown, FadeProps>(function DialogFade(
  { onExited, ...props },
  ref,
) {
  const wanted = React.useRef(props.in);
  wanted.current = props.in;
  return (
    <Fade
      {...props}
      ref={ref}
      onExited={(node) => {
        if (!wanted.current) onExited?.(node);
      }}
    />
  );
});

export default DialogFade;
