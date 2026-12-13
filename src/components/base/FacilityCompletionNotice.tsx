import * as React from "react";
import { Menu, MenuItem } from "@mui/material";
import type {
  AppStateType,
  FacilityOperatingType,
  SnackbarType,
} from "../../Types";
import { useAppDispatch, useAppSelector } from "../../Store";
import { constructionCompletionTitle } from "../../helpers/BuildConsequences";
import { formatFacilitySize } from "../../helpers/Format";
import { navigate } from "../../reducers/Card";
import { getHydroSite } from "../../data/HydroSites";
import { isSoloRegionalGame } from "../../helpers/ExpansionContext";
import { isOffMapRegionalHydro } from "../../helpers/RegionalMap";
import { NotificationCard, NotificationLink } from "./NotificationActions";
import {
  constructionNoticeHoldsClock,
  dismissFacilityCompletionPause,
  selectFacility,
  setMapFocus,
} from "../../reducers/UI";

export function selectConstructionPause({
  game,
  ui,
}: Pick<AppStateType, "game" | "ui">) {
  const pause = ui.facilityCompletionPause;
  if (!pause || !game.inGame || game.multiplayer) return undefined;
  if (
    constructionNoticeHoldsClock(pause) &&
    (game.speed !== "PAUSED" || game.date.minute !== pause.minute)
  )
    return undefined;
  return game.facilities.some(({ id }) => pause.facilityIds.includes(id))
    ? pause
    : undefined;
}

/** Dialog feedback and a pause explanation keep the shared notice slot. */
export function constructionYieldsToSnackbar(
  snackbar: Pick<SnackbarType, "open" | "overModal" | "keepsSlot">,
): boolean {
  return !!(snackbar.open && (snackbar.overModal || snackbar.keepsSlot));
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
  const soloRegional = useAppSelector(({ game }) => isSoloRegionalGame(game));
  const startingMonth = useAppSelector(({ game }) => game.startingMonth);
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

  function facilityDestination(facility: FacilityOperatingType) {
    return isOffMapRegionalHydro(soloRegional, facility, startingMonth)
      ? "FLEET"
      : "FACILITIES";
  }

  function showFacility(facility: FacilityOperatingType) {
    const destination = facilityDestination(facility);
    if (card !== destination) dispatch(navigate(destination));
    if (destination === "FLEET") dispatch(selectFacility(facility.id));
    else dispatch(setMapFocus({ flashFacilityId: facility.id }));
  }

  const projectName = (facility: FacilityOperatingType) =>
    facilityDestination(facility) === "FLEET" && facility.hydroSiteId
      ? (getHydroSite(facility.hydroSiteId)?.name ?? facility.name)
      : facility.name;
  const buttonLabel = (facility: FacilityOperatingType) =>
    facilityDestination(facility) === "FLEET"
      ? `Show ${projectName(facility)} in Fleet`
      : `Show ${facility.name} on map`;

  const stayPaused = () => dispatch(dismissFacilityCompletionPause());

  const single = completed.length === 1 ? completed[0] : undefined;
  return (
    <>
      <NotificationCard
        label="Construction complete"
        className="constructionPause"
        role="region"
        escapeOwned={!!menu}
        onDismiss={stayPaused}
        resumeSpeed={
          constructionNoticeHoldsClock(notice) ? notice.resumeSpeed : undefined
        }
        speedDisabled={speedDisabled}
        waitingLabel={waitingLabel}
        message={
          <NotificationLink
            label={
              single
                ? facilityDestination(single) === "FLEET"
                  ? "Show in Fleet"
                  : "Show on map"
                : "Show projects"
            }
            aria-label={single ? buttonLabel(single) : undefined}
            aria-haspopup={single ? undefined : "menu"}
            aria-expanded={single ? undefined : !!menu}
            aria-controls={menu ? menuId : undefined}
            onClick={(event) =>
              single ? showFacility(single) : setMenu(event.currentTarget)
            }
          >
            <span role="status">
              {single
                ? constructionCompletionTitle(projectName(single))
                : constructionCompletionTitle(completed.length + " projects")}
            </span>
          </NotificationLink>
        }
      />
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
                const facility = completed.find((entry) => entry.id === id);
                if (facility) showFacility(facility);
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
              aria-label={buttonLabel(facility)}
              onClick={() => {
                selectedProject.current = facility.id;
                closeMenu();
              }}
            >
              {projectName(facility)} · {formatFacilitySize(facility)}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}
