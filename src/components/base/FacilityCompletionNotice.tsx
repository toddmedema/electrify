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
import { isSoloRegionalGame } from "../../helpers/SoloMapVersion";
import { facilityDestination as destinationFor } from "../../helpers/RegionalMap";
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

function CommissioningRibbon({
  notice,
  celebrated,
}: {
  notice: NonNullable<ReturnType<typeof selectConstructionPause>>;
  celebrated?: WeakSet<object>;
}) {
  const [play] = React.useState(() => !celebrated?.has(notice));
  React.useLayoutEffect(() => {
    celebrated?.add(notice);
  }, [celebrated, notice]);
  if (!play) return null;
  return (
    <span className="commissioningRibbon" aria-hidden="true">
      <svg className="ribbonScissors" viewBox="-20 -22 40 40">
        {[1, -1].map((direction) => (
          <g key={direction} transform={`scale(${direction} 1)`}>
            <g className="scissorArm">
              <path
                d="M-9 -6 L-2 1 L6 13 Q9 12 6 6 L-6 -8 Z"
                fill="#e3edf6"
                stroke="#152332"
              />
              <circle
                cx="-11.5"
                cy="-10"
                r="4.5"
                fill="none"
                stroke="#152332"
                strokeWidth="5"
              />
              <circle
                cx="-11.5"
                cy="-10"
                r="4.5"
                fill="none"
                stroke="#fff5da"
                strokeWidth="3"
              />
            </g>
          </g>
        ))}
        <circle r="2" fill="#152332" stroke="#fff5da" />
      </svg>
      <span className="ribbonStrips">
        {["left", "right"].map((side) => (
          <span className="ribbonHalf" key={side}>
            <span />
            <span />
            <span />
          </span>
        ))}
      </span>
    </span>
  );
}

export default function FacilityCompletionNotice({
  celebrated,
  speedDisabled = false,
  waitingLabel,
}: {
  celebrated?: WeakSet<object>;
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
    return destinationFor(soloRegional, facility, startingMonth);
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
          <>
            <CommissioningRibbon
              key={notice.minute + ":" + notice.facilityIds.join(",")}
              notice={notice}
              celebrated={celebrated}
            />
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
          </>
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
