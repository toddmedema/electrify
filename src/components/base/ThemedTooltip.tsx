import {
  Popper,
  Tooltip as MuiTooltip,
  type TooltipProps,
} from "@mui/material";
import * as React from "react";

export function Tooltip({
  describeChild,
  title,
  "aria-description": description,
  ...props
}: TooltipProps & { "aria-description"?: string }) {
  const descriptionText =
    describeChild && typeof title === "string" ? title : undefined;
  // MUI adds a native title to a closed descriptive tooltip when its content is a string.
  return (
    <MuiTooltip
      {...props}
      describeChild={describeChild}
      aria-description={description ?? descriptionText}
      title={descriptionText ? <>{title}</> : title}
    />
  );
}

const GROUP_MODIFIERS = [{ name: "offset", options: { offset: [0, 8] } }];
const GROUP_SELECTOR = "[data-themed-tooltip]";

function tooltipTarget(group: HTMLElement, target: EventTarget | null) {
  if (!(target instanceof Element)) return undefined;
  const anchor = target.closest<HTMLElement>(GROUP_SELECTOR);
  return anchor && group.contains(anchor) ? anchor : undefined;
}

// Dense lists and maps use one popper for the active anchor. The group holds its own state so
// hovering an item does not re-render the components that produced the list or map.
export function TooltipGroup({
  children,
  disabled = false,
}: {
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
  disabled?: boolean;
}) {
  const [anchor, setAnchor] = React.useState<HTMLElement>();
  const [text, setText] = React.useState("");
  const id = React.useId();

  const show = (next: HTMLElement | undefined) => {
    setText(next?.dataset.themedTooltip ?? "");
    setAnchor(next);
  };
  const hide = () => show(undefined);

  React.useLayoutEffect(() => {
    if (!anchor) return;
    const next =
      anchor.isConnected && !disabled && anchor.dataset.themedTooltip;
    if (!next) {
      setAnchor(undefined);
      setText("");
      return;
    }
    // The same node can receive fresh content when the game updates under a resting pointer.
    if (next !== text) setText(next);
    const descriptions = (anchor.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter(Boolean);
    if (!descriptions.includes(id)) {
      anchor.setAttribute("aria-describedby", [...descriptions, id].join(" "));
    }
  }, [anchor, children, disabled, id, text]);

  React.useLayoutEffect(() => {
    if (!anchor) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Dismiss the focused explanation before workspace and menu shortcuts run.
        if (document.activeElement === anchor) event.preventDefault();
        setAnchor(undefined);
      }
    };
    const dismissOnTouch = (event: PointerEvent) => {
      if (event.pointerType === "touch") setAnchor(undefined);
    };
    document.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", dismissOnTouch, true);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", dismissOnTouch, true);
      const descriptions = (anchor.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((description) => description && description !== id);
      if (descriptions.length) {
        anchor.setAttribute("aria-describedby", descriptions.join(" "));
      } else {
        anchor.removeAttribute("aria-describedby");
      }
    };
  }, [anchor, id]);

  const events: React.HTMLAttributes<HTMLElement> = {
    onPointerOver: (event) => {
      children.props.onPointerOver?.(event);
      if (disabled || event.pointerType === "touch" || event.buttons) return;
      const target = tooltipTarget(event.currentTarget, event.target);
      if (
        target &&
        target !== tooltipTarget(event.currentTarget, event.relatedTarget)
      ) {
        show(target);
      }
    },
    onPointerOut: (event) => {
      children.props.onPointerOut?.(event);
      if (disabled || event.pointerType === "touch") return;
      const target = tooltipTarget(event.currentTarget, event.target);
      const next = tooltipTarget(event.currentTarget, event.relatedTarget);
      // Keep the popper mounted when the pointer crosses directly to another anchor.
      if (target && target === anchor && target !== next) {
        const focused = document.activeElement;
        const keyboardTarget = focused?.matches(":focus-visible")
          ? tooltipTarget(event.currentTarget, focused)
          : undefined;
        show(event.buttons ? undefined : (next ?? keyboardTarget));
      }
    },
    onFocus: (event) => {
      children.props.onFocus?.(event);
      if (disabled || !event.target.matches(":focus-visible")) return;
      const target = tooltipTarget(event.currentTarget, event.target);
      if (target) show(target);
    },
    onBlur: (event) => {
      children.props.onBlur?.(event);
      if (tooltipTarget(event.currentTarget, event.target) === anchor) hide();
    },
  };

  return (
    <>
      {React.cloneElement(children, events)}
      {anchor && text && !disabled && (
        <Popper
          id={id}
          open
          anchorEl={anchor}
          placement="top"
          modifiers={GROUP_MODIFIERS}
          sx={{
            pointerEvents: "none",
            zIndex: (theme) => theme.zIndex.tooltip,
          }}
        >
          <div className="themedTooltipSurface">{text}</div>
        </Popper>
      )}
    </>
  );
}
