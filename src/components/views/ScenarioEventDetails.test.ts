import {
  LEGACY_GENERATIONS,
  legacyRuleDefinitions,
} from "../../data/LegacyCampaign";
import {
  FORECASTING_HEAT_WAVE_KEY,
  OFFICIAL_SCENARIO_RULES,
} from "../../data/OfficialScenarioRules";
import {
  SCENARIO_CHOICE_RULES,
  catalogChoiceKey,
} from "../../data/ScenarioChoiceRules";
import type { RuleEvent } from "../../data/ScenarioRules";
import { ACROSS_THE_VALLEY_MARKET } from "../../data/UtilityExpansion";
import {
  scenarioChoiceDetail,
  scenarioEventDetail,
  scenarioLoadDetail,
  scenarioRuleEventDetail,
} from "./ScenarioEventDetails";
import { modScenario } from "../../mods/ModScenario";
import { createGame } from "../../testing/Simulator";
import { selectUpcomingStoryEvents } from "./StoryEventSelectors";
import type { AppStateType } from "../../Types";

function phaseKeys(prefix: string, events: readonly RuleEvent[] = []) {
  return events.flatMap((event) => [
    `${prefix}:${event.id}`,
    ...(event.endMessage || event.endReport
      ? [`${prefix}:${event.id}:end`]
      : []),
  ]);
}

test("apart from the self-explanatory reactor trip, every official scenario, legacy phase, decision and direct notice has a cause", () => {
  const expected = [
    ...OFFICIAL_SCENARIO_RULES.flatMap(({ scenarioId, arcId, definitions }) =>
      phaseKeys(`story:${scenarioId}:${arcId}`, definitions.events),
    ),
    ...LEGACY_GENERATIONS.flatMap(({ index, scenarioId }) =>
      phaseKeys(
        `story:${scenarioId}:legacy-generation-${index + 1}`,
        legacyRuleDefinitions(index).events,
      ),
    ),
    FORECASTING_HEAT_WAVE_KEY,
    ...SCENARIO_CHOICE_RULES.flatMap((entry) => [
      catalogChoiceKey(entry),
      ...entry.choice.options.map(
        ({ id }) => `${catalogChoiceKey(entry)}:${id}`,
      ),
    ]),
    ...ACROSS_THE_VALLEY_MARKET.notices!.map(({ reportedKey }) => reportedKey),
    ...LEGACY_GENERATIONS.slice(1).map(
      ({ startYear }) => `legacy:succession:${startYear}`,
    ),
    "scenario:111:wildfire-ignition",
    "scenario:111:wildfire-damage",
    "scenario:111:wildfire-repair",
  ];
  expect(expected.filter((key) => !scenarioEventDetail(key)?.trim())).toEqual([
    "story:110:nuclear-trip:trip",
  ]);
});

test("an imported scenario keeps its original causes and a native mod keeps its own messages", () => {
  const scenario = modScenario({
    schemaVersion: 1,
    gameApi: 1,
    id: "details-fixture",
    title: "Scenario detail fixture",
    creator: "Creator",
    version: "1",
    description: "Imports two scenarios.",
    baseScenarioId: 999,
    seed: 42,
    officialArcs: [
      { scenarioId: 100, includeChoices: true },
      { scenarioId: 106, includeChoices: true },
    ],
    scenario: { durationMonths: 192 },
    objectives: [],
    events: [
      {
        id: "notice",
        title: "Reserve notice",
        message: "A coastal village connected to the grid.",
        preview: "A coastal village will connect to the grid.",
        startMonth: 2,
      },
    ],
  });
  const rules = scenario.mod!.rules!;
  const phase = rules.arcEvents!.find(
    (event) => event.source?.phaseId === "ratchet-onset",
  )!;
  const choice = rules.arcChoices!.find(
    (choice) => choice.source?.choiceId === "connection",
  )!;
  expect(scenarioRuleEventDetail(phase.key, rules)).toBeTruthy();
  expect(scenarioRuleEventDetail(phase.key, rules)).toBe(
    scenarioEventDetail("story:100:carbon-fee-ratchet:ratchet-onset"),
  );
  expect(scenarioChoiceDetail(choice, "body", "phased")).toBeTruthy();
  expect(scenarioChoiceDetail(choice, "body", "phased")).toBe(
    scenarioEventDetail("story:106:data-center-boom:connection:phased"),
  );
  expect(scenarioLoadDetail("custom-106-manassas-data-centers", rules)).toBe(
    scenarioEventDetail("load:manassas-data-centers", "forecast"),
  );
  const game = createGame({ scenarioId: 999, scenario, seed: 42 });
  const saved = JSON.stringify(game);
  const upcoming = selectUpcomingStoryEvents({ game } as AppStateType);
  expect(upcoming.find(({ title }) => title === "Reserve notice")).toEqual(
    expect.objectContaining({
      message: "A coastal village will connect to the grid.",
      detail: undefined,
    }),
  );
  expect(JSON.stringify(game)).toBe(saved);
});

function importedEvent(scenarioId: number, phaseId: string) {
  const scenario = modScenario({
    schemaVersion: 1,
    gameApi: 1,
    id: "story-location",
    title: "Local story",
    creator: "Creator",
    version: "1",
    description: "Imports a challenge.",
    baseScenarioId: 999,
    seed: 42,
    officialArcs: [{ scenarioId, includeChoices: false }],
    scenario: { durationMonths: 192 },
    objectives: [],
    events: [],
  });
  const rules = scenario.mod!.rules!;
  const event = rules.arcEvents!.find(
    (entry) => entry.source?.phaseId === phaseId,
  )!;
  return { event, rules };
}

test("the imported visitor surge changes demand only", () => {
  const { event } = importedEvent(105, "visitor-peak");
  expect(event.effects).toEqual({ demandMultiplier: expect.any(Number) });
});

test("imported load forecasts omit the Copperbelt location", () => {
  const { rules } = importedEvent(114, "reservoir-step-1");
  expect(
    scenarioLoadDetail("custom-114-copperbelt-mines", rules),
  ).toBeUndefined();
});

test.each([
  [105, "visitor-peak", "no neighboring grid"],
  [107, "uri", "Texas"],
  [114, "reservoir-step-1", "Zambezi"],
  [115, "summer-peak-4", "Delhi"],
] as const)(
  "importing arc %i keeps the receiving grid's context",
  (scenarioId, phaseId, place) => {
    const { event, rules } = importedEvent(scenarioId, phaseId);
    expect(event.message).toMatch(/^San Francisco/);
    const sourceKey = `story:${scenarioId}:${event.source!.arcId}:${phaseId}`;
    expect(scenarioRuleEventDetail(sourceKey, undefined, "forecast")).toContain(
      place,
    );
    for (const phase of ["forecast", "body"] as const) {
      expect(
        scenarioRuleEventDetail(event.key, rules, phase) ?? "",
      ).not.toContain(place);
    }
  },
);
