import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import saves, { sessionChanged } from "../../SaveLibrary";
import { configureStore, UnknownAction } from "@reduxjs/toolkit";
import { achievementJournal } from "../../achievements/Journal";
import { emptyRecord } from "../../achievements/Progress";
import { SaveMetadata } from "../../Types";
import type { AppDispatch } from "../../Store";
import { TUTORIALS } from "../../data/Scenarios";
import { navigate } from "../../reducers/Card";
import { openTutorialCampaign } from "../../TutorialCampaign";
import MainMenuContainer, { mapDispatchToProps } from "./MainMenuContainer";

jest.mock("../../SaveSession", () => ({
  saveSessionMiddleware:
    () => (next: (action: unknown) => unknown) => (action: unknown) =>
      next(action),
  runSaveTransition: (proceed: () => void) => {
    proceed();
    return Promise.resolve(true);
  },
  resumeSavedGame: jest.fn(),
}));

jest.mock("../../TutorialCampaign", () => ({
  hasTutorialCampaign: () => false,
  openTutorialCampaign: jest.fn(async () => undefined),
}));

jest.mock("./SavedGamesLoader", () => ({ loadSavedGames: async () => {} }));
jest.mock("./Valley", () => ({ Valley: () => null }));

let entries: SaveMetadata[] = [];

function selectMenuAction(action: "onStart" | "onTutorials"): UnknownAction[] {
  const actions: UnknownAction[] = [];
  const dispatch = ((action: UnknownAction) => {
    actions.push(action);
    return action;
  }) as AppDispatch;
  mapDispatchToProps(dispatch, () => entries)[action]();
  return actions;
}

describe("MainMenuContainer", () => {
  beforeEach(() => {
    localStorage.clear();
    achievementJournal.refresh();
    entries = [];
  });

  it("offers Saves without Continue while only incompatible backups exist", async () => {
    const store = configureStore({ reducer: { saves, settings: () => ({}) } });
    render(
      <Provider store={store}>
        <MainMenuContainer />
      </Provider>,
    );
    await screen.findByRole("button", { name: "Play" });
    const savesButton = () => screen.queryByRole("button", { name: "Saves" });
    expect(savesButton()).toBeNull();
    act(() => {
      store.dispatch(
        sessionChanged({
          cloudUid: "one",
          incompatibleCloudSaves: [
            { id: "old", version: "previous", code: "unsupported" },
          ],
        }),
      );
    });
    expect(savesButton()).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    act(() => {
      store.dispatch(
        sessionChanged({ cloudUid: "two", incompatibleCloudSaves: [] }),
      );
    });
    expect(savesButton()).toBeNull();
  });

  it("opens the game selection for a brand-new player", () => {
    expect(selectMenuAction("onStart")).toEqual([navigate("NEW_GAME")]);
  });

  it("starts the next tutorial after a lesson is restored from the account", () => {
    achievementJournal.merge({
      ...emptyRecord(),
      tutorials: [TUTORIALS[0].id],
    });
    selectMenuAction("onTutorials");
    expect(openTutorialCampaign).toHaveBeenCalledWith(
      expect.any(Function),
      TUTORIALS[1].id,
    );
  });

  it("opens the mission list when an unfinished save exists", () => {
    entries = [
      {
        id: "saved",
        status: "inProgress",
        createdAt: "2026-10-01",
        lastPlayedAt: "2026-10-01",
      } as SaveMetadata,
    ];
    expect(selectMenuAction("onStart")).toEqual([navigate("NEW_GAME")]);
  });
});
