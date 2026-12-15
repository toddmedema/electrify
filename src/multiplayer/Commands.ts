import { reviewedRenewal } from "../helpers/FacilityRenewal";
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
import { isBuyingRule, isSellingRule } from "../helpers/TradingRules";
import { currentTick } from "../helpers/GameSelectors";
import {
  multiplayerBuildAvailability,
  multiplayerClaimQuote,
  multiplayerTerritoryTile,
  withMultiplayerProjectClaims,
} from "../helpers/MultiplayerTerritory";
import { isPeerCorridorId } from "../data/Multiplayer";
import { getBuildFacilityQuote } from "../data/Facilities";
import {
  requestedFacilitySize,
  validRetrofitFacility,
  validResilienceRecord,
} from "../helpers/BuildValidation";
import { withResilienceOptions } from "../helpers/Hazards";
import { selectProject } from "../helpers/ProjectBuild";
import { facilityConstructionReview } from "../helpers/FacilityConstructionReview";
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
import type { ConnectionOrder, ProposalResponse } from "./Types";

/** Real game action names, so renaming a reducer action fails type-checking here. */
type GameActionName = keyof typeof gameSlice.actions | keyof typeof GameActions;
type Validation = { error: string } | { payload: unknown };
type Validator = (game: GameType, payload: unknown) => Validation;

const facility: Validator = (game, payload) =>
  Number.isSafeInteger(payload) && game.facilities.some((f) => f.id === payload)
    ? { payload }
    : { error: "Plant not found" };

const line: Validator = (game, payload) =>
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
  target: ConnectionOrder,
): target is ProposalResponse & ConnectionOrder {
  return (
    (target.intent === "accept" || target.intent === "withdraw") &&
    Number.isSafeInteger(target.proposalRevision) &&
    target.proposalRevision > 0
  );
}

/** Co-op players can only build links to each other. */
const peerLine: Validator = (game, payload) => {
  const target = payload as ConnectionOrder | null;
  if (
    !target ||
    !game.multiplayer?.peers?.some(
      (p) => p.corridor.id === target.corridorId,
    ) ||
    typeof target.financed !== "boolean"
  )
    return { error: "Choose another player's intertie" };
  const { corridorId, financed, intent } = target;
  if (!game.multiplayer.territorial)
    return { payload: { corridorId, financed } };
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
  if (build.financed && game.multiplayer?.buildingStartingGrid)
    return { error: "Pay cash for starting facilities" };
  if (Object.prototype.hasOwnProperty.call(build, "operatingAreaId"))
    return {
      error: "Build for the company without an operating-area destination",
    };
  if (build.territoryId !== undefined)
    return { error: "Choose a valid site on your grid" };
  const territorial = game.multiplayer?.territorial;
  if (
    build.tileId !== undefined &&
    !(territorial
      ? typeof build.tileId === "string"
      : regionalTileCoordinates(build.tileId))
  )
    return { error: "Choose a valid tile for this build" };
  // The territorial placement helper verifies actual membership and ownership below.
  const tileId = build.tileId as TerritoryTileId | undefined;
  const claim =
    territorial && build.connectionQuoteKey !== undefined
      ? multiplayerClaimQuote(game, tileId)
      : undefined;
  if (
    build.connectionQuoteKey !== undefined &&
    (!claim ||
      claim.quoteKey !== build.connectionQuoteKey ||
      typeof build.reviewKey !== "string")
  )
    return {
      error: "This site is unavailable. Review the project before building.",
    };
  const placementGame = claim
    ? withMultiplayerProjectClaims(game, [claim])
    : game;
  const requested = build.facility;
  const size = requestedFacilitySize(requested);
  if (size === undefined || size > 1e12)
    return { error: "Choose a valid facility size" };
  let quote = getBuildFacilityQuote(
    placementGame,
    { ...requested, resilience: undefined },
    undefined,
    tileId,
  );
  if (!quote) return { error: "That build is unavailable" };
  if (!validResilienceRecord(quote.fuel, requested.resilience))
    return { error: "Choose valid facility options" };
  if (!isStorage(quote) && requested.resilience)
    quote = withResilienceOptions(quote, game, requested.resilience);
  if (
    !territorial &&
    tileId &&
    !regionalProjectSite(regionalMapViews(game), quote, tileId)
  )
    return { error: "Choose an available site for this build" };
  let selectedTileId = tileId;
  if (territorial) {
    const availability = multiplayerBuildAvailability(
      placementGame,
      quote,
      tileId,
    );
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
      undefined,
      selectedTileId,
    );
    if (!selectedQuote)
      return { error: "That build is unavailable at this site" };
    quote = selectedQuote;
  }
  if (
    build.reviewKey !== undefined &&
    build.reviewKey !==
      facilityConstructionReview(game, quote, build.financed, selectedTileId)
        .key
  )
    return { error: "Construction terms changed. Review the updated project." };
  return {
    payload: {
      facility: selectProject(quote),
      financed: build.financed,
      ...(selectedTileId ? { tileId: selectedTileId } : {}),
      ...(claim && { connectionQuoteKey: claim.quoteKey }),
      ...(build.reviewKey !== undefined && { reviewKey: build.reviewKey }),
    },
  };
};

/** The co-op allowlist: every game action a player may send, with its payload check. */
const GAME_COMMAND_VALIDATORS = {
  acquireTile: (game, payload) => {
    if (!game.multiplayer?.territorial)
      return { error: "This game has no land claims" };
    const request = payload as { tileId?: unknown; quoteKey?: unknown } | null;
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
      return { error: "This land tile is unaffordable with your current cash" };
    return { payload: { tileId: quote.tileId, quoteKey: quote.quoteKey } };
  },
  buildFacility,
  sellFacility: (game, payload) =>
    game.facilities.some((f) => f.id === payload && coalRepowerInProgress(f))
      ? { error: "Cancel the conversion before selling this plant" }
      : facility(game, payload),
  togglePauseFacility: facility,
  reprioritizeFacility: dispatchPosition((game) => game.facilities.length),
  renewFacility: (game, payload) => {
    const quote = reviewedRenewal(game, payload);
    return quote
      ? { payload: { facilityId: quote.facility.id, quotedCost: quote.cost } }
      : { error: "Retrofit unavailable. Check the price and your cash." };
  },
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
  cancelTransmissionLine: line,
  togglePauseTransmissionLine: line,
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

// Opening cash can buy sites and complete facilities. Projects that require time
// become available when the shared clock starts.
const AFTER_START: ReadonlySet<GameCommandName> = new Set([
  "expandFacility",
  "renewFacility",
  "retrofitFacility",
  "schedulePolicy",
]);

/** Check a player's payload against their own grid; accepted payloads may be normalized. */
export function validateGameCommand(
  game: GameType,
  name: GameCommandName,
  payload: unknown,
): Validation {
  if (game.multiplayer?.buildingStartingGrid && AFTER_START.has(name))
    return { error: "Available once the clock starts" };
  return GAME_COMMAND_VALIDATORS[name](game, payload);
}
