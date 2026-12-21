import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { getStartingCustomers } from "../data/LocationProfiles";
import { prepareCustomSetup } from "../helpers/CustomSetup";
import { sizeCustomGameFleet } from "../helpers/CustomGameFleet";
import { withRegionalStartingFleet } from "../helpers/RegionalStartingFleet";
import { getScenarioLocation } from "../helpers/Locations";
import { canonicalRuleJson } from "../helpers/RuleIdentity";
import type { LocationType, ScenarioType } from "../Types";
import type { MatchSpec } from "./Types";

/** Both setup and authority use this recipe; only the city and opening seed vary. */
export function standardCoopSetup(location?: LocationType): ScenarioType {
  const defaults = DEFAULT_CUSTOM_SCENARIO;
  const city = location ?? getScenarioLocation(defaults);
  return prepareCustomSetup(
    withRegionalStartingFleet({
      ...defaults,
      locationId: city?.id ?? defaults.locationId,
      location: city,
      startingCustomers: getStartingCustomers(city),
    }),
  );
}

export function standardCoopScenario(scenario: ScenarioType | undefined) {
  if (scenario?.coopSetupMode !== "standard" || scenario.mod) return false;
  const city = getScenarioLocation(scenario);
  if (!city) return false;
  const {
    facilities: _actual,
    seed: _seed,
    coopSetupMode: _mode,
    ...actual
  } = scenario;
  const { facilities: _expected, ...expected } = standardCoopSetup(city);
  return canonicalRuleJson(actual) === canonicalRuleJson(expected);
}

/** The client marker alone is not eligibility. The opening budget's fleet also has
 * to be exactly the result of the shared, seeded sizing recipe. Reuse the result
 * while a live worker validates the same immutable opening more than once. */
const checkedOpenings = new Map<string, boolean>();
export function validStandardCoopOpening(spec: MatchSpec): boolean {
  const scenario = spec.customScenario;
  if (
    !scenario ||
    spec.buildStartingGrid !== true ||
    !spec.regionalLocations ||
    !Number.isSafeInteger(scenario.seed) ||
    scenario.seed! < 0 ||
    scenario.seed! > 0xffffffff ||
    !standardCoopScenario(scenario)
  )
    return false;
  const key = canonicalRuleJson(scenario);
  const cached = checkedOpenings.get(key);
  if (cached !== undefined) return cached;
  const expected = sizeCustomGameFleet(
    standardCoopSetup(getScenarioLocation(scenario)),
    scenario.seed!,
  );
  const valid =
    canonicalRuleJson(scenario.facilities) === canonicalRuleJson(expected);
  if (checkedOpenings.size >= 8)
    checkedOpenings.delete(checkedOpenings.keys().next().value!);
  checkedOpenings.set(key, valid);
  return valid;
}
