/**
 * The pointer is hidden while a controller drives the game and reappears on any mouse
 * or keyboard input.
 *
 * The flag latches on <html> (see `html[data-cursor-hidden]` in app.scss) so it
 * survives navigation and dialog changes; only the input sources themselves move it.
 * Controllers never move the operating-system pointer, so pointer events always mean
 * a mouse or pen and safely restore it.
 */
export function hideCursor(): void {
  document.documentElement.dataset.cursorHidden = "true";
}

export function showCursor(): void {
  delete document.documentElement.dataset.cursorHidden;
}

export function isCursorHidden(): boolean {
  return document.documentElement.dataset.cursorHidden === "true";
}
