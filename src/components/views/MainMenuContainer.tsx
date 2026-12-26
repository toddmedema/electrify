import { unlockAudio } from "../../data/Audio";
import type { AppDispatch } from "../../Store";
import { connect } from "react-redux";
import { AppStateType, SaveMetadata } from "../../Types";
import { store } from "../../Store";
import { TUTORIALS } from "../../data/Scenarios";
import { achievementJournal } from "../../achievements/Journal";
import { navigate } from "../../reducers/Card";
import {
  hasTutorialCampaign,
  openTutorialCampaign,
} from "../../TutorialCampaign";
import { change as changeSettings } from "../../reducers/Settings";
import { feedbackOpen } from "../../reducers/UI";
import { selectContinueSave } from "../../SaveModel";
import { showMultiplayerLobby } from "../../multiplayer/Registry";
import { resumeSavedGame } from "../../SaveSession";
import MainMenu, { DispatchProps, StateProps } from "./MainMenu";
import { loadSavedGames } from "./SavedGamesLoader";

const mapStateToProps = (state: AppStateType): StateProps => {
  const saved = selectContinueSave(state.saves?.entries || []);
  return {
    audioEnabled: state.settings.audioEnabled,
    hasSavedGame: !!saved,
    hasSavedGames: !!(
      state.saves?.entries.length || state.saves?.incompatibleCloudSaves?.length
    ),
    resumeTutorials: hasTutorialCampaign(),
  };
};

export const mapDispatchToProps = (
  dispatch: AppDispatch,
  getEntries: () => SaveMetadata[] = () => store.getState().saves.entries,
): DispatchProps => {
  return {
    onAudioChange: (v: boolean) => {
      if (v) unlockAudio();
      dispatch(changeSettings({ audioEnabled: v }));
    },
    onContinue: () => {
      const saved = selectContinueSave(getEntries());
      if (saved) void resumeSavedGame(saved.id);
    },
    onPlayWithFriends: () => showMultiplayerLobby(),
    onLocalCoop: () => showMultiplayerLobby("local"),
    onSavedGames: () => {
      dispatch(navigate("SAVED_GAMES"));
    },
    onSavedGamesVisible: () => {
      // Best effort: the screen still loads on demand if this fetch fails.
      void loadSavedGames().catch(() => undefined);
    },
    onManual: () => {
      dispatch(navigate("MANUAL"));
    },
    onFeedback: () => {
      dispatch(feedbackOpen({ source: "game-menu" }));
    },
    onSettings: () => {
      dispatch(navigate("SETTINGS"));
    },
    onMods: () => {
      dispatch(navigate("MODS"));
    },
    onAchievements: () => {
      dispatch(navigate("ACHIEVEMENTS"));
    },
    onStart: () => {
      dispatch(navigate("NEW_GAME"));
    },
    onTutorials: () => {
      const completed = achievementJournal.getSnapshot().progress.tutorials;
      const next = TUTORIALS.find(
        (tutorial) => !completed.includes(tutorial.id),
      );
      // A saved chapter wins over the journal; the id only starts a new campaign.
      void openTutorialCampaign(dispatch, next?.id ?? TUTORIALS[0].id);
    },
  };
};

const MainMenuContainer = connect(mapStateToProps, (dispatch: AppDispatch) =>
  mapDispatchToProps(dispatch),
)(MainMenu);

export default MainMenuContainer;
