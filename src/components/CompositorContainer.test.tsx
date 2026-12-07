import { tutorialCompleteDialog } from "./tutorials/CompleteDialog";
import { render, screen } from "@testing-library/react";
import { store } from "../Store";
import { getPlayedScenarioIds } from "../LocalStorage";
import { quit, delta } from "../reducers/Game";
import { TUTORIALS } from "../data/Scenarios";
import { UnknownAction } from "@reduxjs/toolkit";
import { SCENARIOS } from "../data/Scenarios";
import { reprioritizeFacility, togglePauseFacility } from "../reducers/Game";
import { generatorSizeChanged } from "../reducers/GameActions";
import type { AppDispatch } from "../Store";
import { CardNameType, NavigateActionType, TutorialStepType } from "../Types";
import { mapDispatchToProps } from "./CompositorContainer";

// Where `loaded` drops the player, and so where every walkthrough starts
const STARTING_CARD: CardNameType = "FACILITIES";

function walkthrough(name: string): TutorialStepType[] {
  const scenario = SCENARIOS.find((s) => s.name === name);
  if (!scenario || !scenario.tutorialSteps) {
    throw new Error(`No walkthrough named ${name}`);
  }
  return scenario.tutorialSteps;
}

function cardOf(step: TutorialStepType): CardNameType | undefined {
  if (!step.card) {
    return undefined;
  }
  return typeof step.card === "string" ? step.card : step.card.name;
}

interface Move {
  steps: TutorialStepType[];
  fromStep: number;
  toStep: number;
  currentCard: CardNameType;
}

/**
 * Runs one step change and collects what it dispatched. The actions are captured rather than
 * reduced because the card reducer logs analytics and pushes browser history, neither of which
 * this is about - all that matters is which card the walkthrough asks for.
 */
function step(move: Move): UnknownAction[] {
  const dispatched: UnknownAction[] = [];
  mapDispatchToProps(((action: UnknownAction) => {
    dispatched.push(action);
    return action;
  }) as AppDispatch).onTutorialStep({
    fromStep: move.fromStep,
    toStep: move.toStep,
    tutorialSteps: move.steps,
    scenarioId: 1,
    currentCard: move.currentCard,
  });
  return dispatched;
}

function navigatedTo(dispatched: UnknownAction[]): CardNameType | undefined {
  const navigations = dispatched.filter((a) => a.type === "card/navigate");
  if (navigations.length > 1) {
    throw new Error(
      `One step change dispatched ${navigations.length} navigations`,
    );
  }
  if (navigations.length === 0) {
    return undefined;
  }
  // card/navigate takes either a bare card name or a full navigation object
  const payload = navigations[0].payload as string | NavigateActionType;
  return (typeof payload === "string" ? payload : payload.name) as CardNameType;
}

describe("onTutorialStep", () => {
  const generators = walkthrough("Mission 2: Generators");

  /**
   * Regression test. Back used to dispatch the previous step's onNext, which only ever modelled
   * moving forwards, so nothing undid the navigation the forward step performed: the player was
   * left on the build screen while the step's target lived on Facilities, so the objective had
   * no relevant control to identify.
   */
  it("navigates back onto the card holding the previous step's target", () => {
    const dispatched = step({
      steps: generators,
      fromStep: 1,
      toStep: 0,
      currentCard: "BUILD_GENERATORS",
    });
    expect(navigatedTo(dispatched)).toBe(STARTING_CARD);
    expect(dispatched).toContainEqual(
      expect.objectContaining({ payload: { tutorialStep: 0 } }),
    );
  });

  it("navigates back into a pane a later step closed", () => {
    const finances = walkthrough("Mission 4: Finances");
    const capstone = finances.findIndex((candidate) => candidate.capstone);
    const dispatched = step({
      steps: finances,
      fromStep: capstone,
      toStep: capstone - 1,
      currentCard: "INSIGHTS",
    });
    expect(navigatedTo(dispatched)).toBe("PROGRAMS");
  });

  it("doesn't navigate while stepping within a single card", () => {
    expect(
      navigatedTo(
        step({
          steps: generators,
          fromStep: 1,
          toStep: 2,
          currentCard: "FACILITIES",
        }),
      ),
    ).toBeUndefined();
  });

  describe("one-way side effects", () => {
    const sideEffect = { type: "test/onNext" };
    const steps: TutorialStepType[] = [
      {
        card: "FACILITIES",
        target: "#first",
        action: "Tap first",
        content: <span />,
        onNext: () => sideEffect,
      },
      {
        card: "INSIGHTS",
        target: "#second",
        action: "Tap second",
        content: <span />,
      },
    ];

    it("fires onNext when leaving a step forwards", () => {
      expect(
        step({ steps, fromStep: 0, toStep: 1, currentCard: "FACILITIES" }),
      ).toContainEqual(sideEffect);
    });

    it("doesn't repeat onNext when stepping backwards", () => {
      expect(
        step({ steps, fromStep: 1, toStep: 0, currentCard: "INSIGHTS" }),
      ).not.toContainEqual(sideEffect);
    });
  });

  it("carries the guided generator purchase into its capstone", () => {
    const capstone = generators.findIndex((candidate) => candidate.capstone);
    expect(capstone).toBeGreaterThan(0);

    const dispatched = step({
      steps: generators,
      fromStep: capstone - 1,
      toStep: capstone,
      currentCard: "FACILITIES",
    });

    expect(dispatched.map((action) => action.type)).toEqual(["game/delta"]);
    expect(dispatched[0].payload).toEqual({ tutorialStep: capstone });
  });

  // Regression test. Tapping 1x is what finishes the step before this capstone, and rebuilding
  // the scenario on entry reloaded the game and paused the clock the player had just started
  it.each(["Mission 1: Electricity", "Mission 4: Finances"])(
    "keeps %s progress when entering its capstone",
    (mission) => {
      const steps = walkthrough(mission);
      const capstone = steps.findIndex((candidate) => candidate.capstone);

      const dispatched = step({
        steps: steps,
        fromStep: capstone - 1,
        toStep: capstone,
        currentCard: cardOf(steps[capstone - 1])!,
      });

      expect(dispatched.map((action) => action.type)).toEqual(
        mission === "Mission 4: Finances"
          ? ["card/navigate", "game/delta"]
          : ["game/delta"],
      );
      expect(navigatedTo(dispatched)).toBe(
        mission === "Mission 4: Finances" ? "INSIGHTS" : undefined,
      );
      expect(dispatched[dispatched.length - 1].payload).toEqual({
        tutorialStep: capstone,
      });
    },
  );

  it("still rebuilds capstones that require an authored checkpoint", () => {
    const storage = walkthrough("Mission 3: Storage");
    const capstone = storage.findIndex((candidate) => candidate.capstone);

    const dispatched = step({
      steps: storage,
      fromStep: capstone - 1,
      toStep: capstone,
      currentCard: "FACILITIES",
    });

    expect(dispatched.map((action) => action.type)).toEqual([
      "game/quit",
      "game/start",
      "game/delta",
    ]);
    expect(dispatched[2].payload).toEqual({ tutorialStep: capstone });
  });
});

