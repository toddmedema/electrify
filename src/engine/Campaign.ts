import {
  LEGACY_GENERATION_MONTHS,
  LEGACY_GENERATIONS,
} from "../data/LegacyCampaign";
import {
  legacyGenerationContext,
  legacyCompletedMonths,
} from "../helpers/LegacyCampaign";
import { getDateFromMinute, getTimeFromTimeline } from "../helpers/DateTime";
import { fleetCapacity } from "../helpers/Debrief";
import { TICK_MINUTES } from "../Constants";
import { GameType } from "../Types";
import { storyEffectsAt } from "./Stories";
import { generateNewTimeline } from "./Forecast";

/** Freeze the incoming CEO's goals from the inherited company before activating its new events. */
export function nextLegacyTermOpening(game: GameType) {
  const campaign = game.campaign;
  if (
    !campaign?.pendingHandover ||
    campaign.generationIndex >= LEGACY_GENERATIONS.length - 1 ||
    legacyCompletedMonths(game) !== LEGACY_GENERATION_MONTHS
  )
    return undefined;
  const now = getTimeFromTimeline(game.date.minute, game.timeline);
  if (!now) return undefined;
  const { cash, customers } = now;
  const closingEffects = storyEffectsAt(
    getDateFromMinute(game.date.minute - TICK_MINUTES, game.startingYear),
    game,
  );
  const nextIndex = campaign.generationIndex + 1;
  const isCampaignReceipt = (key: string) =>
    LEGACY_GENERATIONS.some((generation) =>
      key.startsWith(`story:${generation.scenarioId}:legacy-generation-`),
    );
  const scenarioId = LEGACY_GENERATIONS[nextIndex].scenarioId;
  const worldEvents = {
    active: game.worldEvents.active.filter(
      (event) => !isCampaignReceipt(event.key),
    ),
    occurrences: game.worldEvents.occurrences.filter(
      (event) => !isCampaignReceipt(event.key),
    ),
    checkedKeys: game.worldEvents.checkedKeys.filter(
      (key) => !isCampaignReceipt(key),
    ),
  };
  const inherited = {
    ...campaign,
    inheritedDemandMultiplier:
      campaign.inheritedDemandMultiplier *
      (closingEffects.demandMultiplier ?? 1),
    pendingHandover: false,
    generationIndex: nextIndex,
    termStartMonth: nextIndex * LEGACY_GENERATION_MONTHS,
  };
  const opening = { ...game, scenarioId, worldEvents, campaign: inherited };
  opening.timeline = generateNewTimeline(opening, cash, customers);
  return {
    cash,
    customers,
    scenarioId,
    worldEvents,
    timeline: opening.timeline,
    campaign: {
      ...inherited,
      ...legacyGenerationContext(
        opening,
        nextIndex,
        customers,
        fleetCapacity(opening.facilities),
      ),
    },
  };
}
