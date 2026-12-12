import type { DesktopInputAction } from "../Desktop";

export const controllerMapPanEvent = "electrify:controller-map-pan";
export type MapPan = { x: number; y: number };

const panDirections = {
  panUp: { x: 0, y: -1 },
  panDown: { x: 0, y: 1 },
  panLeft: { x: -1, y: 0 },
  panRight: { x: 1, y: 0 },
} satisfies Partial<Record<DesktopInputAction, MapPan>>;

export function isMapPanAction(
  action: DesktopInputAction,
): action is keyof typeof panDirections {
  return Object.hasOwn(panDirections, action);
}

export function panMapWithController(
  scope: HTMLElement,
  actions: DesktopInputAction[],
) {
  let x = 0;
  let y = 0;
  for (const action of actions) {
    if (!isMapPanAction(action)) continue;
    x += panDirections[action].x;
    y += panDirections[action].y;
  }
  const length = Math.hypot(x, y);
  if (!length) return;
  const viewport = scope.querySelector<HTMLElement>(
    ".territoryMapViewport:not([inert] *)",
  );
  if (!viewport) return;
  // A stick movement from the site picker moves Confirm onto the map.
  if (
    document.activeElement?.closest('.tileWorkspaceProject[aria-modal="false"]')
  ) {
    viewport.focus({ preventScroll: true });
  }
  viewport.dispatchEvent(
    new CustomEvent<MapPan>(controllerMapPanEvent, {
      detail: { x: x / length, y: y / length },
    }),
  );
}
