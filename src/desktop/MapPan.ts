import type { DesktopInputAction } from "../Desktop";

export const controllerMapPanEvent = "electrify:controller-map-pan";
export type MapPan = {
  x: number;
  y: number;
  continuous?: boolean;
  fromTile?: string;
};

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

export function panMapWithController(scope: HTMLElement, motion: MapPan) {
  const viewport = scope.querySelector<HTMLElement>(
    ".territoryMapViewport:not([inert] *,[hidden] *,[aria-hidden=true] *)",
  );
  if (!viewport || (!motion.x && !motion.y)) return;
  const focused = document.activeElement;
  const fromTile =
    focused instanceof HTMLElement && viewport.contains(focused)
      ? focused.dataset.mapTarget
      : undefined;
  viewport.focus({ preventScroll: true });
  viewport.dispatchEvent(
    new CustomEvent<MapPan>(controllerMapPanEvent, {
      detail: { ...motion, fromTile },
    }),
  );
}

export function digitalMapPan(actions: DesktopInputAction[]): MapPan {
  return actions.reduce(
    (motion, action) => {
      if (isMapPanAction(action)) {
        motion.x += panDirections[action].x;
        motion.y += panDirections[action].y;
      }
      return motion;
    },
    { x: 0, y: 0 },
  );
}
