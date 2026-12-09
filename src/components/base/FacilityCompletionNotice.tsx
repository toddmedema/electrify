import * as React from "react";
import { Button, Menu, MenuItem } from "@mui/material";
import type { AppStateType, SnackbarType, SpeedType } from "../../Types";
import { useAppDispatch, useAppSelector } from "../../Store";
import { formatFacilitySize } from "../../helpers/Format";
import { navigate } from "../../reducers/Card";
import { setSpeed } from "../../reducers/Game";
import { dismissFacilityCompletionPause, setMapFocus } from "../../reducers/UI";

export function selectConstructionPause({
  game,
  ui,
}: Pick<AppStateType, "game" | "ui">) {
  const pause = ui.facilityCompletionPause;
  return pause &&
    game.inGame &&
    !game.multiplayer &&
    game.speed === "PAUSED" &&
    game.date.minute === pause.minute &&
    game.facilities.some(({ id }) => pause.facilityIds.includes(id))
    ? pause
    : undefined;
}

/** Undo, dialog feedback, and a pause explanation keep the shared notice slot. */
export function constructionYieldsToSnackbar(
  snackbar: Pick<
    SnackbarType,
    "open" | "actionLabel" | "overModal" | "keepsSlot"
  >,
): boolean {
  return (
    !!snackbar.open &&
    (snackbar.actionLabel === "Undo" ||
      !!snackbar.overModal ||
      !!snackbar.keepsSlot)
  );
}

export default function FacilityCompletionNotice({
  speedDisabled = false,
  waitingLabel,
}: {
  speedDisabled?: boolean;
  waitingLabel?: string;
}) {
  const dispatch = useAppDispatch();
  const notice = useAppSelector(selectConstructionPause);
  const facilities = useAppSelector(({ game }) => game.facilities);
  const card = useAppSelector(({ card }) => card.name);
  const [menu, setMenu] = React.useState<HTMLElement | null>(null);
  const selectedProject = React.useRef<number>();
  const closeMenu = () => setMenu(null);
  const menuId = React.useId();
  const completed = notice?.facilityIds.flatMap((id) => {
    const facility = facilities.find((entry) => entry.id === id);
    return facility ? [facility] : [];
  });
  React.useEffect(() => {
    if (!notice || !completed?.length) setMenu(null);
  }, [notice, completed?.length]);

  if (!notice || !completed?.length) return null;

  function showOnMap(id: number) {
    if (card !== "FACILITIES") dispatch(navigate("FACILITIES"));
    dispatch(setMapFocus({ flashFacilityId: id }));
  }

  function clockButton(speed: SpeedType) {
    return document.querySelector<HTMLButtonElement>(
      'main:not([inert]) #appbar #speedChangeButtons button[value="' +
        speed +
        '"]',
    );
  }

  function stayPaused() {
    clockButton("PAUSED")?.focus({ preventScroll: true });
    dispatch(dismissFacilityCompletionPause());
  }

  const single = completed.length === 1 ? completed[0] : undefined;
  return (
    <section
      className="constructionPause"
      aria-label="Construction complete"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          menu ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        event.preventDefault();
        stayPaused();
      }}
    >
      <span role="status">
        Paused ·{" "}
        {single
          ? `${single.name} complete`
          : `${completed.length} projects complete`}
      </span>
      <div className="constructionPauseActions">
        {single ? (
          <Button
            aria-label={`Show ${single.name} on map`}
            onClick={() => showOnMap(single.id)}
          >
            Show on map
          </Button>
        ) : (
          <Button
            aria-haspopup="menu"
            aria-expanded={!!menu}
            aria-controls={menu ? menuId : undefined}
            onClick={(event) => setMenu(event.currentTarget)}
          >
            Show projects
          </Button>
        )}
        <Button
          data-notification-dismiss
          aria-description={waitingLabel}
          onClick={stayPaused}
        >
          Stay paused
        </Button>
        <Button
          variant="contained"
          disabled={speedDisabled}
          onClick={() => {
            const button = clockButton(notice.resumeSpeed);
            const speed =
              button || notice.resumeSpeed !== "ULTRA"
                ? notice.resumeSpeed
                : "FAST";
            (button ?? clockButton(speed))?.focus({
              preventScroll: true,
            });
            dispatch(setSpeed(speed));
          }}
        >
          Resume
        </Button>
      </div>
      {completed.length > 1 && (
        <Menu
          open={!!menu}
          anchorEl={menu}
          onClose={closeMenu}
          slotProps={{
            list: { id: menuId, "aria-label": "Completed projects" },
            transition: {
              onExited: () => {
                const id = selectedProject.current;
                selectedProject.current = undefined;
                if (id !== undefined) showOnMap(id);
              },
            },
          }}
        >
          {completed.map((facility) => (
            <MenuItem
              key={facility.id}
              sx={{
                whiteSpace: "normal",
                overflowWrap: "anywhere",
                minHeight: 40,
                "@media (pointer: coarse)": { minHeight: 44 },
              }}
              aria-label={`Show ${facility.name} on map`}
              onClick={() => {
                selectedProject.current = facility.id;
                closeMenu();
              }}
            >
              {facility.name} · {formatFacilitySize(facility)}
            </MenuItem>
          ))}
        </Menu>
      )}
    </section>
  );
}
