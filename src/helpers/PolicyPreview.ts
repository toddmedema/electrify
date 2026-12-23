import cloneDeep from "lodash.clonedeep";
import { GameType, PolicyChangeType, TickPresentFutureType } from "../Types";
import { generateForecastTimeline } from "../engine/Forecast";
import {
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
  summarizeTimeline,
} from "./DateTime";
import {
  emptyPolicies,
  samePolicyChoice,
  canStartPolicy,
  validPolicyChange,
} from "./Policies";
import { TICK_MINUTES } from "../Constants";
import {
  canFundTarget,
  scalableProgram,
  targetShare,
} from "./ProgramParticipation";

export function previewPolicy(
  game: GameType,
  change: PolicyChangeType,
  month: number,
) {
  if (
    !validPolicyChange(change) ||
    (change.tier === "On" &&
      (!canStartPolicy(game, change.id, change.month) ||
        (scalableProgram(change.id) &&
          !canFundTarget(
            game.policies?.programs[change.id]?.adoption ?? 0,
            targetShare(change),
          ))))
  )
    throw new Error(
      "This customer program is not available when the change takes effect",
    );
  const draft = cloneDeep(game);
  draft.policies ??= emptyPolicies(game.date.monthsElapsed);
  const program = draft.policies.programs[change.id];
  if (samePolicyChoice(change.id, change, program)) delete program.pending;
  else {
    const { id: _id, ...pending } = change;
    program.pending = pending;
  }
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  if (!now) throw new Error("No current simulation tick");
  const ticks = Math.ceil(
    ((month + 1) * MINUTES_PER_MONTH - game.date.minute) / TICK_MINUTES,
  );
  const before = generateForecastTimeline(game, now.cash, now.customers, ticks);
  const after = generateForecastTimeline(draft, now.cash, now.customers, ticks);
  const selected = (timeline: TickPresentFutureType[]) =>
    timeline.filter((t) => Math.floor(t.minute / MINUTES_PER_MONTH) === month);
  const current = selected(before);
  const changed = selected(after);
  return {
    current: current.map((t) => t.demandW),
    changed: changed.map((t) => t.demandW),
    before: summarizeTimeline(current, game.startingYear),
    after: summarizeTimeline(changed, game.startingYear),
  };
}
export type PolicyPreviewResult = ReturnType<typeof previewPolicy>;
