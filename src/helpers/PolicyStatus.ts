import { POLICIES } from "../data/Policies";
import { GameType, PolicyId, PolicyProgramType } from "../Types";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import { formatPercent, formatForecastPercent, formatWatts } from "./Format";
import {
  BuildoutPolicyId,
  buildoutComplete,
  buildoutMonths,
  buildoutMonthsDone,
  isOperatingPolicy,
  programCustomers,
  touIncrease,
} from "./Policies";
import { policyWindowLabel } from "./PolicyWindow";
import {
  participationTarget,
  targetReached,
  targetShare,
} from "./ProgramParticipation";
import {
  isFlexibilityPolicy,
  flexibilityAvailable,
} from "./CustomerFlexibility";

/**
 * A run-relative month as "Jan 2031". A fire season can open before the run did, so months may be
 * negative.
 */
export function labelMonth(game: GameType, month: number): string {
  const d = getDateFromMinute(
    (((month % 12) + 12) % 12) * MINUTES_PER_MONTH,
    game.startingYear + Math.floor(month / 12),
  );
  return `${d.month} ${d.year}`;
}

/** Build-out programs read as projects; operating offers are simply on or off. */
export function programStatus(
  game: GameType,
  id: PolicyId,
  program: PolicyProgramType,
): string {
  if (isOperatingPolicy(id)) return program.tier;
  if (isFlexibilityPolicy(id)) {
    if (
      !flexibilityAvailable(game, id, game.date.monthsElapsed + 1) &&
      program.adoption === 0
    )
      return "No eligible equipment yet";
    return program.adoption > 0
      ? `${program.tier} · rollout ${formatPercent(program.adoption)}${program.participationTarget === undefined ? "" : ` / ${participationTarget(program)}%`}`
      : program.tier;
  }
  const buildout = id as BuildoutPolicyId;
  if (buildoutComplete(program.adoption))
    return program.completedMonth === undefined
      ? "Completed"
      : `Completed ${labelMonth(game, program.completedMonth)}`;
  if (
    program.participationTarget !== undefined &&
    program.participationTarget < 100
  ) {
    if (targetReached(program.adoption, targetShare(program)))
      return `Target reached · ${formatPercent(program.adoption)} installed`;
    if (program.adoption || program.tier === "On")
      return `${program.tier === "On" ? "In progress" : "Paused"} · ${formatPercent(program.adoption)} / ${participationTarget(program)}%`;
  }
  if (program.tier === "On")
    return `In progress · month ${buildoutMonthsDone(buildout, program.adoption)} of ${buildoutMonths(buildout)}`;
  if (program.adoption > 0)
    return `Paused · month ${buildoutMonthsDone(buildout, program.adoption)} of ${buildoutMonths(buildout)}`;
  return "Not started";
}

/** The change scheduled for a program, or undefined when nothing is. */
export function pendingLabel(
  game: GameType,
  id: PolicyId,
  program: PolicyProgramType,
): string | undefined {
  const pending = program.pending;
  if (!pending) return undefined;
  const when = labelMonth(game, pending.month);
  if (id === "timeOfUse" && pending.tier === "On")
    return `${program.tier === "On" ? "Changes" : "Turns on"} ${when} · ${policyWindowLabel(pending.startHour ?? 17)} · +${touIncrease(pending)}%`;
  if (
    isFlexibilityPolicy(id) &&
    pending.tier === "On" &&
    pending.participationTarget !== undefined
  )
    return `${program.tier === "On" ? "Updates" : "Turns on"} ${when} · ${participationTarget(pending)}% target · ${policyWindowLabel(pending.startHour ?? program.startHour ?? 17)}`;
  if (isOperatingPolicy(id) || isFlexibilityPolicy(id))
    return pending.tier === "Off"
      ? `Turns off ${when}`
      : `${program.tier === "On" ? "Window moves" : "Turns on"} ${when} · ${policyWindowLabel(pending.startHour ?? program.startHour ?? 17)}`;
  if (pending.tier === "Off") return `Pauses ${when}`;
  const target =
    pending.participationTarget === undefined ||
    pending.participationTarget === 100
      ? ""
      : ` · ${participationTarget(pending)}% target`;
  return `${program.tier === "On" ? "Updates" : program.adoption > 0 ? "Resumes" : "Starts"} ${when}${target}`;
}

/** The list's status line: the current state, then any change scheduled for next month. */
export function choiceStatus(
  game: GameType,
  id: PolicyId,
  program: PolicyProgramType,
): string {
  const status = programStatus(game, id, program);
  const pending = pendingLabel(game, id, program);
  if (!pending) return status;
  return `${status} · ${pending[0].toLowerCase()}${pending.slice(1)}`;
}

/** What a finished rebate build-out leaves behind. */
export function buildoutImpact(
  game: GameType,
  id: BuildoutPolicyId,
  target = 1,
): string {
  return id === "solar"
    ? `${formatWatts(POLICIES.solar.cap * programCustomers(game) * target)} of rooftop panels`
    : `Home and business demand ${formatForecastPercent(POLICIES.efficiency.applianceSaving * target)} lower, heating and cooling ${formatForecastPercent(POLICIES.efficiency.weatherSaving * target)} lower`;
}
