import type { GameType, PolicyId, PolicyProgramType } from "../Types";
import { touIncrease } from "./Policies";
import { MINUTES_PER_MONTH } from "./DateTime";

/** Start one hour before the forecast peak, keeping it inside the four-hour window. */
export function suggestedPolicyStartHour(game: GameType): number {
  const nextMonth = (game.date.monthsElapsed + 1) * MINUTES_PER_MONTH;
  const upcoming = game.timeline.filter((tick) => tick.minute >= nextMonth);
  const forecast = upcoming.length
    ? upcoming.filter((tick) => tick.minute < nextMonth + MINUTES_PER_MONTH)
    : game.timeline.filter((tick) => tick.minute >= game.date.minute);
  const peak = forecast.reduce<(typeof forecast)[number] | undefined>(
    (highest, tick) =>
      !highest || tick.demandW > highest.demandW ? tick : highest,
    undefined,
  );
  return peak
    ? (Math.floor((peak.minute % MINUTES_PER_MONTH) / 60) + 23) % 24
    : 17;
}

export function policyWindowLabel(startHour: number, hours = 4): string {
  const clock = (hour: number) => `${String(hour % 24).padStart(2, "0")}:00`;
  return `${clock(startHour)}–${clock(startHour + hours)}${startHour + hours >= 24 ? " (next day)" : ""}`;
}

export function policyChoiceLabel(
  id: PolicyId,
  choice?: Pick<PolicyProgramType, "tier" | "startHour" | "touIncreasePercent">,
): string {
  if (!choice || choice.tier === "Off") return "Off";
  if (id === "timeOfUse")
    return `On · ${policyWindowLabel(choice.startHour ?? 17)} · +${touIncrease(choice)}%`;
  return id === "curtailment" || id === "evCharging" || id === "battery"
    ? `On · ${policyWindowLabel(choice.startHour ?? 17)}`
    : choice.tier;
}
