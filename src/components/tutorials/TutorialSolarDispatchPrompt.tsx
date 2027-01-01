import { connect } from "react-redux";
import type { AppStateType, GameType } from "../../Types";
import { getTimeFromTimeline } from "../../helpers/DateTime";
import { reserveCapacityW } from "../../helpers/GridStatus";
import { formatSummaryWatts } from "../../helpers/SummaryFormat";
import TutorialPrompt from "./TutorialPrompt";

export function solarDispatchPromptText(
  game: GameType,
  review: boolean,
  result: boolean,
): string {
  const tick = review
    ? undefined
    : getTimeFromTimeline(game.date.minute, game.timeline);
  if (!tick)
    return result
      ? "Coal ramps up when Solar pauses, but the grid stays short of demand. Resume Solar to meet demand."
      : "What will Coal do if Solar stops? Compare Coal’s output and the grid’s reserve before and after you pause Solar.";

  const coal = formatSummaryWatts(tick.supplyByFuel.Coal ?? 0);
  const reserve = formatSummaryWatts(reserveCapacityW(game, tick));
  const shortfall = Math.max(0, tick.demandW - tick.supplyW);
  if (!result)
    return `At noon, Coal supplies ${coal}. The grid has ${reserve} of spare capacity in Grid status. What will Coal do if Solar stops?`;
  if (shortfall > 0)
    return `Coal ramps up to ${coal}, but the grid is still ${formatSummaryWatts(shortfall)} short of demand. Resume Solar to meet demand.`;
  return `Coal picked up the load and now supplies ${coal}. The grid still has ${reserve} in reserve.`;
}

export default connect(
  ({ game, ui }: AppStateType, { result = false }: { result?: boolean }) => {
    const text = solarDispatchPromptText(game, !!ui.tutorialReview, result);
    return {
      text,
      controllerText: `${text} Open Fleet if needed, then select ${result ? "Resume Solar" : "Pause Solar"}.`,
    };
  },
)(TutorialPrompt);
