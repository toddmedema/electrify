import { connect } from "react-redux";
import type { AppStateType } from "../../Types";
import TutorialPrompt from "./TutorialPrompt";

interface StorageChargingPromptProps {
  coalAssetId: string;
  hydroAssetId: string;
}

export default connect(
  (
    { game }: AppStateType,
    { coalAssetId, hydroAssetId }: StorageChargingPromptProps,
  ) => {
    const coal = game.facilities.findIndex(
      (facility) => facility.startingAssetId === coalAssetId,
    );
    const hydro = game.facilities.findIndex(
      (facility) => facility.startingAssetId === hydroAssetId,
    );
    const paused = [game.facilities[coal], game.facilities[hydro]].find(
      (facility) => facility?.paused,
    );
    if (paused) {
      return {
        text: `Open ${paused.name} in Fleet and select Resume ${paused.name} to keep charging.`,
      };
    }
    if (coal > hydro && hydro >= 0) {
      return {
        text: "Coal needs to serve customers first. Use its dots to move Coal above Pumped Hydro again.",
        controllerText:
          "Select the dots beside Coal, press Up to move it above Pumped Hydro, then select again to drop it.",
      };
    }
    return {
      text: "Coal serves customers first. Extra power charges Pumped Hydro while it has room. Select 1× to watch the blue bar rise.",
    };
  },
)(TutorialPrompt);
