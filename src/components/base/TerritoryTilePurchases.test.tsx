import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { createGame } from "../../testing/Simulator";
import gameReducer, { delta } from "../../reducers/Game";
import uiReducer from "../../reducers/UI";
import { useAppSelector } from "../../Store";
import { currentTick } from "../../helpers/GameSelectors";
import { mapConnectionQuote } from "../../helpers/MapConnections";
import { territoryTileViews } from "../../helpers/TerritoryMapState";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import type { TerritoryTileId } from "../../Types";
import {
  TerritoryTilePurchasesProvider,
  useTerritoryTilePurchases,
  type TilePurchaseResult,
} from "./TerritoryTilePurchases";

// The purchase layer that bound a quote across a pointer gesture is gone, but the provider
// still promises that a stale quoteKey can never commit a changed price. Guard that contract.
it("rejects a purchase whose quote changed after the surface read it, then accepts the fresh quote", async () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  currentTick(game)!.cash = 1e12;
  const tileId: TerritoryTileId = territoryTileViews(game).find(
    ({ tile, connectable, owned, facility }) =>
      connectable && !owned && !facility && !tile.city,
  )!.tile.id;
  const store = configureStore({
    reducer: { game: gameReducer, ui: uiReducer },
    preloadedState: { game },
  });
  const initial = mapConnectionQuote(store.getState().game, tileId)!;
  let expectedKey = initial.quoteKey;
  let result: TilePurchaseResult | undefined;
  function Surface() {
    const { purchase, pendingCost, pendingIds, message } =
      useTerritoryTilePurchases();
    return (
      <>
        <button
          data-testid="activate"
          onClick={() =>
            void purchase(tileId, expectedKey).then((r) => {
              result = r;
            })
          }
        >
          Activate · committed {pendingCost} · {pendingIds.size} pending
        </button>
        <span role="status" aria-label="Purchase result">
          {message}
        </span>
      </>
    );
  }
  function Live() {
    const live = useAppSelector((state) => state.game);
    return (
      <TerritoryTilePurchasesProvider game={live}>
        <Surface />
      </TerritoryTilePurchasesProvider>
    );
  }
  render(
    <Provider store={store}>
      <Live />
    </Provider>,
  );
  // A month of inflation lands between the surface's read and its activation.
  act(() => {
    const before = store.getState().game;
    store.dispatch(
      delta({
        date: getDateFromMinute(
          before.date.minute + MINUTES_PER_MONTH,
          before.startingYear,
        ),
        timeline: before.timeline.map((tick) => ({
          ...tick,
          minute: tick.minute + MINUTES_PER_MONTH,
        })),
      }),
    );
  });
  const current = mapConnectionQuote(store.getState().game, tileId)!;
  expect(current.quoteKey).not.toBe(initial.quoteKey);
  fireEvent.click(screen.getByTestId("activate"));
  await act(async () => Promise.resolve());
  expect(result).toEqual({
    status: "rejected",
    message: "The connection cost changed. Review the updated details.",
  });
  expect(
    screen.getByRole("status", { name: "Purchase result" }),
  ).toHaveTextContent(
    "The connection cost changed. Review it and activate again.",
  );
  // Nothing was committed by the stale activation.
  expect(screen.getByTestId("activate")).toHaveTextContent(
    "committed 0 · 0 pending",
  );
  // Re-reading the quote lets the same surface commit at the new price.
  expectedKey = current.quoteKey;
  fireEvent.click(screen.getByTestId("activate"));
  await act(async () => Promise.resolve());
  expect(result).toEqual({ status: "started" });
  expect(screen.getByTestId("activate")).toHaveTextContent("committed 0");
});