describe("walkthrough steps", () => {
  const tutorials = SCENARIOS.filter((s) => s.tutorialSteps);
  const actionGateTypes = new Set<string>([
    generatorSizeChanged.type,
    reprioritizeFacility.type,
    togglePauseFacility.type,
  ]);

  it("uses real game actions for every action gate", () => {
    const declared = tutorials.flatMap(
      (scenario) =>
        scenario.tutorialSteps?.flatMap((tutorialStep) =>
          tutorialStep.advanceOnAction &&
          typeof tutorialStep.advanceOnAction !== "function"
            ? ([] as string[]).concat(tutorialStep.advanceOnAction)
            : [],
        ) || [],
    );
    expect(declared.filter((type) => !actionGateTypes.has(type))).toEqual([]);
  });

  // Walk each walkthrough forwards and then all the way back, tracking the card the store
  // would be showing. Any step whose target isn't on the current card would point at nothing
  it("shows each guided step's card in both directions", () => {
    tutorials.forEach((scenario) => {
      const steps = scenario.tutorialSteps as TutorialStepType[];
      let card: CardNameType = STARTING_CARD;
      expect(cardOf(steps[0])).toBe(card);

      const moves: Array<[number, number]> = [];
      for (let i = 0; i < steps.length - 1; i++) {
        moves.push([i, i + 1]);
      }
      for (let i = steps.length - 1; i > 0; i--) {
        moves.push([i, i - 1]);
      }

      moves.forEach(([fromStep, toStep]) => {
        const dispatched = step({ steps, fromStep, toStep, currentCard: card });
        const destination = navigatedTo(dispatched);
        if (destination) {
          card = destination;
        } else if (dispatched.some((action) => action.type === "game/start")) {
          // Capstones restart through Loading; its eventual card is outside this dispatch unit.
          card = STARTING_CARD;
          return;
        }
        // A step that declares no card (a "tap the navigation" step) leaves the player on
        // whatever card they are on, so there is nothing to check it against
        const declared = cardOf(steps[toStep]);
        if (declared === undefined) {
          return;
        }
        expect([scenario.name, toStep, card]).toEqual([
          scenario.name,
          toStep,
          declared,
        ]);
      });
    });
  });
});

it("exiting an unfinished tutorial does not mark it complete", () => {
  window.localStorage.clear();
  store.dispatch(
    delta({ inGame: true, scenarioId: TUTORIALS[0].id, tutorialStep: 1 }),
  );
  store.dispatch(quit());
  expect(store.getState().game.inGame).toBe(false);
  expect(getPlayedScenarioIds()).not.toContain(TUTORIALS[0].id);
});

it.each(TUTORIALS)("keeps the completed $name setup playable", (scenario) => {
  store.dispatch(
    delta({
      inGame: true,
      scenarioId: scenario.id,
      tutorialStep: scenario.tutorialSteps!.length,
      speed: "PAUSED",
    }),
  );
  store.dispatch(tutorialCompleteDialog(store.dispatch, { title: "Complete" }));
  const before = store.getState().game;
  const completion = store.getState().ui.dialog;
  expect(completion.tertiaryLabel).toBe("Keep playing");
  expect(completion.tertiaryAction).toEqual(expect.any(Function));
  completion.tertiaryAction!({} as React.MouseEvent<HTMLElement>);
  expect(store.getState().ui.dialog.open).toBe(false);
  expect(store.getState().game).toEqual(before);
  expect(store.getState().game.inGame).toBe(true);
});

it("says tutorial, not mission, in the end-of-tutorial dialog", () => {
  store.dispatch(
    delta({ inGame: true, scenarioId: TUTORIALS[0].id, tutorialStep: 1 }),
  );
  store.dispatch(
    tutorialCompleteDialog(store.dispatch, {
      title: "Mission complete!",
      nextTutorial: TUTORIALS[1],
    }),
  );
  const dialog = store.getState().ui.dialog;
  expect(dialog.title).toBe("🎉 Tutorial complete!");
  const { unmount } = render(<>{dialog.message}</>);
  expect(screen.getByText(/Tutorial 2 of/)).toBeInTheDocument();
  expect(screen.queryByText(/Mission \d+ of/)).not.toBeInTheDocument();
  unmount();
});
