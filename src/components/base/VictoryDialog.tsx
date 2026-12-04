import * as React from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import {
  challengeShareContent,
  challengeComparison,
} from "../../helpers/Challenge";
import { logEvent } from "../../Globals";
import FeedbackPrompt from "./FeedbackPrompt";
import AppIcon from "./AppIcon";
import { ShareNetworkIcon } from "@phosphor-icons/react/dist/csr/ShareNetwork";
import ConceptIcon from "./ConceptIcon";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { VictoryType } from "../../Types";
import { canShare, shareText } from "../../helpers/Share";
import { formatScore } from "../../helpers/Format";
import { ResultScore, resultTitle, RunDebrief } from "./RunResult";
import { isDesktopApp } from "../../Desktop";
import SignInButtons from "./SignInButtons";
import { isRankedScenarioId } from "../../data/Scenarios";
import ResultLeaderboard from "./ResultLeaderboard";
import { SCORE_VERSION } from "../../helpers/Scoring";
import { isLegacyCampaignScenario } from "../../data/LegacyCampaign";

export interface StateProps {
  victory: VictoryType | null;
  loggedIn: boolean;
  uid?: string;
  displayName?: string;
}

export interface DispatchProps {
  onClose: () => void;
  onQuit: () => void;
  onRetry: (victory: VictoryType) => void;
  // Reported once the player has actually shared, with how it went out
  onShared: (victory: VictoryType, method: string) => void;
  onShareFailed: () => void;
  onFeedback?: (victory: VictoryType) => void;
}

export interface Props extends StateProps, DispatchProps {}

