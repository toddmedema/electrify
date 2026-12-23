import type { GameType, UtilityMarketType } from "../Types";
import { claimedUtilityLogo, type UtilityLogoId } from "../data/UtilityLogos";
import { shuffledUtilityLogos } from "./UtilityLogoAssignment";
import { marketUtilities, acquisitionMarketFor } from "./UtilityMarket";

/** Suppliers outside the market's own utilities. */
const REGIONAL_SUPPLIER = "regional-supplier";
const EXTERNAL_SUPPLIER = "external-supplier";

export function selectedPlayerLogo(
  selected: UtilityLogoId | undefined,
  players: NonNullable<GameType["multiplayer"]>["utilityLogos"],
  seat?: string,
) {
  return (
    (seat && players ? claimedUtilityLogo(players, seat) : undefined) ??
    selected
  );
}

export function utilityBranding(
  seed: number,
  selected: UtilityLogoId | undefined,
  players: NonNullable<GameType["multiplayer"]>["utilityLogos"],
  seat?: string,
  market?: UtilityMarketType,
) {
  const npcUtilities = [
    ...(market ? marketUtilities(market).map(({ id }) => id) : []),
    REGIONAL_SUPPLIER,
    EXTERNAL_SUPPLIER,
  ];
  const shuffled = shuffledUtilityLogos(seed);
  const player = selectedPlayerLogo(selected, players, seat) ?? shuffled[0];
  const assigned = new Set([player, ...Object.values(players ?? {})]);
  const pool = shuffled.filter((id) => !assigned.has(id));
  // With four players the remaining palette can repeat across NPCs.
  const npcs = new Map(
    npcUtilities.map((key, index) => [key, pool[index % pool.length]]),
  );
  return {
    forOwner(owner?: string): UtilityLogoId | undefined {
      if (owner === "you") return player;
      if (owner?.startsWith("peer:") && players)
        return claimedUtilityLogo(players, owner.slice(5));
      return owner ? npcs.get(owner) : undefined;
    },
    forTrade(id: string): UtilityLogoId {
      const block = market?.agreementBlocks.find(
        (entry) => id === entry.id || id.startsWith(`${entry.id}:`),
      );
      const supplier =
        block?.sellerUtilityId ??
        (block?.marketId ? EXTERNAL_SUPPLIER : REGIONAL_SUPPLIER);
      return npcs.get(supplier)!;
    },
  };
}

export function gameUtilityBranding(
  game: Pick<
    GameType,
    "seed" | "utilityLogo" | "multiplayer" | "scenarioId" | "customScenario"
  >,
) {
  return utilityBranding(
    game.seed,
    game.utilityLogo,
    game.multiplayer?.utilityLogos,
    game.multiplayer?.seat,
    acquisitionMarketFor(game),
  );
}
