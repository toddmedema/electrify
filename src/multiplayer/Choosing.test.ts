import type { AppStateType } from "../Types";
import { rememberSetup, readSetupPreferences } from "./SetupPreferences";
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
  for (const aliases of ["invalid", ["alias", 1]])
    expect(
      validBrowseState({
        ...customStart,
        custom: {
          ...customStart.custom,
          location: { id: "City", name: "City", lat: 1, long: 1, aliases },
        },
      }),
    ).toBe(false);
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

it("rejects an empty manual couch fleet but retains the online setup", () => {
  const setup = {
    scenario: {
      ...COOP_TEST_SPEC.customScenario!,
      startingFleetSource: "manual" as const,
      facilities: [],
    },
    difficulty: COOP_TEST_SPEC.difficulty,
    buildStartingGrid: false,
  };
  rememberSetup(true, setup);
  rememberSetup(false, setup);
  expect(readSetupPreferences(false)?.scenario.startingFleetSource).toBe(
    "manual",
  );
  expect(readSetupPreferences(true)).toBeUndefined();
});

it("requires fresh guest readiness when the host opens Custom with the same rules", () => {
  const base: BrowseState = {
    session: "test",
    revision: 1,
    phase: "browsing",
    card: "CUSTOM_GAME",
    custom: { ...COOP_TEST_SPEC.customScenario!, coopSetupMode: "standard" },
    difficulty: COOP_TEST_SPEC.difficulty,
    buildStartingGrid: true,
  };
  const edited: BrowseState = {
    ...base,
    custom: { ...base.custom!, coopSetupMode: "custom" },
  };
  expect(validBrowseState(edited)).toBe(true);
  expect(selectionKey(edited)).not.toBe(selectionKey(base));
});

it("ignores a malformed saved Custom draft without dropping the Standard setup", () => {
  const scenario = COOP_TEST_SPEC.customScenario!;
  localStorage.setItem(
    "onlineGameSetup",
    JSON.stringify({
      scenario,
      difficulty: COOP_TEST_SPEC.difficulty,
      buildStartingGrid: true,
      customSetup: false,
      customDraft: {
        scenario: { ...scenario, facilities: [null] },
        buildStartingGrid: false,
      },
    }),
  );
  expect(readSetupPreferences(false)).toMatchObject({
    customSetup: false,
    customDraft: undefined,
  });
});
