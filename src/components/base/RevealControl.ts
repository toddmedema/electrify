/** Reveal only in intentional scroll surfaces, keeping fixed shell chrome in place. */
export function revealControl(
  element: HTMLElement,
  block: "nearest" | "start" = "nearest",
) {
  // Match the margins native focus honors, for pinned chrome and visible outlines.
  const targetStyle = getComputedStyle(element);
  const marginTop = parseFloat(targetStyle.scrollMarginTop) || 0;
  const marginBottom = parseFloat(targetStyle.scrollMarginBottom) || 0;
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    const style = getComputedStyle(parent);
    const bounds = parent.getBoundingClientRect();
    const target = element.getBoundingClientRect();
    if (/(auto|scroll)/.test(style.overflowY)) {
      const top = bounds.top + parent.clientTop;
      const bottom = top + parent.clientHeight;
      if (block === "start" || target.top - marginTop < top)
        parent.scrollTop += target.top - marginTop - top;
      // Never so far that a tall target's own top leaves the pane
      else if (target.bottom + marginBottom > bottom)
        parent.scrollTop += Math.min(
          target.bottom + marginBottom - bottom,
          target.top - marginTop - top,
        );
    }
    if (/(auto|scroll)/.test(style.overflowX)) {
      const left = bounds.left + parent.clientLeft;
      const right = left + parent.clientWidth;
      if (target.left < left) parent.scrollLeft += target.left - left;
      else if (target.right > right) parent.scrollLeft += target.right - right;
    }
  }
}
