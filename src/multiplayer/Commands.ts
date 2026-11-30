import {
  regionalMapViews,
  regionalProjectSite,
  regionalTileCoordinates,
} from "../helpers/RegionalMap";
import {
  facilityExpansionQuote,
  validExpandFacilityAction,
  validCancelFacilityExpansionAction,
} from "../helpers/FacilityExpansion";
import {
  getTerritoryTile,
  isTerritoryTileId,
  territoryVisibilityDistance,
} from "../helpers/TerritoryTiles";
import {
  movedAgreementOrder,
  validPowerAgreementAction,
} from "../helpers/PowerAgreements";
import { isBuyingRule, isSellingRule } from "../helpers/TradingRules";
import {
  acquisitionPaymentDue,
  acquisitionQuote,
  validAcquisitionAction,
} from "../helpers/Expansion";
import { isLandTerritoryId, isTerritoryId } from "../data/Territories";
import {
  validLandPurchaseAction,
  validTilePurchaseAction,
  tilePurchaseQuote,
  landPurchaseQuote,
  hasTerritoryNetwork,
  territoryBuildAvailability,
} from "../helpers/Territories";
import { currentTick } from "../helpers/GameSelectors";
import {
  multiplayerBuildAvailability,
  multiplayerClaimQuote,
  multiplayerTerritoryTile,
} from "../helpers/MultiplayerTerritory";
import { isPeerCorridorId } from "../data/Multiplayer";
import { getBuildFacilityQuote } from "../data/Facilities";
import {
  requestedFacilitySize,
  validRetrofitFacility,
  validResilienceRecord,
} from "../helpers/BuildValidation";
import { withResilienceOptions } from "../helpers/Hazards";
import { facilityConstructionReview } from "../helpers/FacilityConstructionReview";
import {
  projectReview,
  withProjectSiteOwnership,
} from "../helpers/ProjectBuild";
import { validPolicyChange } from "../helpers/Policies";
import { validScenarioResponse } from "../helpers/ScenarioChoices";
import { isCoalRepower, isStorage } from "../Types";
import {
  coalRepowerInProgress,
  coalRepowerPurchaseTerms,
  coalRepowerQuote,
} from "../helpers/CoalRepower";
import type { FacilityShoppingType, GameType, TerritoryTileId } from "../Types";
import type { gameSlice } from "../reducers/Game";
import type * as GameActions from "../reducers/GameActions";
import type { ConnectionOrder, ProposalResponse, UpgradeOrder } from "./Types";

/** Real game action names, so renaming a reducer action fails type-checking here. */
type GameActionName = keyof typeof gameSlice.actions | keyof typeof GameActions;
type Validation = { error: string } | { payload: unknown };
type Validator = (game: GameType, payload: unknown) => Validation;

const facility: Validator = (game, payload) =>
  Number.isSafeInteger(payload) && game.facilities.some((f) => f.id === payload)
    ? { payload }
    : { error: "Plant not found" };

const line: Validator = (game, payload) =>
  !hasTerritoryNetwork(game) &&
  Number.isSafeInteger(payload) &&
  game.transmission?.lines.some(
    (l) =>
      l.id === payload &&
      !(game.multiplayer?.territorial && isPeerCorridorId(l.corridorId)),
  )
    ? { payload }
    : { error: "Connection not found" };

const dispatchPosition =
  (length: (game: GameType) => number): Validator =>
  (game, payload) => {
    const move = payload as { spotInList?: number; delta?: number } | null;
    const size = length(game);
    return !move ||
      !Number.isSafeInteger(move.spotInList) ||
      !Number.isSafeInteger(move.delta) ||
      move.spotInList! < 0 ||
      move.spotInList! >= size ||
      Math.abs(move.delta!) >= size
      ? { error: "Choose a valid dispatch position" }
      : { payload };
  };

function validProposalResponse(
  target: ConnectionOrder | UpgradeOrder,
): target is ProposalResponse & (ConnectionOrder | UpgradeOrder) {
  return (
    (target.intent === "accept" || target.intent === "withdraw") &&
    Number.isSafeInteger(target.proposalRevision) &&
    target.proposalRevision > 0
  );
}

