import { DIFFICULTY_IDS } from "../Constants";
import {
  getStorageJson,
  getStorageString,
  setStorageKeyValue,
} from "../LocalStorage";
import type { DifficultyType, ScenarioType } from "../Types";
import { isUtilityLogo, type UtilityLogoId } from "../data/UtilityLogos";
import { validCoopCustomScenario } from "./Browse";

interface SetupPreferences {
  scenario: ScenarioType;
  difficulty: DifficultyType;
  buildStartingGrid: boolean;
}

const setupKey = (local: boolean) =>
  local ? "couchGameSetup" : "onlineGameSetup";

export function readSetupPreferences(
  local: boolean,
): SetupPreferences | undefined {
  const setup = getStorageJson<Partial<SetupPreferences>>(setupKey(local), {});
  if (
    setup.difficulty !== undefined &&
    DIFFICULTY_IDS.includes(setup.difficulty) &&
    typeof setup.buildStartingGrid === "boolean" &&
    validCoopCustomScenario(setup.scenario) &&
    (!local || setup.scenario.startingFleetSource === "regional") &&
    setup.scenario.facilities.every(
      (facility) =>
        facility &&
        typeof facility === "object" &&
        !Array.isArray(facility) &&
        (facility.name === undefined || typeof facility.name === "string"),
    )
  )
    return {
      difficulty: setup.difficulty,
      buildStartingGrid: setup.buildStartingGrid,
      scenario: setup.scenario,
    };
}

export function rememberSetup(local: boolean, setup: SetupPreferences) {
  // The preview seed belongs to this opening. A new match gets its own draw.
  const { seed: _seed, ...scenario } = setup.scenario;
  setStorageKeyValue(setupKey(local), { ...setup, scenario });
}

const logoKey = (localSeat?: string) =>
  localSeat ? `couchGameLogo:${localSeat}` : "onlineGameLogo";

export function readLogoPreference(localSeat?: string) {
  const logo = getStorageString(logoKey(localSeat), "");
  return isUtilityLogo(logo) ? logo : undefined;
}

export function rememberLogo(logo: UtilityLogoId | null, localSeat?: string) {
  setStorageKeyValue(logoKey(localSeat), logo ?? "");
}
