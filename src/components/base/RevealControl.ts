/** Reveal only in intentional scroll surfaces, keeping fixed shell chrome in place. */
export function revealControl(
  element: HTMLElement,
  block: "nearest" | "start" = "nearest",
) {
  // Content below a pinned bar says how much room it needs above itself, as native focus honors.
  const margin = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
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
      if (block === "start" || target.top - margin < top)
        parent.scrollTop += target.top - margin - top;
      // Never so far that a tall target's own top leaves the pane
      else if (target.bottom > bottom)
        parent.scrollTop += Math.min(
          target.bottom - bottom,
          target.top - margin - top,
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
