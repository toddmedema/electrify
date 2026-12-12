const MODAL_OVERLAYS = '.MuiModal-root, [role="menu"], [role="listbox"]';

/** Mounted menus can outlive their open state; only an available overlay owns Escape.
 * `modalOnly` leaves out the lighter surfaces that own Escape without taking over the
 * player's focus, such as a size popover or technology preview. */
export function hasVisibleEscapeOverlay(
  exceptWithin?: Element | null,
  modalOnly = false,
): boolean {
  return hasVisibleOverlay(
    modalOnly
      ? MODAL_OVERLAYS
      : `${MODAL_OVERLAYS}, [data-escape-overlay="true"]`,
    exceptWithin,
  );
}

export function hasVisibleOverlay(
  selector: string,
  exceptWithin?: Element | null,
): boolean {
  return Array.from(document.querySelectorAll(selector)).some((overlay) => {
    if (exceptWithin?.contains(overlay)) return false;
    if (
      overlay.closest(
        '.MuiModal-hidden, [hidden], [inert], [aria-hidden="true"]',
      )
    )
      return false;
    for (
      let element: Element | null = overlay;
      element;
      element = element.parentElement
    ) {
      const style = getComputedStyle(element);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse"
      )
        return false;
    }
    return true;
  });
}
