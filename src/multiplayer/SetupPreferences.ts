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
  customSetup?: boolean;
  customDraft?: { scenario: ScenarioType; buildStartingGrid: boolean };
}

const setupKey = (local: boolean) =>
  local ? "couchGameSetup" : "onlineGameSetup";

function isSetupScenario(
  value: unknown,
  local: boolean,
): value is ScenarioType {
  return (
    validCoopCustomScenario(value) &&
    (!local || value.startingFleetSource === "regional") &&
    value.facilities.every(
      (facility) =>
        facility &&
        typeof facility === "object" &&
        !Array.isArray(facility) &&
        (facility.name === undefined || typeof facility.name === "string"),
    )
  );
}

export function readSetupPreferences(
  local: boolean,
): SetupPreferences | undefined {
  const setup = getStorageJson<Partial<SetupPreferences>>(setupKey(local), {});
  if (
    setup.difficulty !== undefined &&
    DIFFICULTY_IDS.includes(setup.difficulty) &&
    typeof setup.buildStartingGrid === "boolean" &&
    isSetupScenario(setup.scenario, local) &&
    (setup.customSetup === undefined || typeof setup.customSetup === "boolean")
  )
    return {
      difficulty: setup.difficulty,
      buildStartingGrid: setup.buildStartingGrid,
      scenario: setup.scenario,
      customSetup: setup.customSetup,
      customDraft:
        typeof setup.customDraft?.buildStartingGrid === "boolean" &&
        isSetupScenario(setup.customDraft.scenario, local)
          ? setup.customDraft
          : undefined,
    };
}

export function rememberSetup(local: boolean, setup: SetupPreferences) {
  // The preview seed belongs to this opening. A new match gets its own draw.
  const { seed: _seed, ...scenario } = setup.scenario;
  const customDraft = setup.customDraft && {
    ...setup.customDraft,
    scenario: { ...setup.customDraft.scenario, seed: undefined },
  };
  setStorageKeyValue(setupKey(local), { ...setup, scenario, customDraft });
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
