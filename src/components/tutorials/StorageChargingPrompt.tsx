import { connect } from "react-redux";
import type { AppStateType } from "../../Types";
import TutorialPrompt, { TutorialBinding } from "./TutorialPrompt";

export const coalReorderControllerText = (
  <>
    With Coal’s dots focused, press{" "}
    <TutorialBinding action="confirm" fallback="Select" />, then{" "}
    <TutorialBinding action="up" fallback="Up" /> to move it above Pumped Hydro.
    Press <TutorialBinding action="confirm" fallback="Select" /> again to drop
    it.
  </>
);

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
        controllerText: coalReorderControllerText,
      };
    }
    return {
      text: "Coal serves customers first. Extra power charges Pumped Hydro while it has room. Select 1× to watch the blue bar rise.",
    };
  },
)(TutorialPrompt);
