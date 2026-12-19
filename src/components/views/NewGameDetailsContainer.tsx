import { navigateBack } from "../../reducers/Card";
import { useAppSelector } from "../../Store";
import { getScenario } from "../../data/Scenarios";
import { storyHash } from "../../data/WorldEvents";
import { useFirstYearOutlook } from "../base/FirstYearOutlook";
import { useUnlockedDifficulty } from "../../achievements/useAchievements";
import { achievementJournal } from "../../achievements/Journal";
import {
  playableDifficulty,
  unlockedDifficulty,
  unlockedForPlay,
} from "../../achievements/DifficultyUnlocks";
import type { DifficultyType } from "../../Types";
import type { AppDispatch } from "../../Store";
import { connect } from "react-redux";
import { start, delta, quit } from "../../reducers/Game";
import { store } from "../../Store";
import { delta as uiDelta } from "../../reducers/UI";
import { startWithSaveGuard } from "./StartGame";
import { AppStateType, GameType } from "../../Types";
import NewGameDetails, { DispatchProps, StateProps } from "./NewGameDetails";
import type { FirstYearStatus } from "../base/CoopBrowseBar";
import { coopControls } from "../../multiplayer/Registry";
import { randomUtilityLogo } from "../../helpers/UtilityLogoAssignment";

// Co-op guests follow the host's selection.
const coopRole = () => store.getState().ui.coop?.role;

// A lobby can play any difficulty; only a solo run is limited to what its player has unlocked.
const unlockedNow = () =>
  unlockedForPlay(
    unlockedDifficulty(achievementJournal.getSnapshot().progress),
    !!coopRole(),
  );
const difficultyAllowed = (difficulty: DifficultyType) =>
  playableDifficulty(difficulty, unlockedNow()) === difficulty;
const selectedDifficulty = () =>
  playableDifficulty(
    store.getState().ui.previewDifficulty ?? store.getState().game.difficulty,
    unlockedNow(),
  );

// An explicit second parameter lets connect observe synced unlock changes.
export const mapStateToProps = (
  state: AppStateType,
  ownProps?: { unlockedThrough: DifficultyType; firstYear?: FirstYearStatus },
): StateProps => {
  const unlockedThrough = unlockedForPlay(
    ownProps?.unlockedThrough ??
      unlockedDifficulty(achievementJournal.getSnapshot().progress),
    !!state.ui.coop,
  );
  return {
    game: {
      ...state.game,
      scenarioId: state.ui.scenarioPreview ?? state.game.scenarioId,
      difficulty: playableDifficulty(
        state.ui.previewDifficulty ?? state.game.difficulty,
        unlockedThrough,
      ),
    },
    uid: state.user.uid,
    coop: state.ui.coop,
    unlockedThrough,
    firstYear: ownProps?.firstYear,
  };
};

export const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => {
  return {
    onBack: () => {
      if (coopRole() === "guest") {
        coopControls()?.back();
        return;
      }
      dispatch(navigateBack());
    },
    onDelta: (d: Partial<GameType>) => {
      if (coopRole() === "guest") return;
      if (d.difficulty && !difficultyAllowed(d.difficulty)) return;
      dispatch(uiDelta({ previewDifficulty: d.difficulty }));
    },
    onStart: (scenarioId, utilityLogo, utilityColor) => {
      const role = coopRole();
      if (role) {
        if (role === "host")
          coopControls()?.start({
            scenarioId,
            difficulty: selectedDifficulty(),
          });
        return;
      }
      startWithSaveGuard(dispatch, () => {
        const difficulty = selectedDifficulty();
        const continueMusic = store.getState().ui.musicContinuation?.pending;
        dispatch(quit(continueMusic ? { continueMusic } : undefined));
        dispatch(
          delta({
            difficulty,
            ...(utilityColor && { utilityColor }),
            utilityLogo: utilityLogo ?? randomUtilityLogo(),
          }),
        );
        dispatch(start(scenarioId));
      });
    },
  };
};

const ConnectedNewGameDetails = connect(
  mapStateToProps,
  mapDispatchToProps,
)(NewGameDetails);

export default function NewGameDetailsContainer() {
  const unlockedThrough = useUnlockedDifficulty();
  const coop = useAppSelector((state) => state.ui.coop);
  const scenario = useAppSelector((state) =>
    getScenario(
      state.ui.scenarioPreview ?? state.game.scenarioId,
      state.game.customScenario,
    ),
  );
  const difficulty = useAppSelector(
    (state) => state.ui.previewDifficulty ?? state.game.difficulty,
  );
  // A standard scenario plays one shared grid, so every seat shares one first-year forecast;
  // a stable seed keeps it the same for everyone.
  const firstYear = useFirstYearOutlook(
    coop && !coop.local && scenario && !scenario.mod
      ? {
          scenario,
          difficulty,
          seed: storyHash(`coop-setup:${scenario.id}:${difficulty}`) >>> 0,
        }
      : undefined,
  );
  return (
    <ConnectedNewGameDetails
      unlockedThrough={unlockedThrough}
      firstYear={firstYear}
    />
  );
}