/** Co-op players can only build or upgrade their links to each other. */
const peerLine: Validator = (game, payload) => {
  const target = payload as ConnectionOrder | null;
  if (
    hasTerritoryNetwork(game) ||
    !target ||
    !game.multiplayer?.peers?.some(
      (p) => p.corridor.id === target.corridorId,
    ) ||
    typeof target.financed !== "boolean"
  )
    return { error: "Choose another player's intertie" };
  if (!game.multiplayer.territorial) return { payload };

  const { corridorId, financed, intent } = target;
  if (
    intent === "propose" &&
    typeof target.border?.here === "string" &&
    typeof target.border?.there === "string"
  ) {
    const { here, there } = target.border;
    return {
      payload: { corridorId, financed, intent, border: { here, there } },
    };
  }
  if (validProposalResponse(target)) {
    return {
      payload: {
        corridorId,
        financed,
        intent,
        proposalRevision: target.proposalRevision,
      },
    };
  }
  return { error: "Review the current connection before continuing" };
};

/** Existing outside assets belong to one company; shared links still require both owners. */
const upgradeLine: Validator = (game, payload) => {
  const target = payload as UpgradeOrder | null;
  if (
    hasTerritoryNetwork(game) ||
    !target ||
    typeof target.financed !== "boolean" ||
    !game.transmission?.lines.some(
      (line) => line.corridorId === target.corridorId,
    )
  )
    return { error: "Choose an owned connection" };
  if (!game.multiplayer?.territorial || !isPeerCorridorId(target.corridorId))
    return { payload };

  const { corridorId, financed, intent } = target;
  if (intent === "propose")
    return { payload: { corridorId, financed, intent } };
  if (validProposalResponse(target))
    return {
      payload: {
        corridorId,
        financed,
        intent,
        proposalRevision: target.proposalRevision,
      },
    };
  return { error: "Review the current connection before continuing" };
};

const policy: Validator = (_game, payload) =>
  validPolicyChange(payload) ? { payload } : { error: "Choose a valid policy" };

/** The host prices every build from its own catalog, never from the sender's quote. */
const buildFacility: Validator = (game, payload) => {
  const build = payload as {
    facility?: Partial<FacilityShoppingType>;
    financed?: boolean;
    territoryId?: unknown;
    tileId?: unknown;
    reviewKey?: unknown;
    connectionQuoteKey?: unknown;
  };
  if (!build || !build.facility || typeof build.financed !== "boolean")
    return { error: "That build is unavailable" };
  if (Object.prototype.hasOwnProperty.call(build, "operatingAreaId"))
    return {
      error: "Build for the company without an operating-area destination",
    };
  if (
    build.territoryId !== undefined &&
    (!hasTerritoryNetwork(game) || !isTerritoryId(build.territoryId))
  )
    return { error: "Choose a valid territory for this build" };
  const territoryId = isTerritoryId(build.territoryId)
    ? build.territoryId
    : "champlain";
  const territorial = game.multiplayer?.territorial;
  const network = hasTerritoryNetwork(game);
  const regional = !territorial && !network;
  if (
    build.tileId !== undefined &&
    !(territorial
      ? typeof build.tileId === "string"
      : network
        ? isTerritoryTileId(build.tileId, game)
        : regionalTileCoordinates(build.tileId))
  )
    return { error: "Choose a valid tile for this build" };
  // The territorial placement helper verifies actual membership and ownership below.
  const tileId = build.tileId as TerritoryTileId | undefined;
  const requested = build.facility;
  const size = requestedFacilitySize(requested);
  if (size === undefined || size > 1e12)
    return { error: "Choose a valid facility size" };
  const connection =
    !territorial && build.connectionQuoteKey !== undefined && tileId
      ? tilePurchaseQuote(game, tileId)
      : undefined;
  if (
    build.connectionQuoteKey !== undefined &&
    connection?.quoteKey !== build.connectionQuoteKey
  )
    return { error: "Project terms changed. Review the updated project." };
  const pricingGame = connection
    ? withProjectSiteOwnership(game, connection)
    : game;
  let quote = getBuildFacilityQuote(
    pricingGame,
    { ...requested, resilience: undefined },
    territoryId,
    regional ? undefined : tileId,
  );
  if (!quote) return { error: "That build is unavailable" };
  if (!validResilienceRecord(quote.fuel, requested.resilience))
    return { error: "Choose valid facility options" };
  if (!isStorage(quote) && requested.resilience)
    quote = withResilienceOptions(quote, pricingGame, requested.resilience);
  if (
    regional &&
    tileId &&
    !regionalProjectSite(regionalMapViews(game), quote, tileId)
  )
    return { error: "Choose an available site for this build" };
  let selectedTileId = tileId;
  if (territorial || hasTerritoryNetwork(game)) {
    const availability = territorial
      ? multiplayerBuildAvailability(game, quote, tileId)
      : territoryBuildAvailability(pricingGame, quote, territoryId, tileId);
    if (!availability.buildable)
      return {
        error: availability.reason ?? "That territory cannot host this build",
      };
    selectedTileId = availability.tileId;
  }
  if (territorial && selectedTileId !== tileId) {
    const selectedQuote = getBuildFacilityQuote(
      game,
      requested,
      territoryId,
      selectedTileId,
    );
    if (!selectedQuote)
      return { error: "That build is unavailable at this site" };
    quote = selectedQuote;
  }
  if (build.reviewKey !== undefined || connection) {
    const selectedQuote =
      !territorial && selectedTileId !== tileId
        ? getBuildFacilityQuote(
            pricingGame,
            requested,
            territoryId,
            selectedTileId,
          )
        : quote;
    const key =
      selectedQuote &&
      (connection
        ? projectReview(
            game,
            {
              facility: selectedQuote,
              tile: getTerritoryTile(connection.tileId, game)!,
              connection,
            },
            build.financed,
          ).buildKey
        : facilityConstructionReview(
            game,
            selectedQuote,
            build.financed,
            selectedTileId,
          ).key);
    if (!selectedQuote || !key || build.reviewKey !== key) {
      return {
        error: "Construction terms changed. Review the updated project.",
      };
    }
    quote = selectedQuote;
  }
  return {
    payload: {
      facility: quote,
      financed: build.financed,
      ...(connection
        ? {
            reviewKey: build.reviewKey,
            connectionQuoteKey: connection.quoteKey,
          }
        : {}),
      ...(hasTerritoryNetwork(game) ? { territoryId } : {}),
      ...(selectedTileId ? { tileId: selectedTileId } : {}),
    },
  };
};

