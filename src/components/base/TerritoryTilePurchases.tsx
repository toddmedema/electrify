import {
  multiplayerClaimQuote,
  multiplayerOwnedTileIds,
} from "../../helpers/MultiplayerTerritory";
import * as React from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../Store";
import type { GameType, TerritoryTileId } from "../../Types";
import { useAppDispatch, useAppSelector } from "../../Store";
import { currentTick } from "../../helpers/GameSelectors";
import { tilePurchaseQuote } from "../../helpers/Territories";
import { ownsTerritoryTile } from "../../helpers/TerritoryTiles";
import { acquireTile } from "../../reducers/GameActions";
import { waitForPurchase } from "../../helpers/WaitForPurchase";
import { multiplayerRuntime } from "../../multiplayer/Registry";
import { useMoney } from "./CurrencyContext";

export const mapConnectionQuote = (game: GameType, tileId: TerritoryTileId) =>
  game.multiplayer?.territorial
    ? multiplayerClaimQuote(game, tileId)
    : tilePurchaseQuote(game, tileId);

const ownsMapTile = (game: GameType, tileId: TerritoryTileId) =>
  game.multiplayer?.territorial
    ? multiplayerOwnedTileIds(game).some((id) => id === tileId)
    : ownsTerritoryTile(game, tileId);

export type TilePurchaseResult =
  { status: "started" } | { status: "rejected" | "cancelled"; message: string };

interface Purchases {
  pendingIds: ReadonlySet<TerritoryTileId>;
  pendingCost: number;
  availableCash: number;
  readAvailableCash: () => number;
  message: string;
  purchase: (
    tileId: TerritoryTileId,
    expectedQuoteKey?: string,
  ) => Promise<TilePurchaseResult>;
}
interface PendingPurchase {
  price: number;
  tileIds: TerritoryTileId[];
}
const PurchaseContext = React.createContext<Purchases | undefined>(undefined);

/** One local commitment ledger shared by the inspection surface and acquisition layer. */
export function TerritoryTilePurchasesProvider({
  game,
  children,
}: {
  game: GameType;
  children: React.ReactNode;
}) {
  const dispatch = useAppDispatch();
  const store = useStore<RootState>();
  const runId = useAppSelector((state) => state.ui?.evidenceRunId);
  const { formatMoneyConcise: money, formatPurchasePrice: price } = useMoney();
  const pending = React.useRef(new Map<TerritoryTileId, PendingPurchase>());
  const currentGame = React.useRef(game);
  currentGame.current = game;
  const session = React.useRef(0);
  const [, refresh] = React.useReducer((value: number) => value + 1, 0);
  const [message, setMessage] = React.useState("");
  React.useEffect(() => {
    session.current += 1;
    pending.current.clear();
    setMessage("");
    refresh();
    return () => {
      session.current += 1;
    };
  }, [runId, game.seed, game.scenarioId]);
  React.useEffect(() => {
    const accepted = [...pending.current.keys()].filter((id) =>
      ownsMapTile(game, id),
    );
    if (!accepted.length) return;
    accepted.forEach((id) => pending.current.delete(id));
    setMessage(
      `${accepted.length === 1 ? "Connection construction started" : `Construction started on ${accepted.length} connections`}. ${money(currentTick(game)?.cash ?? 0)} cash remaining.`,
    );
    refresh();
  }, [game, money]);
  const pendingCostFor = (state: GameType) =>
    [...pending.current].reduce(
      (sum, [id, entry]) => sum + (ownsMapTile(state, id) ? 0 : entry.price),
      0,
    );
  const pendingCost = pendingCostFor(game);
  const availableCashFor = (state: GameType) =>
    (currentTick(state)?.cash ?? 0) - pendingCostFor(state);
  const readAvailableCash = () => availableCashFor(store.getState().game);
  const pendingIds = new Set(
    [...pending.current.values()].flatMap(({ tileIds }) => tileIds),
  );
  const purchase = async (
    tileId: TerritoryTileId,
    expectedQuoteKey?: string,
  ): Promise<TilePurchaseResult> => {
    const latest = currentGame.current;
    const quote = mapConnectionQuote(latest, tileId);
    if (!quote || latest.multiplayer?.ending) {
      setMessage("This site is no longer available. Select it to inspect.");
      return {
        status: "rejected",
        message: "This site is no longer available.",
      };
    }
    const tileIds =
      "purchases" in quote
        ? quote.purchases.map(({ tileId }) => tileId)
        : [tileId];
    if (
      [...pending.current.values()].some((entry) =>
        entry.tileIds.some((id) => tileIds.includes(id)),
      )
    )
      return {
        status: "rejected",
        message: "This connection is already pending.",
      };
    if (expectedQuoteKey && quote.quoteKey !== expectedQuoteKey) {
      setMessage("The connection cost changed. Review it and activate again.");
      return {
        status: "rejected",
        message: "The connection cost changed. Review the updated details.",
      };
    }
    if (availableCashFor(latest) < quote.price) {
      setMessage("Not enough available cash to connect this site.");
      return {
        status: "rejected",
        message: "Not enough available cash to connect this site.",
      };
    }
    const entry = { price: quote.price, tileIds };
    const operationSession = session.current;
    pending.current.set(tileId, entry);
    setMessage(`Connecting · ${price(quote.price)}…`);
    refresh();
    try {
      const payload = { tileId, quoteKey: quote.quoteKey };
      const runtime = multiplayerRuntime();
      if (!runtime && latest.multiplayer?.territorial)
        throw new Error("Reconnect to your match to connect this tile.");
      if (runtime)
        await runtime.submit({ kind: "action", name: "acquireTile", payload });
      else {
        dispatch(acquireTile(payload));
        if (!ownsMapTile(store.getState().game, tileId))
          throw new Error(
            "Connection unavailable. Review the site and try again.",
          );
      }
      const started = await waitForPurchase(
        () => store.getState(),
        (state) => (ownsMapTile(state.game, tileId) ? true : undefined),
      );
      if (operationSession !== session.current)
        return { status: "cancelled", message: "The run changed." };
      if (!started)
        throw new Error(
          "Connection is not confirmed. Review the site before trying again.",
        );
      if (pending.current.delete(tileId)) refresh();
      return { status: "started" };
    } catch (cause) {
      if (operationSession !== session.current)
        return { status: "cancelled", message: "The run changed." };
      // Projected ownership is authoritative even if the receipt connection drops afterward.
      if (ownsMapTile(store.getState().game, tileId))
        return { status: "started" };
      pending.current.delete(tileId);
      setMessage(
        cause instanceof Error ? cause.message : "Connection unavailable.",
      );
      refresh();
      return {
        status: "rejected",
        message:
          cause instanceof Error ? cause.message : "Connection unavailable.",
      };
    }
  };
  return (
    <PurchaseContext.Provider
      value={{
        pendingIds,
        pendingCost,
        availableCash: (currentTick(game)?.cash ?? 0) - pendingCost,
        readAvailableCash,
        message,
        purchase,
      }}
    >
      {children}
    </PurchaseContext.Provider>
  );
}
const purchasesUnavailable: Purchases = {
  pendingIds: new Set(),
  pendingCost: 0,
  availableCash: 0,
  readAvailableCash: () => 0,
  message: "",
  purchase: async () => ({
    status: "rejected",
    message: "Connection unavailable.",
  }),
};

export function useTerritoryTilePurchases(required = true): Purchases {
  const context = React.useContext(PurchaseContext);
  if (!context && required)
    throw new Error("Tile purchases require their workspace provider");
  return context ?? purchasesUnavailable;
}
