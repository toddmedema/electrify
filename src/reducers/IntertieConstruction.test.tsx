import { getCostTableDeflator } from "../data/Economy";
import { corridorsForGame } from "../data/IntertieAccess";
import cloneDeep from "lodash.clonedeep";
import { getTimeFromTimeline } from "../helpers/DateTime";
import { currentTick } from "../helpers/GameSelectors";
import { createGame } from "../testing/Simulator";
import gameReducer, {
  buildTransmissionLine,
  cancelTransmissionLine,
  togglePauseTransmissionLine,
  tickState,
} from "./Game";
import { GameType } from "../Types";
import { parseSave, serializeSave } from "../SaveGame";

const CORRIDOR = "california-north";

/** A California run whose northern intertie is already open and carrying power. */
function openIntertie(financed = false): GameType {
  const game = createGame({ scenarioId: 100, seed: 61 });
  getTimeFromTimeline(game.date.minute, game.timeline)!.cash = 100000000000;
  const state = cloneDeep(
    gameReducer(
      game,
      buildTransmissionLine({ corridorId: CORRIDOR, financed }),
    ),
  );
  state.transmission!.lines[0].yearsToBuildLeft = 0;
  return state;
}

describe("building interties", () => {
  it.each([false, true])(
    "orders and saves the fixed project (financed: %s)",
    (financed) => {
      const game = createGame({ scenarioId: 100, seed: 61 });
      currentTick(game)!.cash = 1e9;
      const built = gameReducer(
        game,
        buildTransmissionLine({ corridorId: CORRIDOR, financed }),
      );
      const line = built.transmission!.lines[0];
      const catalogue = corridorsForGame({
        ...game,
        date: { year: 2023 },
      }).find((c) => c.id === CORRIDOR)!;
      expect(catalogue.buildCost).toBe(67.5e6);
      const cost = 67.5e6 * getCostTableDeflator(2020);
      expect(line).toMatchObject({
        capacityW: 225e6,
        buildCost: cost,
        yearsToBuildLeft: 1.45,
        financed,
      });
      expect(line.annualOperatingCost).toBeCloseTo(1219694.69, 2);
      expect(line.constructionKgco2eTotal).toBeGreaterThan(0);
      expect(currentTick(game)!.cash - currentTick(built)!.cash).toBeCloseTo(
        financed ? cost * 0.2 : cost,
      );
      const checkpoint = cloneDeep(serializeSave(built));
      expect(parseSave(checkpoint)?.game.transmission!.lines).toEqual([line]);
      checkpoint.game.transmission!.lines[0].capacityW += 1;
      expect(parseSave(checkpoint)).toBeNull();
    },
  );

  it("accrues construction emissions over the full project schedule", () => {
    const game = openIntertie();
    const line = game.transmission!.lines[0];
    line.yearsToBuildLeft = 1.45;
    tickState(game);
    const progress = game.transmission!.lines[0];
    expect(
      progress.constructionKgco2eEmitted! / progress.constructionKgco2eTotal!,
    ).toBeCloseTo((1.45 - progress.yearsToBuildLeft) / 1.45, 10);
  });
});

describe("intertie operating controls", () => {
  it.each([false, true])(
    "cancels construction and settles financing (%s)",
    (financed) => {
      const initial = createGame({ scenarioId: 100, seed: 249007 });
      const before = getTimeFromTimeline(
        initial.date.minute,
        initial.timeline,
      )!.cash;
      const built = gameReducer(
        initial,
        buildTransmissionLine({ corridorId: CORRIDOR, financed }),
      );
      const line = built.transmission!.lines[0];
      expect(line).toBeDefined();
      const malformed = "bad" as unknown as number;
      expect(gameReducer(built, cancelTransmissionLine(malformed))).toBe(built);
      const cancelled = gameReducer(built, cancelTransmissionLine(line.id));
      expect(cancelled.transmission!.lines).toHaveLength(0);
      expect(
        getTimeFromTimeline(cancelled.date.minute, cancelled.timeline)!.cash,
      ).toBeCloseTo(before);
      expect(
        cancelled.meaningfulDecisions.some(
          (d) => d.lever === `intertie:${line.id}`,
        ),
      ).toBe(false);
    },
  );
  it("pauses dispatch, preserves loan payments and resumes", () => {
    const initial = openIntertie(true);
    const line = initial.transmission!.lines[0];
    const paused = gameReducer(initial, togglePauseTransmissionLine(line.id));
    expect(paused.transmission!.lines[0].paused).toBe(true);
    expect(paused.transmission!.lines[0].currentFlowW).toBe(0);
    expect(
      getTimeFromTimeline(paused.date.minute, paused.timeline)!
        .transmissionCapacityW,
    ).toBe(0);
    expect(paused.transmission!.lines[0].loanAmountLeft).toBe(
      line.loanAmountLeft,
    );
    expect(
      parseSave(serializeSave(paused))?.game.transmission!.lines[0].paused,
    ).toBe(true);
    const resumed = gameReducer(paused, togglePauseTransmissionLine(line.id));
    expect(resumed.transmission!.lines[0].paused).toBe(false);
    expect(
      getTimeFromTimeline(resumed.date.minute, resumed.timeline)!
        .transmissionCapacityW,
    ).toBeGreaterThan(0);
    expect(gameReducer(resumed, cancelTransmissionLine(line.id))).toEqual(
      resumed,
    );
  });
});
