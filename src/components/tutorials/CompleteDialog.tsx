import type { Dispatch } from "@reduxjs/toolkit";
import type { ScenarioType } from "../../Types";
import { TUTORIALS } from "../../data/Scenarios";
import { dialogClose, dialogOpen, quit } from "../../reducers/GameActions";
import { startTutorial } from "../../reducers/Game";
/**
 * The end of a tutorial, which is a different moment from the end of a scenario: there's no score
 * to report and the useful next step is the next tutorial, so this celebrates, says where the
 * player is in the sequence, and offers that next tutorial rather than a scoreboard.
 */
export function tutorialCompleteDialog(
  dispatch: Dispatch,
  {
    title,
    message,
    nextTutorial,
    campaign,
  }: {
    title: string;
    message?: string;
    nextTutorial?: ScenarioType;
    campaign?: {
      handoff?: string;
      exit: () => void;
      next?: () => void;
    };
  },
) {
  const nextName = nextTutorial?.name.replace(
    /^Mission (\d+):/,
    `${campaign ? "Chapter" : "Tutorial"} $1 of ${TUTORIALS.length}:`,
  );
  return dialogOpen({
    title: `🎉 ${title.replace(/^Mission\b/, "Tutorial")}`,
    message: (
      <div className="tutorialCompleteContent">
        {message && <p>{message}</p>}
        {nextTutorial && (
          <div className="tutorialNextPreview">
            <strong>Up next: {nextName}</strong>
            <span>{nextTutorial.summary}</span>
            {campaign?.handoff && <span>{campaign.handoff}</span>}
          </div>
        )}
      </div>
    ),
    open: true,
    // Keep completion explicit; practice is available through Keep playing.
    notCancellable: true,
    tutorialComplete: true,
    tertiaryLabel: "Keep playing",
    tertiaryAction: () => dispatch(dialogClose()),
    secondaryLabel: "Main menu",
    secondaryAction: campaign?.exit ?? (() => dispatch(quit())),
    actionLabel: nextTutorial
      ? campaign
        ? "Next chapter"
        : "Next tutorial"
      : undefined,
    action: campaign
      ? campaign.next
      : nextTutorial
        ? () => startTutorial(dispatch, nextTutorial.id, true)
        : undefined,
  });
}
