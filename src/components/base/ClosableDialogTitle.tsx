import * as React from "react";
import {
  DialogTitle,
  DialogTitleProps,
  IconButton,
  IconButtonProps,
} from "@mui/material";
import AppIcon from "./AppIcon";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";

/** Keep the title and close control in separate columns when the title wraps. */
export default function ClosableDialogTitle({
  children,
  onClose,
  className,
  id,
  closeDisabled,
  ...props
}: DialogTitleProps & {
  onClose: IconButtonProps["onClick"];
  closeDisabled?: boolean;
}): React.JSX.Element {
  return (
    <DialogTitle
      {...props}
      id={id ? `${id}-heading` : undefined}
      className={["closableDialogTitle", className].filter(Boolean).join(" ")}
    >
      <span id={id} className="closableDialogTitleText">
        {children}
      </span>
      <IconButton
        aria-label="close"
        onClick={onClose}
        disabled={closeDisabled}
        size="large"
      >
        <AppIcon glyph={XIcon} weight="bold" />
      </IconButton>
    </DialogTitle>
  );
}
