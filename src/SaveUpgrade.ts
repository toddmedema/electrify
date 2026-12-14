import { migrateSingleOfficialGoal } from "./helpers/ObjectiveRules";
import { isLegacyCampaignScenario } from "./data/LegacyCampaign";
import type { BuyingRuleType, SellingRuleType, GameType } from "./Types";
import { isRetiredUtilityLogo } from "./data/UtilityLogos";
import { migrateRetiredBoard } from "./helpers/RetiredBoardMigration";

type DecodedSave = Record<string, unknown>;
type Migration = (save: DecodedSave) => DecodedSave | null;

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Earlier development schemas need retired simulation behavior and are not guessed at. */
export const FIRST_SUPPORTED_SAVE_SCHEMA = 6;

// Append one step for each structural change. Keep existing steps unchanged so every supported
// input follows the same ordered path, then let parseSave validate the complete upgraded state.
const migrations: readonly Migration[] = [
  // 6 -> 7: replay recording was removed; the played grid and its history are unchanged.
  (save) => {
    if (!object(save.game)) return null;
    const { replayLog: _log, replayPlayback: _playback, ...game } = save.game;
    return { ...save, game };
  },
  // 7 -> 8: split trading permission into independent buying and selling rules. The old engine
  // imported only for shortages and exported only surplus; neither new optional behavior is on.
  (save) => {
    if (!object(save.game)) return null;
    if (save.game.transmission === undefined) return save;
    const transmission = save.game.transmission;
    if (
      !object(transmission) ||
      "buyingRule" in transmission ||
      "sellingRule" in transmission
    )
      return null;
    const rules: Record<string, readonly [BuyingRuleType, SellingRuleType]> = {
      BALANCED: ["SHORTAGES", "SURPLUS"],
      RELIABILITY_FIRST: ["SHORTAGES", "NONE"],
      SURPLUS_ONLY: ["NONE", "SURPLUS"],
      CLOSED: ["NONE", "NONE"],
    };
    const { tradingPolicy, ...rest } = transmission;
    if (
      typeof tradingPolicy !== "string" ||
      !Object.hasOwn(rules, tradingPolicy)
    )
      return null;
    const [buyingRule, sellingRule] = rules[tradingPolicy];
    return {
      ...save,
      game: {
        ...save.game,
        transmission: { ...rest, buyingRule, sellingRule },
      },
    };
  },
  // 8 -> 9: continued runs need future-only forecast refresh after data loads. Older apps do not
  // implement that continuation behavior and must not load these saves.
  (save) => save,
  // 9 through 19 introduced the original Valley board. Those saves are rejected below.
  ...Array<Migration>(10).fill((save) => save),
  // 19 -> 20: coal repowers extend the upgrade record. Existing projects are unchanged.
  (save) => save,
  // 20 -> 21: new ordinary tile receipts include connection distance. Existing receipts
  // keep their original parcel pricing and need no new field.
  (save) => save,
  // 21 -> 22: territory weather begins on the next monthly check for existing runs.
  (save) => save,
  // 22 through 24 changed retired Valley objectives.
  (save) => save,
  (save) => save,
  // 24 -> 25: retain the published schema. Current validation checks challenge metadata.
  (save) => (object(save.game) ? save : null),
  // 25 -> 26: dated construction is optional. Existing tile receipts remain energized.
  (save) => save,
  // 26 -> 27 introduced seeded Valley sellers.
  (save) => save,
  // 27 -> 28: keep verified evidence for the remaining goal in continuing official runs.
  (save) => {
    if (!object(save.game)) return null;
    const game = save.game;
    if (
      typeof game.scenarioId !== "number" ||
      !isLegacyCampaignScenario(game.scenarioId) ||
      game.objectiveProgress === undefined
    )
      return save;
    if (!object(game.objectiveProgress) || !Array.isArray(game.monthlyHistory))
      return null;
    try {
      const objectiveProgress = migrateSingleOfficialGoal(
        game as unknown as GameType,
      );
      return objectiveProgress
        ? { ...save, game: { ...game, objectiveProgress } }
        : null;
    } catch {
      return null;
    }
  },
  // 28 -> 29: saves without a Fleet agreement order keep automatic dispatch.
  (save) => save,
  // 29 -> 30: unbranded companies get a mark from their existing seed.
  (save) => save,
  // 30 -> 31: a retired company mark returns to Random without changing the run.
  (save) => {
    if (!object(save.game)) return null;
    if (!isRetiredUtilityLogo(save.game.utilityLogo)) return save;
    const { utilityLogo: _retired, ...game } = save.game;
    return { ...save, game };
  },
  // 31 -> 32: regional maps record connections the player buys. Older runs derive their wired
  // land from the fleet and need no receipts, so the optional list starts absent.
  (save) => save,
  // 32 -> 33: tutorial metadata starts absent, so older saves keep their territory.
  (save) => save,
  // 33 -> 34: only new solo runs opt in to sampled terrain. Prior boards keep their terrain.
  (save) => save,
  // 34 -> 35: the fixed territory board drops retired land and line records.
  (save) => save,
  // 35 -> 36: retain existing solo purchases at their original terms.
  (save) => {
    const game = save.game;
    if (!object(game) || game.multiplayer !== undefined) return save;
    const transmission = game.transmission;
    if (!object(transmission) || !Array.isArray(transmission.lines))
      return save;
    return {
      ...save,
      game: {
        ...game,
        transmission: {
          ...transmission,
          lines: transmission.lines.map((line: unknown) =>
            object(line) ? { ...line, legacyIntertie: true } : line,
          ),
        },
      },
    };
  },
  // 36 -> 37: January Mission 1 checkpoints have two fewer map instructions. Keep the old
  // Map layers objective and later objectives, including the chapter-complete position.
  (save) => {
    const game = save.game;
    if (
      !object(game) ||
      game.tutorialCampaign !== true ||
      game.scenarioId !== 0 ||
      (game.startingMonth !== undefined && game.startingMonth !== 1)
    )
      return save;
    const step = game.tutorialStep;
    if (
      typeof step !== "number" ||
      !Number.isInteger(step) ||
      step < 0 ||
      step > 11
    )
      return null;
    return step < 4
      ? save
      : { ...save, game: { ...game, tutorialStep: step + 2 } };
  },
  // 37 -> 38: retain chosen reservoir tiles when their dams are sold. Older saves have no receipts.
  (save) => save,
  // 38 -> 39: Mission 3 starts by setting the Energy slider. A checkpoint that has not
  // ordered storage yet meets that step. Later objectives, including completion, stay put.
  (save) => {
    const game = save.game;
    if (
      !object(game) ||
      game.tutorialCampaign !== true ||
      game.scenarioId !== 2
    )
      return save;
    const step = game.tutorialStep;
    if (step === undefined) return save;
    if (
      typeof step !== "number" ||
      !Number.isInteger(step) ||
      step < 0 ||
      step > 8
    )
      return null;
    return step === 0
      ? save
      : { ...save, game: { ...game, tutorialStep: step + 1 } };
  },
  // 39 -> 40: Mission 3 teaches dispatch by dragging Coal. The removed reading step
  // becomes the drag objective, and all later objectives move back one position.
  (save) => {
    const game = save.game;
    if (
      !object(game) ||
      game.tutorialCampaign !== true ||
      game.scenarioId !== 2
    )
      return save;
    const step = game.tutorialStep;
    if (
      typeof step !== "number" ||
      !Number.isInteger(step) ||
      step < 0 ||
      step > 9
    )
      return null;
    return step <= 4
      ? save
      : { ...save, game: { ...game, tutorialStep: step - 1 } };
  },
  // 40 -> 41: Mission 7 explains Trade in Fleet before the import clock. Players already
  // on that clock step or later keep their place, including a finished chapter.
  (save) => {
    const game = save.game;
    if (!object(game) || game.scenarioId !== 112) return save;
    const step = game.tutorialStep;
    if (step === undefined || (typeof step === "number" && step < 0))
      return save;
    if (typeof step !== "number" || !Number.isInteger(step) || step > 5)
      return game.tutorialCampaign === true ? null : save;
    return step < 3
      ? save
      : { ...save, game: { ...game, tutorialStep: step + 1 } };
  },
  // 41 -> 42: purchases keep the land share of buildCost for repairs. Older assets have no
  // recorded split, so keep their original replacement basis instead of estimating it.
  (save) => save,
  // 42 -> 43: older readers cannot rebuild a named Hydro site from the current solo map.
  (save) => save,
  // 43 -> 44: Across the Valley and the map tutorials move from the hand-made board to the
  // regional board of their location. Acquisitions, contracts and debt carry over; town lots
  // become acquisitions of the town's utility, and other lots are refunded. Co-op is unchanged.
  (save) => {
    const game = save.game;
    if (
      !object(game) ||
      game.multiplayer !== undefined ||
      game.territoryNetwork === undefined
    )
      return save;
    const migrated = migrateRetiredBoard(game);
    return migrated && { ...save, game: migrated };
  },
];

