import {
  LEGACY_GENERATIONS,
  legacyGenerationTitle,
} from "../../data/LegacyCampaign";
import { SCENARIO_EVENT_DETAILS } from "../../data/ScenarioEventDetailsCopy";
import type {
  CompiledRuleChoice,
  CompiledScenarioRules,
} from "../../data/ScenarioRules";
import { getScenario } from "../../data/Scenarios";
import {
  authoredWildfire,
  authoredWildfireAnnouncement,
} from "../../helpers/AuthoredWildfire";
import { ruleChoices } from "../../helpers/ScenarioRuleDependencies";
import { scenarioRules } from "../../helpers/ScenarioRules";
import { utilityMarketFor } from "../../helpers/UtilityMarket";
import type { GameEventType, GameType } from "../../Types";

type DetailPhase = "body" | "forecast";

export function scenarioEventDetail(
  key: string,
  phase: DetailPhase = "body",
): string | undefined {
  if (!Object.hasOwn(SCENARIO_EVENT_DETAILS, key)) return undefined;
  const detail = SCENARIO_EVENT_DETAILS[key];
  return typeof detail === "string"
    ? phase === "body"
      ? detail
      : undefined
    : detail[phase];
}

export function scenarioChoiceDetail(
  choice: Pick<CompiledRuleChoice, "key" | "source">,
  phase: DetailPhase,
  option?: string,
): string | undefined {
  const source = choice.source;
  const key = source
    ? `story:${source.scenarioId}:${source.arcId}:${source.choiceId}`
    : choice.key;
  return (
    (option ? scenarioEventDetail(`${key}:${option}`, phase) : undefined) ??
    scenarioEventDetail(key, phase)
  );
}

export function scenarioRuleEventDetail(
  key: string,
  rules?: CompiledScenarioRules,
  phase: DetailPhase = "body",
): string | undefined {
  const direct = scenarioEventDetail(key, phase);
  if (direct || rules?.namespace.kind !== "mod") return direct;
  const end = key.endsWith(":end");
  const source = rules.arcEvents?.find(
    (event) => event.key === (end ? key.slice(0, -4) : key),
  )?.source;
  return source
    ? scenarioEventDetail(
        `story:${source.scenarioId}:${source.arcId}:${source.phaseId}${end ? ":end" : ""}`,
        phase,
      )
    : undefined;
}

export function scenarioLoadDetail(
  id: string,
  rules?: CompiledScenarioRules,
): string | undefined {
  if (rules?.namespace.kind === "mod") {
    // The arc adapter namespaces inherited loads and branch replacements in community games.
    const source = rules.officialArcs.find(({ scenarioId }) =>
      id.startsWith(`custom-${scenarioId}-`),
    );
    if (source)
      return scenarioEventDetail(
        `load:${id.slice(`custom-${source.scenarioId}-`.length)}`,
        "forecast",
      );
  }
  return scenarioEventDetail(`load:${id}`, "forecast");
}

export function scenarioWildfireDetail(
  game: GameType,
  event: { key?: string; title?: string; message?: string },
): string | undefined {
  if (!authoredWildfire(game)) return undefined;
  if (event.key?.startsWith("terrain-fire:"))
    return scenarioEventDetail(
      event.title === "Wildfire repairs complete"
        ? `scenario:${game.scenarioId}:wildfire-repair`
        : `scenario:${game.scenarioId}:wildfire-damage`,
    );
  const announcement = authoredWildfireAnnouncement(game);
  return announcement &&
    event.title === announcement.title &&
    event.message === announcement.message
    ? scenarioEventDetail(`scenario:${game.scenarioId}:wildfire-ignition`)
    : undefined;
}

/** Read presentation copy for existing history without writing to the event log or run rules. */
export function scenarioHistoryDetails(
  game: GameType,
  events: GameEventType[],
): ReadonlyMap<number, string> {
  const rules = game.customScenario?.mod
    ? scenarioRules(getScenario(game.scenarioId, game.customScenario), game)
    : undefined;
  const choices = rules ? ruleChoices(rules) : [];
  const optionByKey = new Map(
    game.worldEvents.occurrences.flatMap(({ key, attributes }) =>
      attributes.scenarioChoice === true &&
      typeof attributes.choice === "string"
        ? [[key, attributes.choice] as const]
        : [],
    ),
  );
  const notices = utilityMarketFor(game)?.notices;
  const result = new Map<number, string>();
  for (const event of events) {
    const key = event.storyPhaseKey;
    let detail: string | undefined;
    if (key) {
      const option = optionByKey.get(key);
      const choice = option
        ? choices.find((entry) => entry.key === key)
        : undefined;
      detail =
        (choice
          ? scenarioChoiceDetail(choice, "body", option)
          : option
            ? scenarioEventDetail(`${key}:${option}`)
            : undefined) ?? scenarioRuleEventDetail(key, rules);
    }
    if (!detail && event.kind === "WORLD_EVENT" && event.title) {
      const notice = notices?.find(
        (notice) =>
          event.title === notice.title && event.message === notice.text,
      );
      if (notice) detail = scenarioEventDetail(notice.reportedKey);
      detail ??= scenarioWildfireDetail(game, { ...event, key });
      if (
        !detail &&
        game.campaign &&
        event.message.startsWith("A new CEO takes over for ")
      ) {
        const generation = LEGACY_GENERATIONS.find(
          (generation) => event.title === legacyGenerationTitle(generation),
        );
        if (generation)
          detail = scenarioEventDetail(
            `legacy:succession:${generation.startYear}`,
          );
      }
    }
    if (detail) result.set(event.id, detail);
  }
  return result;
}
