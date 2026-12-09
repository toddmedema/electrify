import cloneDeep from "lodash.clonedeep";

import { SCENARIOS, TUTORIALS } from "./data/Scenarios";
import { encodeSave } from "./SaveEncoding";
import { parseSave, serializeSave } from "./SaveGame";
import { tickState } from "./reducers/Game";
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

  it("restores an older Mission 1 checkpoint at the same objective and clock", () => {
    SCENARIOS[0] = {
      ...electricity,
      startingMonth: undefined,
      facilities: electricity.facilities!.map((facility) => ({
        ...facility,
        peakW: facility.fuel === "Coal" ? 600_000_000 : 55_000_000,
      })),
    };
    let legacy: GameType;
    try {
      legacy = createGame({ scenarioId: electricity.id });
    } finally {
      SCENARIOS[0] = electricity;
    }
    const opening = {
      ...legacy,
      tutorialCampaign: true,
      tutorialStep: 0,
    } as const;
    const current = cloneDeep({ ...opening, tutorialStep: 6 });
    while (current.date.minute < 60) tickState(current);
    const packedLegacy = (game: GameType) =>
      encodeSave({ ...serializeSave(game), schemaVersion: 36 });
    const decoded = decodeTutorialCampaign({
      current: packedLegacy(current),
      opening: packedLegacy(opening),
      revision: 3,
    });

    expect(decoded?.opening.game.tutorialStep).toBe(0);
    const saved = decoded!.current;
    const step = electricity.tutorialSteps![saved.game.tutorialStep];
    expect(step.id).toBe("electricity.watchNoon");
    expect(step.pauseAtMinute?.(saved.game)).toBe(720);
    expect(saved.game.date).toEqual(current.date);
    expect(saved.game.startingMonth ?? 1).toBe(1);
    expect(saved.game.facilities).toEqual(current.facilities);
    expect(saved.game.monthlyHistory).toEqual(current.monthlyHistory);
    expect(saved.game.timeline[0].cash).toBe(current.timeline[0].cash);
    expect(parseSave(encodeSave(saved))).toEqual(saved);

    expect(
      parseSave(packedLegacy({ ...current, tutorialStep: 12 })),
    ).toBeNull();
    expect(
      parseSave(packedLegacy({ ...current, tutorialStep: 6.5 })),
    ).toBeNull();
    expect(
      parseSave(packedLegacy({ ...current, tutorialStep: 11 }))?.game
        .tutorialStep,
    ).toBe(electricity.tutorialSteps!.length);
  });

  it("restores opening, dispatch, and completed Mission 3 checkpoints from schema 38", () => {
    const opening = {
      ...createGame({ scenarioId: storage.id }),
      tutorialCampaign: true,
      tutorialStep: 0,
    } as const;
    const reading = cloneDeep({ ...opening, tutorialStep: 3 });
    const finished = cloneDeep({
      ...opening,
      tutorialStep: 8,
    });
    const packed = (game: GameType) =>
      encodeSave({ ...serializeSave(game), schemaVersion: 38 });
    expect(parseSave(packed(opening))?.game.tutorialStep).toBe(0);
    expect(
      storage.tutorialSteps![parseSave(packed(opening))!.game.tutorialStep].id,
    ).toBe("storage.setEnergy");
    const restored = parseSave(packed(reading))!;
    expect(restored.game.tutorialStep).toBe(4);
    expect(storage.tutorialSteps![restored.game.tutorialStep].id).toBe(
      "storage.reorderCoal",
    );
    expect(restored.game.facilities).toEqual(reading.facilities);
    tickState(restored.game);
    expect(parseSave(packed(finished))?.game.tutorialStep).toBe(
      storage.tutorialSteps!.length,
    );
    expect(parseSave(packed({ ...opening, tutorialStep: 9 }))).toBeNull();
    expect(
      parseSave(encodeSave(serializeSave(opening)))?.game.tutorialStep,
    ).toBe(0);
  });

  it.each([39, 40])(
    "keeps a schema %i Mission 7 checkpoint on the same objective after Trade is explained first",
    (schemaVersion) => {
      const trade = TUTORIALS.find((tutorial) => tutorial.id === 112)!;
      const opening = {
        ...createGame({ scenarioId: trade.id }),
        tutorialCampaign: true,
        tutorialStep: 2,
      } as const;
      const clock = cloneDeep({ ...opening, tutorialStep: 3 });
      const flows = cloneDeep({ ...opening, tutorialStep: 4 });
      const finished = cloneDeep({ ...opening, tutorialStep: 5 });
      const packed = (game: GameType) =>
        encodeSave({ ...serializeSave(game), schemaVersion });
      expect(parseSave(packed(opening))?.game.tutorialStep).toBe(2);
      expect(trade.tutorialSteps![2].id).toBe("trade.openFleet");
      const restored = parseSave(packed(clock))!;
      expect(restored.game.tutorialStep).toBe(4);
      expect(trade.tutorialSteps![restored.game.tutorialStep].id).toBe(
        "trade.importPower",
      );
      expect(parseSave(packed(flows))?.game.tutorialStep).toBe(5);
      expect(trade.tutorialSteps![5].id).toBe("trade.readFlows");
      expect(parseSave(packed(finished))?.game.tutorialStep).toBe(
        trade.tutorialSteps!.length,
      );
      expect(parseSave(packed({ ...opening, tutorialStep: 6 }))).toBeNull();
      expect(
        parseSave(encodeSave(serializeSave(opening)))?.game.tutorialStep,
      ).toBe(2);
    },
  );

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
