import * as React from "react";
import { Box, Button, Paper, Snackbar, Typography } from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import { getScenario } from "../../data/Scenarios";
import { openEvidence } from "../../helpers/Evidence";
import { formatWatts } from "../../helpers/Format";
import { selectTutorialActions } from "../../reducers/Tutorial";
import { dismissFastForwardBlackouts } from "../../reducers/UI";
import ConceptIcon from "./ConceptIcon";

export default function FastForwardBlackoutNotice() {
  const dispatch = useAppDispatch();
  const summary = useAppSelector(({ ui }) => ui.fastForwardBlackouts);
  const covered = useAppSelector(
    ({ game, ui, user }) =>
      !game.inGame ||
      !!game.multiplayer ||
      ui.dialog.open ||
      ui.snackbar.open ||
      Boolean(
        ui.facilityCompletionPause ||
        ui.victory ||
        ui.feedback ||
        ui.manualHelpEntry ||
        user.needsDisplayName,
      ),
  );
  const retainsCustomers = useAppSelector(
    ({ game, ui }) =>
      !!ui.fastForwardBlackouts &&
      getScenario(game.scenarioId, game.customScenario)
        ?.retainCustomersDuringShortages,
  );
  const tutorialActions = useAppSelector(selectTutorialActions);
  const titleId = React.useId();
  if (!summary || summary.dismissed || covered) return null;

  const { count, firstShortfallW, peakShortfallW, ongoing } = summary;
  const showPeak = count > 1 || peakShortfallW > firstShortfallW;
  return (
    <Snackbar
      open
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      className="snackbar-above-nav snackbar-above-map-controls"
      sx={{ zIndex: (theme) => theme.zIndex.modal - 40 }}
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
          <Typography
            component="h2"
            variant="subtitle1"
            id={titleId}
            sx={{ display: "flex", alignItems: "center", gap: 1 }}
          >
            <ConceptIcon concept="blackout" decorative fontSize="small" />
            Blackouts during fast-forward
          </Typography>
          <Typography variant="body2">
            First shortage {formatWatts(firstShortfallW)}
            {retainsCustomers && ". Blackouts reduce your score."}
          </Typography>
        </Box>
        <Typography
          role="status"
          variant="body2"
          color={ongoing ? "error" : "text.secondary"}
          sx={{ fontWeight: 600, mt: 0.5 }}
        >
          {ongoing ? "Blackout ongoing" : "Power restored"}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {count} {count === 1 ? "blackout" : "blackouts"}
          {showPeak && ` · ${formatWatts(peakShortfallW)} peak shortage`}
        </Typography>
        <Box
          sx={{ display: "flex", justifyContent: "flex-end", gap: 1, mt: 1 }}
        >
          <Button
            onClick={() => dispatch(dismissFastForwardBlackouts())}
            sx={{ minHeight: 44 }}
          >
            Dismiss
          </Button>
          {(!tutorialActions || tutorialActions.includes("EVENTS")) && (
            <Button
              variant="contained"
              sx={{ minHeight: 44 }}
              onClick={() => {
                dispatch(
                  openEvidence({ card: "EVENTS", history: "BLACKOUTS" }),
                );
                dispatch(dismissFastForwardBlackouts());
              }}
            >
              View events
            </Button>
          )}
        </Box>
      </Paper>
    </Snackbar>
  );
}
