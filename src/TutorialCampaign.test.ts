import { TUTORIALS } from "./data/Scenarios";
import { encodeSave } from "./SaveEncoding";
import { serializeSave } from "./SaveGame";
import { createGame } from "./testing/Simulator";
import {
  carriesTutorialGrid,
  decodeTutorialCampaign,
} from "./TutorialCampaign";
import type { GameType } from "./Types";

function save(game: GameType) {
  return encodeSave(serializeSave(game));
}

describe("tutorial campaign checkpoints", () => {
  const [electricity, generators, storage] = TUTORIALS;

  it("opens the next chapter with the teaching utility and loads the retained grid beside a separate exercise", () => {
    expect(carriesTutorialGrid(electricity.id, generators.id)).toBe(true);
    expect(carriesTutorialGrid(generators.id, storage.id)).toBe(false);
    const original = createGame({ scenarioId: electricity.id });
    const teaching = {
      ...original,
      scenarioId: generators.id,
      runIdentity: undefined,
      tutorialCampaign: true,
      tutorialStep: 0,
    } as const;
    const exercise = {
      ...createGame({ scenarioId: storage.id }),
      tutorialCampaign: true,
      tutorialStep: 0,
    } as const;
    const decoded = decodeTutorialCampaign({
      current: save({ ...exercise, tutorialStep: 2 }),
      opening: save(exercise),
      teachingGrid: save(teaching),
      revision: 3,
    });
    expect(decoded?.current.game.tutorialStep).toBe(2);
    expect(decoded?.opening.game.tutorialStep).toBe(0);
    expect(decoded?.teachingGrid?.game.facilities).toEqual(original.facilities);
    expect(decoded?.teachingGrid?.game.date).toEqual(original.date);
    expect(decoded?.teachingGrid?.game.timeline[0].cash).toBe(
      original.timeline[0].cash,
    );
  });

  it("rejects an invalid checkpoint position or the opening from a different chapter", () => {
    const electricityGame = {
      ...createGame({ scenarioId: electricity.id }),
      tutorialCampaign: true,
      tutorialStep: 0,
    } as const;
    const other = {
      ...createGame({ scenarioId: storage.id }),
      tutorialCampaign: true,
      tutorialStep: 0,
    } as const;
    const opening = save(electricityGame);
    expect(
      decodeTutorialCampaign({
        current: save({ ...electricityGame, tutorialStep: 999 }),
        opening,
        revision: 1,
      }),
    ).toBeUndefined();
    expect(
      decodeTutorialCampaign({ current: save(other), opening, revision: 1 }),
    ).toBeUndefined();
    expect(
      decodeTutorialCampaign({
        current: save({ ...electricityGame, tutorialCampaign: undefined }),
        opening,
        revision: 1,
      }),
    ).toBeUndefined();
  });
});
