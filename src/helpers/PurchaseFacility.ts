import { multiplayerClaimQuote } from "./MultiplayerTerritory";
import type { AppThunk } from "../Store";
import type {
  FacilityShoppingType,
  TerritoryId,
  TerritoryTileId,
} from "../Types";
import { currentTick } from "./GameSelectors";
import { selectProject } from "./ProjectBuild";
import { buildFacility } from "../reducers/Game";
import { navigate } from "../reducers/Card";
import { facilityPurchased, snackbarOpen } from "../reducers/UI";
import { buildConsequenceMessage } from "./BuildConsequences";
import { waitForPurchase } from "./WaitForPurchase";
import { multiplayerRuntime } from "../multiplayer/Registry";

export type FacilityPurchaseResult =
  | { status: "accepted"; facilityId: number }
  | { status: "rejected"; message: string };

/** Acknowledge only purchases accepted by the dispatching store. */
export const purchaseFacility =
  (
    facility: FacilityShoppingType,
    financed: boolean,
    territoryId?: TerritoryId,
    tileId?: TerritoryTileId,
    reviewKey?: string,
    connectionQuoteKey?: string,
  ): AppThunk<Promise<FacilityPurchaseResult>> =>
  async (dispatch, getState) => {
    const initial = getState();
    const sameRun = () =>
      getState().ui?.evidenceRunId === initial.ui?.evidenceRunId &&
      getState().game.seed === initial.game.seed &&
      getState().game.scenarioId === initial.game.scenarioId;
    const beforeIds = new Set(
      getState().game.facilities.map((candidate) => candidate.id),
    );
    const hydroSiteId = facility.hydroSiteId;
    const findBuilt = () =>
      getState().game.facilities.find(
        (candidate) =>
          !beforeIds.has(candidate.id) &&
          candidate.name === facility.name &&
          candidate.peakW === facility.peakW &&
          candidate.peakWh === facility.peakWh &&
          candidate.gasCycle === facility.gasCycle &&
          !!candidate.resilience?.coldWeatherPackage ===
            !!facility.resilience?.coldWeatherPackage &&
          !!candidate.resilience?.solarTrackers ===
            !!facility.resilience?.solarTrackers &&
          (hydroSiteId === undefined ||
            candidate.hydroSiteId === hydroSiteId) &&
          (tileId === undefined || candidate.tileId === tileId) &&
          (territoryId === undefined || candidate.territoryId === territoryId),
      );
    const before = currentTick(initial.game)?.cash;
    const route =
      connectionQuoteKey && tileId
        ? multiplayerClaimQuote(initial.game, tileId)
        : undefined;
    const acknowledge = (built: NonNullable<ReturnType<typeof findBuilt>>) => {
      const game = getState().game;
      const after = currentTick(game)?.cash;
      let amount =
        before !== undefined && after !== undefined ? before - after : 0;
      if (initial.game.multiplayer) {
        // Host snapshots can include unrelated ticks and other builds. Read only this receipt.
        const sites =
          game.multiplayer?.territorial?.claims ?? game.regionalConnections;
        const site = connectionQuoteKey
          ? sites?.find((receipt) => receipt.tileId === built.tileId)
          : undefined;
        amount =
          built.buildCost -
          built.loanAmountTotal +
          (route?.price ?? site?.price ?? 0);
      }
      dispatch(facilityPurchased({ id: built.id, amount, at: Date.now() }));
      dispatch(
        snackbarOpen({
          message: initial.game.multiplayer?.buildingStartingGrid
            ? `${facility.name} is online`
            : connectionQuoteKey
              ? `Connection and ${facility.name} construction started.`
              : // A pending tile's build waits for its connection first.
                buildConsequenceMessage({
                  ...facility,
                  yearsToBuild: built.yearsToBuild,
                }),
          paid: amount > 0 ? amount : undefined,
          open: true,
          timeout: 8000,
          actionLabel: "View events",
          actionPlacement: "view",
          action: () => dispatch(navigate("EVENTS")),
        }),
      );
    };
    try {
      const multiplayer = multiplayerRuntime();
      if (!multiplayer && initial.game.multiplayer?.territorial)
        return {
          status: "rejected",
          message: "Reconnect to your match to start construction.",
        };
      const payload = {
        facility: {
          ...selectProject(facility),
          ...(hydroSiteId !== undefined &&
            !initial.game.multiplayer?.territorial && { hydroSiteId }),
        },
        financed,
        territoryId,
        ...(tileId !== undefined ? { tileId } : {}),
        ...(connectionQuoteKey !== undefined && { connectionQuoteKey }),
        ...(reviewKey !== undefined && { reviewKey }),
      };
      if (multiplayer && getState().game.multiplayer) {
        await multiplayer.submit({
          kind: "action",
          name: "buildFacility",
          payload,
        });
      } else dispatch(buildFacility(payload));
      if (!sameRun())
        return {
          status: "rejected",
          message: "The run changed before construction was confirmed.",
        };
      const built =
        multiplayer && getState().game.multiplayer
          ? await waitForPurchase(getState, findBuilt)
          : findBuilt();
      if (!built || !sameRun())
        return {
          status: "rejected",
          message:
            "Construction did not start. Review this project and try again.",
        };
      acknowledge(built);
      return { status: "accepted", facilityId: built.id };
    } catch (cause) {
      // The authoritative build may arrive before a failed receipt connection.
      const built = sameRun() ? findBuilt() : undefined;
      if (built) {
        acknowledge(built);
        return { status: "accepted", facilityId: built.id };
      }
      return {
        status: "rejected",
        message:
          cause instanceof Error
            ? cause.message
            : "Construction did not start.",
      };
    }
  };
