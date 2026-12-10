import type { AppStateType } from "../Types";
import { hostSelection } from "./Choosing";
import {
  browseSpec,
  selectionKey,
  validBrowseState,
  type BrowseState,
} from "./Browse";
import { COOP_TEST_SPEC } from "../testing/MultiplayerFixtures";

it("requires fresh guest readiness when the host changes the starting grid option", () => {
  const standard: BrowseState = {
    session: "test",
    revision: 1,
    phase: "browsing",
    card: "CUSTOM_GAME",
    custom: COOP_TEST_SPEC.customScenario,
    difficulty: COOP_TEST_SPEC.difficulty,
  };
  const customStart = { ...standard, buildStartingGrid: true };
  expect(validBrowseState(customStart)).toBe(true);
  expect(validBrowseState({ ...customStart, buildStartingGrid: "true" })).toBe(
    false,
  );
  expect(browseSpec(customStart)?.buildStartingGrid).toBe(true);
  expect(selectionKey(customStart)).not.toBe(selectionKey(standard));
  expect(selectionKey({ ...customStart, buildStartingGrid: false })).toBe(
    selectionKey(standard),
  );
});

it("mirrors the host's difficulty without holding it back for single-player unlocks", () => {
  const state = {
    card: { name: "NEW_GAME_DETAILS" },
    game: { difficulty: "CEO" },
    ui: { scenarioPreview: 101 },
  } as AppStateType;
  expect(hostSelection(state)).toMatchObject({
    scenarioId: 101,
    difficulty: "CEO",
  });
  expect(
    hostSelection({
      ...state,
      ui: { ...state.ui, previewDifficulty: "Intern" },
    }),
  ).toMatchObject({ difficulty: "Intern" });
});