/** Score and debrief render immediately; the leaderboard owns its network loading state. */
export default function VictoryDialog(props: Props): React.JSX.Element {
  const { victory, loggedIn, onClose, onQuit } = props;
  const [preview, setPreview] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);
  const campaign = isLegacyCampaignScenario(victory?.scenarioId);
  const ranked = Boolean(victory?.ranked && victory?.outcome === "completed");
  if (!victory) {
    // Rendered closed rather than not at all, so MUI can animate the dialog out
    return <Dialog open={false} />;
  }

  const { previousBest, endMessage } = victory;
  const failed = victory.outcome === "bankrupt" || victory.outcome === "fired";
  const isPersonalBest =
    previousBest === undefined || victory.score > previousBest;
  const displayTitle = resultTitle(victory);

  const shared = challengeShareContent(victory);
  const comparison = challengeComparison(victory);
  const onShare = () => {
    setSharing(true);
    logEvent("challenge_share_attempt", {
      scenarioId: victory.scenarioId,
      eligible: shared.challenge,
    });
    shareText(shared.content).then((method) => {
      setSharing(false);
      if (method === "cancelled") {
        return; // The player changed their mind, which is not a failure to report
      }
      if (method === "unavailable") {
        props.onShareFailed();
        return;
      }
      setPreview(false);
      props.onShared(victory, method);
    });
  };

  return (
    <Dialog
      open={true}
      // The run is over either way; dismissing by backdrop or Esc is the same as "Keep playing"
      // only after a completed term. A failed run is terminal and would fail and submit again on
      // the next month if it could resume.
      onClose={failed ? undefined : onClose}
      aria-labelledby="victory-title"
      fullWidth
      maxWidth="sm"
      slotProps={{
        paper: {
          sx: {
            overflow: "hidden",
            borderTop: "6px solid",
            borderColor: failed ? "error.main" : "warning.main",
          },
        },
      }}
    >
      <DialogTitle id="victory-title" sx={{ pb: 1.5 }}>
        <Stack spacing={0.5} sx={{ alignItems: "center", textAlign: "center" }}>
          {failed ? (
            <AppIcon
              glyph={WarningIcon}
              color="error"
              sx={{ fontSize: 44 }}
              aria-hidden
            />
          ) : (
            <ConceptIcon
              concept="goal"
              color="warning"
              style={{ fontSize: 44 }}
              decorative
            />
          )}
          <Typography variant="h5" component="span" sx={{ fontWeight: 600 }}>
            {displayTitle}
          </Typography>
        </Stack>
      </DialogTitle>
      <DialogContent sx={{ px: { xs: 2, sm: 3 } }}>
        {endMessage && (
          <Typography variant="body1" gutterBottom sx={{ textAlign: "center" }}>
            {endMessage}
          </Typography>
        )}
        {campaign && failed && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ textAlign: "center", mb: 2 }}
          >
            Restarting begins a new campaign in 1882.
          </Typography>
        )}
        <ResultScore result={victory} />
        {victory.outcome && props.onFeedback && (
          <FeedbackPrompt onFeedback={() => props.onFeedback?.(victory)} />
        )}
        {comparison && (
          <Typography role="status" sx={{ mt: 2 }}>
            {comparison}{" "}
            <Typography component="span" variant="body2" color="textSecondary">
              Shared score · unverified.
            </Typography>
          </Typography>
        )}
        {victory.modded && (
          <Typography
            className="victoryStanding"
            variant="body2"
            color="textSecondary"
          >
            Modded run · not ranked and no achievements.
          </Typography>
        )}
        {failed && !victory.modded && (
          <Typography
            className="victoryStanding"
            variant="body2"
            color="textSecondary"
          >
            Complete the mission to join the leaderboard and set a personal
            best.
          </Typography>
        )}
        {ranked && loggedIn && (
          <Typography
            className="victoryStanding"
            variant="body2"
            color="textSecondary"
          >
            {isPersonalBest ? (
              <span>New personal best</span>
            ) : (
              <span>Personal best {formatScore(previousBest as number)}</span>
            )}
          </Typography>
        )}
        {ranked &&
          !loggedIn &&
          !(process.env.REACT_APP_DESKTOP === "true" && isDesktopApp()) && (
            <Typography
              className="victoryStanding"
              variant="body2"
              color="textSecondary"
              component="div"
            >
              <Typography variant="body2" sx={{ mb: 1 }}>
                Sign in to join the leaderboard
              </Typography>
              <SignInButtons />
            </Typography>
          )}
        {(!campaign || ranked) &&
          victory.outcome === "completed" &&
          victory.scoreVersion === SCORE_VERSION &&
          !victory.modded &&
          isRankedScenarioId(victory.scenarioId) && (
            <ResultLeaderboard
              key={`${victory.scenarioId}:${victory.difficulty}:${victory.score}`}
              scenarioId={victory.scenarioId}
              difficulty={victory.difficulty}
              currentScore={victory.score}
              uid={props.uid}
              displayName={props.displayName}
            />
          )}
        {victory.debrief && (
          <RunDebrief
            compact
            debrief={victory.debrief}
            scenarioId={victory.scenarioId}
            outcome={victory.outcome}
            leadMessage={endMessage}
          />
        )}
      </DialogContent>
      <DialogActions
        className="victoryDialogActions"
        disableSpacing
        sx={{ px: { xs: 2, sm: 3 }, pb: 2 }}
      >
        {!failed && (
          <div className="victoryUtilityActions">
            {victory.outcome === "completed" && canShare() && (
              <Button
                color="primary"
                startIcon={<AppIcon glyph={ShareNetworkIcon} weight="fill" />}
                onClick={() => setPreview(true)}
              >
                {shared.challenge ? "Challenge a friend" : "Share result"}
              </Button>
            )}
            <Button color="primary" onClick={onClose}>
              Keep playing
            </Button>
          </div>
        )}
        <div className="victoryNextActions">
          <Button
            color="primary"
            variant={failed ? "text" : "outlined"}
            onClick={failed ? onQuit : () => props.onRetry(victory)}
          >
            {failed
              ? "New game"
              : campaign
                ? "Play campaign again"
                : "Play again"}
          </Button>
          <Button
            color="primary"
            variant="contained"
            onClick={failed ? () => props.onRetry(victory) : onQuit}
          >
            {failed
              ? campaign
                ? "Restart campaign"
                : "Try again"
              : "New game"}
          </Button>
        </div>
      </DialogActions>
      <Dialog
        open={preview}
        onClose={() => !sharing && setPreview(false)}
        aria-labelledby="challenge-preview-title"
        aria-describedby="challenge-preview-copy"
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle id="challenge-preview-title">
          {shared.challenge ? "Challenge a friend" : "Share result"}
        </DialogTitle>
        <DialogContent>
          <Typography id="challenge-preview-copy">
            {shared.content.text}
          </Typography>
          <Typography variant="body2" color="textSecondary" sx={{ mt: 2 }}>
            {shared.challenge
              ? "Your friend plays the same scenario and difficulty in a new run."
              : "Shares your result and mission."}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button disabled={sharing} onClick={() => setPreview(false)}>
            Cancel
          </Button>
          <Button
            variant="contained"
            autoFocus
            disabled={sharing}
            onClick={onShare}
          >
            Share
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