/** Structure versions are independent of app releases and simulation compatibility. */
export const SAVE_SCHEMA_VERSION =
  FIRST_SUPPORTED_SAVE_SCHEMA + migrations.length;

/** Receives decoded data; copy each changed branch and never overwrite the stored original. */
export function upgradeSave(raw: unknown): DecodedSave | null {
  if (!object(raw)) return null;
  const version = raw.schemaVersion;
  if (
    typeof version !== "number" ||
    !Number.isInteger(version) ||
    version < FIRST_SUPPORTED_SAVE_SCHEMA ||
    version > SAVE_SCHEMA_VERSION
  )
    return null;
  // Across the Valley (116) saves before schema 35 predate its retained acquisition ledger.
  const EXPANSION_SCENARIO_ID = 116;
  if (version < 35 && object(raw.game)) {
    const { scenarioId, customScenario, territoryNetwork, utilityExpansion } =
      raw.game;
    if (
      scenarioId === EXPANSION_SCENARIO_ID ||
      territoryNetwork !== undefined ||
      utilityExpansion !== undefined ||
      (object(customScenario) &&
        object(customScenario.mod) &&
        object(customScenario.mod.parameters) &&
        customScenario.mod.parameters.baseScenarioId === EXPANSION_SCENARIO_ID)
    )
      return null;
  }
  let save: DecodedSave = { ...raw };
  for (let from = version; from < SAVE_SCHEMA_VERSION; from++) {
    const upgraded = migrations[from - FIRST_SUPPORTED_SAVE_SCHEMA](save);
    if (!upgraded) return null;
    save = { ...upgraded, schemaVersion: from + 1 };
  }
  return save;
}
