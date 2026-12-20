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
import { canShare, shareText, type ShareResultType } from "../../helpers/Share";
import { formatScore } from "../../helpers/Format";
import { ResultScore, resultTitle, RunDebrief } from "./RunResult";
import { isDesktopApp } from "../../Desktop";
import SignInButtons from "./SignInButtons";
import { isRankedScenarioId } from "../../data/Scenarios";
import ResultLeaderboard from "./ResultLeaderboard";
import { scoreVersionForScenario } from "../../helpers/ScoreVersion";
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
  onFeedback?: (victory: VictoryType) => void;
}

export interface Props extends StateProps, DispatchProps {}

type ShareStep = "preview" | "sharing" | "unavailable" | "clipboard";

/** Score and debrief render immediately; the leaderboard owns its network loading state. */
export default function VictoryDialog(props: Props): React.JSX.Element {
  const { victory, loggedIn, onClose, onQuit } = props;
  const [share, setShare] = React.useState<{
    result: VictoryType;
    step: ShareStep;
  }>();
  const step = share?.result === victory ? share?.step : undefined;
  const preview = step !== undefined && step !== "clipboard";
  const sharing = step === "sharing";
  const shareTrigger = React.useRef<HTMLButtonElement>(null);
  const shareAction = React.useRef<HTMLButtonElement>(null);
  const wasPreviewing = React.useRef(false);
  const pendingShare = React.useRef<Promise<ShareResultType>>();

  React.useLayoutEffect(() => {
    if (preview && !sharing)
      shareAction.current?.focus({ preventScroll: true });
    else if (!preview && wasPreviewing.current)
      shareTrigger.current?.focus({ preventScroll: true });
    wasPreviewing.current = preview;
  }, [preview, sharing]);
  React.useLayoutEffect(
    () => () => {
      pendingShare.current = undefined;
    },
    [victory],
  );
  const campaign = isLegacyCampaignScenario(victory?.scenarioId);
  if (!victory) {
    // Rendered closed rather than not at all, so MUI can animate the dialog out
    return <Dialog open={false} />;
  }

  const competitive =
    victory.outcome === "completed" &&
    victory.scoreVersion === scoreVersionForScenario(victory.scenarioId) &&
    !victory.modded &&
    isRankedScenarioId(victory.scenarioId);
  const ranked = victory.ranked && competitive;
  const { previousBest, endMessage } = victory;
  const failed = victory.outcome === "bankrupt" || victory.outcome === "fired";
  const isPersonalBest =
    previousBest === undefined || victory.score > previousBest;
  const displayTitle = resultTitle(victory);

  const shared = challengeShareContent(victory);
  const comparison = challengeComparison(victory);
  const shareTitle = shared.challenge ? "Challenge a friend" : "Share result";
  const closePreview = () => {
    if (!pendingShare.current) setShare(undefined);
  };
  const onShare = async () => {
    if (pendingShare.current) return;
    setShare({ result: victory, step: "sharing" });
    logEvent("challenge_share_attempt", {
      scenarioId: victory.scenarioId,
      eligible: shared.challenge,
    });
    const submission = shareText(shared.content);
    pendingShare.current = submission;
    const method = await submission.catch(() => "unavailable" as const);
    if (pendingShare.current !== submission) return;
    pendingShare.current = undefined;
    if (method === "cancelled" || method === "unavailable") {
      setShare({
        result: victory,
        step: method === "cancelled" ? "preview" : method,
      });
      return;
    }
    setShare(
      method === "clipboard" ? { result: victory, step: method } : undefined,
    );
    props.onShared(victory, method);
  };

  return (
    <Dialog
      open={true}
      className={preview ? undefined : "runResultDialog"}
      data-outcome={victory.outcome}
      // The run is over either way; dismissing by backdrop or Esc is the same as "Keep playing"
      // only after a completed term. A failed run is terminal and would fail and submit again on
      // the next month if it could resume.
      onClose={preview ? closePreview : failed ? undefined : onClose}
      aria-labelledby="victory-title"
      aria-describedby={preview ? "challenge-preview-copy" : undefined}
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
        {preview ? (
          shareTitle
        ) : (
          <Stack
            spacing={0.5}
            sx={{ alignItems: "center", textAlign: "center" }}
          >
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
        )}
      </DialogTitle>
      <DialogContent sx={{ px: { xs: 2, sm: 3 } }} hidden={preview}>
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
        {competitive && (!campaign || ranked) && (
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
        sx={{
          px: { xs: 2, sm: 3 },
          pb: 2,
          display: preview ? "none" : undefined,
        }}
      >
        <Typography
          id="victory-share-status"
          role="status"
          variant="body2"
          sx={{
            flexBasis: "100%",
            position: step === "clipboard" ? undefined : "absolute",
          }}
        >
          {step === "clipboard" ? "Copied! Paste it wherever you like." : ""}
        </Typography>
        {!failed && (
          <div className="victoryUtilityActions">
            {victory.outcome === "completed" && canShare() && (
              <Button
                color="primary"
                startIcon={<AppIcon glyph={ShareNetworkIcon} weight="fill" />}
                ref={shareTrigger}
                aria-describedby={
                  step === "clipboard" ? "victory-share-status" : undefined
                }
                onClick={() => setShare({ result: victory, step: "preview" })}
              >
                {shareTitle}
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
      {preview && (
        <>
          <DialogContent sx={{ px: { xs: 2, sm: 3 } }}>
            <Typography id="challenge-preview-copy">
              {shared.content.text}
            </Typography>
            <Typography variant="body2" color="textSecondary" sx={{ mt: 2 }}>
              {shared.challenge
                ? "Your friend plays the same scenario and difficulty in a new run."
                : "Shares your result and mission."}
            </Typography>
            {step === "unavailable" && (
              <Typography
                role="alert"
                variant="body2"
                color="error"
                sx={{ mt: 2 }}
              >
                Couldn't share that from this browser.
              </Typography>
            )}
          </DialogContent>
          <DialogActions
            className="victoryDialogActions"
            disableSpacing
            sx={{ px: { xs: 2, sm: 3 }, pb: 2 }}
          >
            <div className="victoryNextActions">
              <Button disabled={sharing} onClick={closePreview}>
                Cancel
              </Button>
              <Button
                ref={shareAction}
                variant="contained"
                disabled={sharing}
                onClick={() => void onShare()}
              >
                Share
              </Button>
            </div>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}