/** The co-op allowlist: every game action a player may send, with its payload check. */
const GAME_COMMAND_VALIDATORS = {
  acquireTile: (game, payload) => {
    if (game.multiplayer?.territorial) {
      const request = payload as {
        tileId?: unknown;
        quoteKey?: unknown;
      } | null;
      const tile = multiplayerTerritoryTile(game, request?.tileId);
      const owner = tile && game.multiplayer.tileOwners?.[tile.id];
      if (owner && owner.seat !== game.multiplayer.seat)
        return { error: `This land tile is already owned by ${owner.name}` };
      const quote = multiplayerClaimQuote(game, request?.tileId);
      if (!quote || quote.quoteKey !== request?.quoteKey)
        return {
          error: "This land tile is unavailable or its quote has changed",
        };
      if ((currentTick(game)?.cash ?? -1) < quote.price)
        return {
          error: "This land tile is unaffordable with your current cash",
        };
      return { payload: { tileId: quote.tileId, quoteKey: quote.quoteKey } };
    }
    const tile = getTerritoryTile(
      (payload as { tileId?: unknown } | null)?.tileId,
      game,
    );
    const claim =
      tile &&
      isLandTerritoryId(tile.territoryId) &&
      (game.multiplayer?.tileOwners?.[tile.id] ??
        game.multiplayer?.landOwners?.[tile.territoryId]);
    if (
      tile &&
      claim &&
      claim.seat !== game.multiplayer?.seat &&
      territoryVisibilityDistance(game, tile) !== undefined
    )
      return { error: `This land tile is already owned by ${claim.name}` };
    if (!validTilePurchaseAction(game, payload))
      return {
        error: "This land tile is unavailable or its quote has changed",
      };
    if (
      (currentTick(game)?.cash ?? -1) <
      tilePurchaseQuote(game, payload.tileId)!.price
    )
      return { error: "This land tile is unaffordable with your current cash" };
    return { payload };
  },
  acquireLand: (game, payload) =>
    !validLandPurchaseAction(game, payload)
      ? {
          error:
            "This land purchase is already owned, unavailable or its quote has changed",
        }
      : (currentTick(game)?.cash ?? -1) <
          landPurchaseQuote(game, payload.territoryId)!.price
        ? { error: "This land purchase is unaffordable with your current cash" }
        : { payload },
  acceptPowerAgreement: (game, payload) =>
    validPowerAgreementAction(game, payload)
      ? { payload }
      : { error: "This trade offer has changed. Review it again." },
  reprioritizePowerAgreement: (game, payload) =>
    movedAgreementOrder(game, payload)
      ? { payload }
      : { error: "Choose an available trade and dispatch position" },
  acquireUtility: (game, payload) => {
    if (!validAcquisitionAction(payload))
      return { error: "Choose a valid acquisition" };
    const quote = acquisitionQuote(game, payload.targetId);
    if (!quote || quote.quoteKey !== payload.quoteKey)
      return { error: "This acquisition quote has changed. Review it again." };
    const due = acquisitionPaymentDue(quote, payload.financed);
    return (currentTick(game)?.cash ?? -1) >= due
      ? { payload }
      : { error: "Not enough cash for this acquisition" };
  },
  buildFacility,
  sellFacility: (game, payload) =>
    game.facilities.some((f) => f.id === payload && coalRepowerInProgress(f))
      ? { error: "Cancel the conversion before selling this plant" }
      : facility(game, payload),
  togglePauseFacility: facility,
  reprioritizeFacility: dispatchPosition((game) => game.facilities.length),
  retrofitFacility: (game, payload) => {
    if (!validRetrofitFacility(payload))
      return { error: "Choose a valid facility upgrade" };
    if (!isCoalRepower(payload.upgrade)) return { payload };
    const source = game.facilities.find((f) => f.id === payload.facilityId);
    const quote = source && coalRepowerQuote(source, game, payload.upgrade);
    if (!quote) return { error: "That conversion is unavailable" };
    const { amountDue, monthlyPayment } = coalRepowerPurchaseTerms(
      quote,
      !!payload.financed,
      game.interestRate,
    );
    return Number.isFinite(amountDue) &&
      Number.isFinite(monthlyPayment) &&
      (currentTick(game)?.cash ?? -1) >= amountDue
      ? { payload }
      : { error: "Not enough cash for this conversion" };
  },
  cancelRetrofit: facility,
  expandFacility: (game, payload) => {
    if (!validExpandFacilityAction(payload))
      return { error: "Choose a valid capacity expansion" };
    const quote = facilityExpansionQuote(
      game,
      payload.facilityId,
      payload.targetSize,
      payload.financed,
    );
    return quote.status === "ready" &&
      quote.quoteKey === payload.quoteKey &&
      (currentTick(game)?.cash ?? -1) >= quote.amountDue
      ? { payload }
      : {
          error:
            quote.status === "unavailable"
              ? quote.reason
              : "This expansion quote changed or is unaffordable",
        };
  },
  cancelFacilityExpansion: (game, payload) =>
    validCancelFacilityExpansionAction(payload) &&
    game.facilities.some(
      (plant) =>
        plant.id === payload.facilityId &&
        plant.expansionInProgress?.quoteKey === payload.quoteKey,
    )
      ? { payload }
      : { error: "Capacity expansion not found" },
  buildTransmissionLine: peerLine,
  upgradeTransmissionLine: upgradeLine,
  cancelTransmissionLine: line,
  togglePauseTransmissionLine: line,
  reprioritizeTransmissionLine: dispatchPosition(
    (game) => game.transmission?.lines.length ?? 0,
  ),
  setBuyingRule: (_game, payload) =>
    isBuyingRule(payload)
      ? { payload }
      : { error: "Choose a valid buying rule" },
  setSellingRule: (_game, payload) =>
    isSellingRule(payload)
      ? { payload }
      : { error: "Choose a valid selling rule" },
  schedulePolicy: policy,
  cancelPolicy: policy,
  chooseScenarioResponse: (_game, payload) =>
    validScenarioResponse(payload)
      ? { payload }
      : { error: "Choose a valid response" },
} satisfies Partial<Record<GameActionName, Validator>>;

export type GameCommandName = keyof typeof GAME_COMMAND_VALIDATORS;
export const GAME_COMMANDS: ReadonlySet<string> = new Set(
  Object.keys(GAME_COMMAND_VALIDATORS),
);
export const isGameCommand = (name: string): name is GameCommandName =>
  GAME_COMMANDS.has(name);

/** Check a player's payload against their own grid; accepted payloads may be normalized. */
export function validateGameCommand(
  game: GameType,
  name: GameCommandName,
  payload: unknown,
): Validation {
  return GAME_COMMAND_VALIDATORS[name](game, payload);
}
