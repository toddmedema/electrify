import * as React from "react";
import {
  Box,
  Button,
  Paper,
  Portal,
  Snackbar,
  Typography,
} from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import { navigate } from "../../reducers/Card";
import { formatFacilitySize } from "../../helpers/Format";
import { getFacilityTile } from "../../helpers/TerritoryTiles";
import { setSpeed } from "../../reducers/Game";
import { dismissFacilityCompletionPause, setMapFocus } from "../../reducers/UI";
import type { AppStateType } from "../../Types";
import { territoryTileLabel } from "./TerritoryMapLayout";
import { useModalOpen } from "./DeferredSnackbar";

// A modal dialog holds a decision. A nonmodal one, such as a selected tile, leaves the game usable.
const MODAL_DIALOG = '.MuiModal-root:not(.MuiModal-hidden) [role$="dialog"]';

export function facilityCompletionVisible({
  game,
  ui,
}: Pick<AppStateType, "game" | "ui">): boolean {
  const notice = ui.facilityCompletionPause;
  // The clock is already stopped. This notice has to show immediately, over a
  // selected tile, a dialog, or anything else that happens to be open.
  return Boolean(
    notice &&
    game.inGame &&
    !game.multiplayer &&
    game.speed === "PAUSED" &&
    game.date.minute === notice.minute &&
    game.facilities.some(({ id }) => notice.facilityIds.includes(id)),
  );
}

export default function FacilityCompletionNotice() {
  const dispatch = useAppDispatch();
  const notice = useAppSelector((state) => state.ui.facilityCompletionPause);
  const card = useAppSelector((state) => state.card.name);
  const game = useAppSelector((state) =>
    state.ui.facilityCompletionPause ? state.game : undefined,
  );
  const visible = useAppSelector(facilityCompletionVisible);
  const modal = useModalOpen(MODAL_DIALOG, visible);
  // State rather than a ref: the node arrives, and moves, after this component has committed.
  const [layer, setLayer] = React.useState<HTMLDivElement | null>(null);
  const titleId = React.useId();
  React.useLayoutEffect(() => {
    if (!layer) return;
    // A dialog that opens over the page marks every other body child hidden.
    // This notice has to stay announced on top of that dialog.
    const reveal = () => layer.removeAttribute("aria-hidden");
    reveal();
    const observer = new MutationObserver(reveal);
    observer.observe(layer, {
      attributes: true,
      attributeFilter: ["aria-hidden"],
    });
    return () => observer.disconnect();
  }, [layer]);
  const active =
    notice &&
    game?.inGame &&
    !game.multiplayer &&
    game.speed === "PAUSED" &&
    game.date.minute === notice.minute;
  const facilities =
    active && game
      ? notice.facilityIds.flatMap((id) => {
          const facility = game.facilities.find((entry) => entry.id === id);
          return facility ? [facility] : [];
        })
      : [];
  const hasFacilities = facilities.length > 0;

  React.useEffect(() => {
    if (notice && !hasFacilities) dispatch(dismissFacilityCompletionPause());
  }, [hasFacilities, dispatch, notice]);

  if (!active || !game || !hasFacilities || !visible) return null;

  return (
    // Only a dialog needs the notice outside the app frame, where controller focus can't follow.
    <Portal container={document.body} disablePortal={!modal}>
      <Snackbar
        ref={setLayer}
        open
        // Over a dialog, sit at the top where its actions stay clear.
        anchorOrigin={{
          vertical: modal ? "top" : "bottom",
          horizontal: "center",
        }}
        className={`facilityCompletionNotice${modal ? "" : " snackbar-above-nav snackbar-above-map-controls"}`}
        // Above a dialog but under its own feedback toast. Otherwise stay under the menus and
        // popovers the player opens.
        sx={{
          zIndex: (theme) =>
            modal ? theme.zIndex.snackbar - 1 : theme.zIndex.modal - 40,
        }}
      >
        <Paper
          component="section"
          aria-labelledby={titleId}
          variant="outlined"
          sx={{
            width: { xs: "100%", sm: 360 },
            p: 2,
            borderColor: "var(--border-strong)",
            boxShadow: 4,
          }}
        >
          <Box role="status">
            <Typography component="h2" variant="subtitle1" id={titleId}>
              Construction complete
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {facilities.length > 1 ? (
                `${facilities.length} facilities · `
              ) : (
                <span className="srOnly">{facilities[0].name} · </span>
              )}
              Clock paused
            </Typography>
          </Box>
          <Box
            component="ul"
            sx={{
              listStyle: "none",
              p: 0,
              my: 1,
              maxHeight: "min(36dvh, 224px)",
              overflowY: "auto",
              "& > li + li": { borderTop: "1px solid var(--border-subtle)" },
            }}
          >
            {facilities.map((facility) => {
              const site = getFacilityTile(facility);
              return (
                <Box component="li" key={facility.id}>
                  <Button
                    aria-label={`Show ${facility.name} on map`}
                    fullWidth
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 1,
                      minHeight: 44,
                      px: 0.5,
                      py: 0.5,
                      textAlign: "start",
                      textTransform: "none",
                    }}
                    onClick={() => {
                      if (card !== "FACILITIES")
                        dispatch(navigate("FACILITIES"));
                      dispatch(setMapFocus({ flashFacilityId: facility.id }));
                    }}
                  >
                    <Box
                      component="span"
                      sx={{ minWidth: 0, overflowWrap: "anywhere" }}
                    >
                      <Typography
                        component="span"
                        variant="body2"
                        color="text.primary"
                        sx={{ display: "block", fontWeight: 600 }}
                      >
                        {facility.name}
                      </Typography>
                      <Typography
                        component="span"
                        variant="body2"
                        color="text.secondary"
                        sx={{ display: "block" }}
                      >
                        {formatFacilitySize(facility)}
                        {` · ${site ? territoryTileLabel(site) : game.location.name}`}
                      </Typography>
                    </Box>
                    <Box component="span" sx={{ flexShrink: 0 }}>
                      Show on map
                    </Box>
                  </Button>
                </Box>
              );
            })}
          </Box>
          <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1 }}>
            <Button
              onClick={() => dispatch(dismissFacilityCompletionPause())}
              sx={{ minHeight: 44 }}
            >
              Stay paused
            </Button>
            <Button
              variant="contained"
              // The clock can't run behind a decision the player hasn't made.
              disabled={modal}
              onClick={() => dispatch(setSpeed(notice.resumeSpeed))}
              sx={{ minHeight: 44 }}
            >
              Resume
            </Button>
          </Box>
        </Paper>
      </Snackbar>
    </Portal>
  );
}
