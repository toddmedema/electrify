import { render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { store } from "../../Store";
import type { GameType } from "../../Types";
import { createWorld } from "../../multiplayer/World";
import { COOP_TEST_SPEC, coopSeats } from "../../testing/MultiplayerFixtures";
import { loadSimData } from "../../testing/SimData";
import TerritorialAgreements from "./TerritorialAgreements";

let opening: GameType;
beforeAll(() => {
  loadSimData("SF");
  opening = createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch")
    .grids[0];
});
const view = (game: GameType) => (
  <Provider store={store}>
    <TerritorialAgreements
      game={game}
      onBuyingRule={jest.fn()}
      onSellingRule={jest.fn()}
    />
  </Provider>
);

it("shows trade rules only once both tiles are connected", () => {
  const peer = opening.multiplayer!.peers![0];
  const show = (connected: boolean) =>
    view({
      ...opening,
      multiplayer: {
        ...opening.multiplayer!,
        peers: [
          {
            ...peer,
            connected,
            ratingW: 30e6,
            availableSupplyW: 8e6,
            border: { here: "frontier:1:0", there: "frontier:2:0" },
          },
        ],
      },
    });
  const { rerender } = render(show(false));
  expect(screen.getByRole("status")).toHaveTextContent(/both tile connections/);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByLabelText("Buying")).toBeNull();
  rerender(show(true));
  expect(screen.getByText("Line limit 30MW")).toBeVisible();
  expect(screen.getByText("Reported surplus or exports")).toBeVisible();
  expect(screen.getByText("8MW")).toBeVisible();
  expect(screen.getByLabelText("Buying")).toBeVisible();
  expect(screen.getByLabelText("Selling")).toBeVisible();
});
