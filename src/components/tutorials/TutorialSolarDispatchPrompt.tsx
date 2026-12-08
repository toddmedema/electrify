import { connect } from "react-redux";
import type { AppStateType } from "../../Types";
import { getTimeFromTimeline } from "../../helpers/DateTime";
import { reserveCapacityW } from "../../helpers/GridStatus";
import { formatWatts } from "../../helpers/Format";
import TutorialPrompt from "./TutorialPrompt";

export default connect(
  ({ game, ui }: AppStateType, { result = false }: { result?: boolean }) => {
    const tick = ui.tutorialReview
      ? undefined
      : getTimeFromTimeline(game.date.minute, game.timeline);
    if (!tick)
      return {
        text: result
          ? "Coal picks up the load when Solar pauses. Resume Solar to share the load again."
          : "What will Coal do if Solar stops? Compare Coal’s output and the grid’s reserve before and after you pause Solar.",
      };

    const coal = formatWatts(tick.supplyByFuel.Coal ?? 0);
    const reserve = formatWatts(reserveCapacityW(game, tick));
    const shortfall = Math.max(0, tick.demandW - tick.supplyW);
    return {
      text: result
        ? shortfall > 0
          ? `Coal ramps up to ${coal}, but the grid is still ${formatWatts(shortfall)} short of demand. Resume Solar to end the blackout.`
          : `Coal picked up the load and now supplies ${coal}. The grid still has ${reserve} in reserve.`
        : `At noon, Coal supplies ${coal}. The grid has ${reserve} of spare capacity in Grid status. What will Coal do if Solar stops?`,
    };
  },
)(TutorialPrompt);
