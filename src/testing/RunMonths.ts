import cloneDeep from "lodash.clonedeep";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import reducer from "../reducers/Game";
import { tickState } from "../engine/Tick";
import { chooseScenarioResponse } from "../reducers/GameActions";
import type { GameType } from "../Types";

export function runMonths(state: GameType, months: number) {
  if (!Number.isSafeInteger(months) || months < 0) {
    throw new Error("Simulation months must be a non-negative safe integer");
  }
  const until = state.date.monthsElapsed + months;
  while (state.date.monthsElapsed < until) {
    const decision = pendingScenarioChoice(state);
    if (decision) {
      const option = decision.options.find(
        (option) => option.cost(state.difficulty) === 0,
      );
      if (!option) {
        throw new Error(`Simulation has no free response for ${decision.id}`);
      }
      Object.assign(
        state,
        cloneDeep(
          reducer(
            cloneDeep(state),
            chooseScenarioResponse({
              decisionId: decision.id,
              optionId: option.id,
            }),
          ),
        ),
      );
    }
    const previousMinute = state.date.minute;
    tickState(state);
    if (state.date.minute <= previousMinute) {
      throw new Error(
        `Simulation stopped advancing at month ${state.date.monthsElapsed}`,
      );
    }
  }
}
