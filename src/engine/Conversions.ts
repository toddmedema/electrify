import { completeRenewal } from "../helpers/FacilityRenewal";
import { recordMeaningfulDecision } from "../helpers/MeaningfulDecisions";
import { desktopSimulationHooks } from "../achievements/SimulationHooks";
import { completeGasConversion } from "../helpers/GasConversion";
import {
  COAL_REPOWER_OPTIONS,
  coalRepowerConstructionEmissions,
  completeCoalRepower,
} from "../helpers/CoalRepower";
import { retrofittedResilience, upgradeInProgress } from "../helpers/Hazards";
import { TICK_MINUTES } from "../Constants";
import { type LiveTickReceipt } from "../LiveTick";
import { GameType, FacilityUpgradeType, isCoalRepower } from "../Types";
import { logGameEvent } from "./Notices";

/** Install finished technology before dispatching the next elapsed tick. */
export function completeRetrofits(
  state: GameType,
  { simulated, live }: { simulated?: boolean; live?: LiveTickReceipt } = {},
): number {
  let constructionKgco2e = 0;
  state.facilities.forEach((facility) => {
    const upgrade = upgradeInProgress(facility);
    if (!upgrade) return;
    const { upgrade: kind } = upgrade;
    const repower = isCoalRepower(kind);
    if (repower) {
      constructionKgco2e += coalRepowerConstructionEmissions(
        upgrade,
        state.date.minute,
        TICK_MINUTES,
      );
    }
    if (state.date.minute < upgrade.completesMinute) return;
    if (repower) {
      if (!completeCoalRepower(facility, state, upgrade)) return;
    } else if (kind === "renewal") {
      completeRenewal(facility, upgrade);
      if (!simulated)
        recordMeaningfulDecision(state, {
          lever: `renewal:${facility.id}`,
          label: `Retrofit ${facility.name}`,
          kind: "asset",
          before: "aged",
          after: "renewed",
        });
    } else if (kind === "combinedCycle") {
      completeGasConversion(facility, state);
      if (!simulated) desktopSimulationHooks()?.converted(state, facility.id);
    } else {
      facility.resilience = retrofittedResilience(facility, state, kind);
    }
    delete facility.upgradeInProgress;
    if (simulated) return;

    const message =
      kind === "renewal"
        ? `Retrofit complete: ${facility.name} equipment renewed.`
        : repower
          ? `Conversion complete: ${facility.name} replaces the coal plant.`
          : kind === "coldWeatherPackage"
            ? `Upgrade complete: ${facility.name} now has ${retrofitLabel(kind)}`
            : `Upgrade complete: ${facility.name} is back online with ${retrofitLabel(kind)}`;
    logGameEvent(state, "CONSTRUCTION", message, {
      actionTarget: { card: "FACILITIES", view: "FLEET" },
    });
    if (!state.multiplayer)
      live?.notices?.push({
        kind: "upgrade",
        message,
        facilityId: facility.id,
      });
  });
  return constructionKgco2e;
}

export function retrofitLabel(
  upgrade: FacilityUpgradeType | "renewal",
): string {
  if (upgrade === "renewal") return "retrofit";
  if (isCoalRepower(upgrade)) return COAL_REPOWER_OPTIONS[upgrade].name;
  return upgrade === "combinedCycle"
    ? "combined-cycle generation"
    : "a cold-weather package";
}
