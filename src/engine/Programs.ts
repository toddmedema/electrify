import { legacyMonthOffset } from "../helpers/LegacyCampaign";
import {
  emptyPolicies,
  policyAvailable,
  canStartPolicy,
  validPolicyChange,
  samePolicyChoice,
  isOperatingPolicy,
  buildoutComplete,
} from "../helpers/Policies";
import { POLICIES } from "../data/Policies";
import { isFlexibilityPolicy } from "../helpers/CustomerFlexibility";
import { policyChoiceLabel } from "../helpers/PolicyWindow";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { recordMeaningfulDecision } from "../helpers/MeaningfulDecisions";
import { getScenario } from "../data/Scenarios";
import { GameType } from "../Types";
import { reforecastSupply } from "./Forecast";

export function applyPolicyEdit(
  state: GameType,
  payload: unknown,
  cancel: boolean,
): boolean {
  const scenario = getScenario(state.scenarioId, state.customScenario);
  if (
    !validPolicyChange(payload) ||
    !policyAvailable(state) ||
    !scenario ||
    !state.timeline.length ||
    state.date.monthsElapsed !==
      Math.floor(state.date.minute / MINUTES_PER_MONTH) ||
    payload.month !== state.date.monthsElapsed + 1 ||
    payload.month >= scenario.durationMonths + legacyMonthOffset(state)
  )
    return false;
  if (
    !cancel &&
    payload.tier === "On" &&
    !canStartPolicy(state, payload.id, payload.month)
  )
    return false;
  const existing = state.policies?.programs[payload.id];
  // A finished build-out has nothing left to fund, pause or resume.
  if (
    !cancel &&
    !isOperatingPolicy(payload.id) &&
    !isFlexibilityPolicy(payload.id) &&
    buildoutComplete(existing?.adoption ?? 0)
  )
    return false;
  const before = policyChoiceLabel(payload.id, existing?.pending ?? existing);
  if (cancel) {
    if (
      !existing?.pending ||
      existing.pending.month !== payload.month ||
      !samePolicyChoice(payload.id, existing.pending, payload)
    )
      return false;
    delete existing.pending;
  } else {
    if (
      samePolicyChoice(
        payload.id,
        payload,
        existing?.pending ?? existing ?? { tier: "Off" },
      )
    )
      return false;
    state.policies ??= emptyPolicies(state.date.monthsElapsed);
    const program = state.policies.programs[payload.id];
    if (samePolicyChoice(payload.id, payload, program)) delete program.pending;
    else {
      const { id: _id, ...pending } = payload;
      program.pending = pending;
    }
  }
  const program = state.policies!.programs[payload.id];
  const after = policyChoiceLabel(
    payload.id,
    cancel ? existing : (program.pending ?? program),
  );
  recordMeaningfulDecision(state, {
    lever: `policy:${payload.id.toLowerCase()}`,
    label: POLICIES[payload.id].name,
    kind: "policy",
    before,
    after,
  });
  // Accepted changes start next month; the current month's demand and customer balance
  // already happened. Long-range callers project the new pending state independently.
  state.timeline = reforecastSupply(state, { simulated: true });
  return true;
}
