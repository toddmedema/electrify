import { useUnlockedDifficulty } from "../../achievements/useAchievements";
import {
  playableDifficulty,
  unlockedDifficulty,
} from "../../achievements/DifficultyUnlocks";
import { achievementJournal } from "../../achievements/Journal";
import { useAppDispatch, useAppSelector } from "../../Store";
import { navigate, navigateBack } from "../../reducers/Card";
import { startLegacyCampaign } from "../../reducers/Game";
import { delta as uiDelta } from "../../reducers/UI";
import { runSaveTransition } from "../../SaveSession";
import CampaignSetup from "./CampaignSetup";
import { randomUtilityLogo } from "../../helpers/UtilityLogoAssignment";

export default function CampaignSetupContainer(): React.JSX.Element {
  const dispatch = useAppDispatch();
  const unlockedThrough = useUnlockedDifficulty();
  const difficulty = playableDifficulty(
    useAppSelector(
      (state) => state.ui.previewDifficulty ?? state.game.difficulty,
    ),
    unlockedThrough,
  );
  const activeGeneration = useAppSelector((state) =>
    state.game.inGame ? state.game.campaign?.generationIndex : undefined,
  );
  const busy = useAppSelector((state) => !!state.saves.transitioning);
  const uid = useAppSelector((state) => state.user.uid);
  return (
    <CampaignSetup
      difficulty={difficulty}
      uid={uid}
      unlockedThrough={unlockedThrough}
      activeGeneration={activeGeneration}
      busy={busy}
      onDifficulty={(value) => {
        if (playableDifficulty(value, unlockedThrough) === value)
          dispatch(uiDelta({ previewDifficulty: value }));
      }}
      onBack={() => dispatch(navigateBack())}
      onResume={
        activeGeneration === undefined
          ? undefined
          : () => {
              dispatch(navigate("FACILITIES"));
            }
      }
      onStart={(utilityLogo, utilityColor) => {
        void runSaveTransition(() => {
          startLegacyCampaign(
            dispatch,
            playableDifficulty(
              difficulty,
              unlockedDifficulty(achievementJournal.getSnapshot().progress),
            ),
            utilityLogo ?? randomUtilityLogo(),
            undefined,
            utilityColor,
          );
        });
      }}
    />
  );
}
