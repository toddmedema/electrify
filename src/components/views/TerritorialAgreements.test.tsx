import { manualHelpClose } from "../../reducers/UI";
import {
  getRecordedWeatherRows,
  initWeatherFromRows,
} from "../../data/Weather";
import { tradeSeasons, tradeSeasonLabel } from "../../helpers/TradeSeasons";
import { registerMultiplayerRuntime } from "../../multiplayer/Registry";
import { applyCommand, roomView } from "../../multiplayer/World";
import { fireEvent, render, screen } from "@testing-library/react";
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
  expect(screen.getByLabelText("Buying")).toBeVisible();
  expect(screen.getByLabelText("Selling")).toBeVisible();
});

it("reviews the same winter offer from each side and only bills delivered power", async () => {
  const world = createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch");
  let seat = "0";
  const show = () => view(roomView(world, seat).game!);
  registerMultiplayerRuntime({
    command: (command) => {
      expect(
        applyCommand(world, seat, {
          command,
          sequence: 1,
          matchId: "match",
          epoch: "epoch",
        }),
      ).toBeUndefined();
    },
    submit: jest.fn(),
    activity: jest.fn(),
    leave: jest.fn(),
  });
  try {
    const { rerender } = render(show());
    fireEvent.click(
      screen.getByRole("button", { name: "Propose seasonal trade" }),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Season" }), {
      target: { value: "13" },
    });
    expect(screen.getByText(/Dec .* – Feb/)).toBeVisible();
    fireEvent.change(screen.getByRole("spinbutton", { name: /Power/ }), {
      target: { value: "5" },
    });
    expect(
      screen.getByText("Pay up to $290k/mo at full delivery"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Sell" }));
    expect(
      screen.getByText("Earn up to $290k/mo at full delivery"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Buy" }));
    const send = screen.getByRole<HTMLButtonElement>("button", {
      name: "Send offer",
    });
    fireEvent.submit(send.form!);
    expect(world.edges[0].season).toBeUndefined();
    expect(send).toBeDisabled();
    expect(await screen.findByText(/Lowest line capacity/)).toBeVisible();
    fireEvent.click(send);
    rerender(show());
    expect(screen.getByText(/You buy up to 5 MW/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    seat = "1";
    rerender(show());
    expect(screen.getByText(/You sell up to 5 MW/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "More about trading" }),
    ).toBeVisible();
    expect(screen.getByText(/You pay/)).toHaveTextContent(
      "You pay $160 per missing MWh (2×)",
    );
    const accept = screen.getByRole("button", { name: "Accept" });
    expect(accept).toBeDisabled();
    expect(screen.getByRole("button", { name: "Decline" })).toBeEnabled();
    expect(await screen.findByText(/Lowest line capacity/)).toBeVisible();
    fireEvent.click(accept);
    rerender(show());
    expect(world.edges[0].season).toMatchObject({
      accepted: true,
      start: 11,
      end: 13,
      mw: 5,
      usd: 80,
    });
    expect(screen.getByText(/You pay/)).toHaveTextContent(
      "You pay $160 per missing MWh (2×)",
    );
    const season = world.edges[0].season!;
    season.promisedMWh = 12600;
    season.deliveredMWh = 9450;
    for (seat of ["0", "1"]) {
      const game = roomView(world, seat).game!;
      game.date = { ...game.date, monthsElapsed: 11 };
      rerender(view(game));
      expect(screen.getByText(/Power (bought|sold) · \$760k/)).toBeVisible();
      expect(
        screen.getByText("Delivered 9.5k of 13k MWh needed"),
      ).toBeVisible();
      expect(
        screen.getByText(
          seat === "0" ? "Penalty received · $500k" : "Penalty paid · $500k",
        ),
      ).toBeVisible();
    }
  } finally {
    registerMultiplayerRuntime(undefined);
  }
});

it("shows the local shortage and no cost estimate for an empty fleet, then reprices against spot", async () => {
  const game = roomView(
    createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch"),
    "0",
  ).game!;
  game.facilities = [];
  game.multiplayer!.pricePerMWh = 80;
  const { rerender } = render(view(game));
  fireEvent.click(
    screen.getByRole("button", { name: "Propose seasonal trade" }),
  );
  expect(await screen.findByText("Peak shortage")).toBeVisible();
  expect(screen.getByText("No generation")).toBeVisible();
  const input = screen.getByRole("spinbutton", { name: /USD/ });
  expect(input).toHaveValue(80);
  expect(screen.getByText(/You receive/)).toHaveTextContent(
    "You receive $160 per missing MWh (2×)",
  );
  expect(screen.getByText("Spot $80")).toBeVisible();
  expect(screen.queryByText(/priority over spot trades/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More about trading" }));
  expect(store.getState().ui.manualHelpEntry).toBe("Trading order");
  store.dispatch(manualHelpClose());
  fireEvent.change(screen.getByRole("spinbutton", { name: /USD/ }), {
    target: { value: "99" },
  });
  expect(screen.getByText("Spot $80 · +$19")).toBeVisible();
  game.multiplayer!.pricePerMWh = 91.2;
  rerender(view(game));
  expect(input).toHaveValue(99);
  expect(screen.getByText("Spot $91 · +$7.8")).toBeVisible();
  fireEvent.change(input, { target: { value: "123" } });
  expect(screen.getByText("Spot $91 · +$32")).toBeVisible();
  expect(screen.getByText(/You receive/)).toHaveTextContent(
    "$246 per missing MWh",
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Propose seasonal trade" }),
  );
  expect(screen.getByRole("spinbutton", { name: /USD/ })).toHaveValue(92);
});

it("clips the current and last seasons to the game and reverses seasons south of the equator", () => {
  const game = {
    ...opening,
    startingYear: 2027,
    customScenario: { ...opening.customScenario!, durationMonths: 7 },
  };
  expect(tradeSeasons(game)).toEqual([
    { start: 0, end: 1 },
    { start: 2, end: 4 },
    { start: 5, end: 6 },
  ]);
  expect(tradeSeasonLabel(game, 11, 13)).toEqual({
    name: "Winter ’27",
    dates: "Dec 2027 – Feb 2028",
  });
  expect(
    tradeSeasonLabel(
      { ...game, location: { ...game.location, lat: -33 } },
      11,
      13,
    ).name,
  ).toBe("Summer ’27");
});

it("warns only above the seasonal forecast and still allows the full rated line", async () => {
  const game = roomView(
    createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch"),
    "0",
  ).game!;
  game.multiplayer!.peers![0].corridor.capacityW = 40e6;
  render(view(game));
  fireEvent.click(
    screen.getByRole("button", { name: "Propose seasonal trade" }),
  );
  const input = screen.getByRole("spinbutton", { name: /Power/ });
  expect(screen.getByRole("button", { name: "Send offer" })).toBeDisabled();
  const low = await screen.findByText(/Lowest line capacity/);
  const limit = () => Number(low.textContent!.match(/[\d.]+/)![0]);
  expect(limit()).toBeLessThan(40);
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.change(input, { target: { value: String(limit() - 1) } });
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.change(input, { target: { value: "40" } });
  expect(screen.getByRole("alert")).toBe(low);
  fireEvent.click(screen.getByRole("button", { name: "Sell" }));
  expect(screen.getByRole("alert")).toHaveClass("lineWarning");
  expect(screen.getByRole("button", { name: "Send offer" })).toBeEnabled();
  const spring = limit();
  fireEvent.change(screen.getByRole("combobox", { name: "Season" }), {
    target: { value: "13" },
  });
  expect(limit()).not.toBe(spring);
  fireEvent.change(input, { target: { value: "41" } });
  expect(screen.getByRole("button", { name: "Send offer" })).toBeDisabled();
});

it.each([
  [100, 90, 91, "90", "90", "90"],
  [51.1, 45, 46, "46", "46", "<46"],
  [138, 123, 125, "120", ">120", "120"],
] as const)(
  "warns against the raw low on a %s MW line with a hotter remote endpoint",
  async (rating, safe, risky, initial, safeLabel, warning) => {
    const game = roomView(
      createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch"),
      "0",
    ).game!;
    const peer = game.multiplayer!.peers![0];
    peer.corridor.capacityW = rating * 1e6;
    peer.locationId = "hot";
    peer.trading!.remoteLocation = {
      ...game.location,
      id: "hot",
      watershedId: undefined,
    };
    // 50°C at midnight cuts capacity by 10% without a solar reduction.
    initWeatherFromRows(
      "hot",
      getRecordedWeatherRows(game.location.id).map((row, i) => ({
        ...row,
        TEMP_C: i % 24 === 0 ? 50 : 20,
      })),
      true,
    );
    render(view(game));
    fireEvent.click(
      screen.getByRole("button", { name: "Propose seasonal trade" }),
    );
    expect(
      await screen.findByText("Lowest line capacity · " + initial + " MW"),
    ).toBeVisible();
    const input = screen.getByRole("spinbutton", { name: /Power/ });
    fireEvent.change(input, { target: { value: String(safe) } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByText("Lowest line capacity · " + safeLabel + " MW"),
    ).toBeVisible();
    fireEvent.change(input, { target: { value: String(risky) } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Lowest line capacity · " + warning + " MW",
    );
  },
);

it("acceptance waits for the outlook but remains possible without a remote line forecast", async () => {
  const game = roomView(
    createWorld(COOP_TEST_SPEC, coopSeats(2), "match", "epoch"),
    "0",
  ).game!;
  const peer = game.multiplayer!.peers![0];
  peer.locationId = "unknown";
  peer.trading!.season = {
    id: 1,
    proposer: "b",
    seller: "a",
    mw: 1,
    usd: 80,
    start: 0,
    end: 1,
    accepted: false,
    promisedMWh: 0,
    deliveredMWh: 0,
  };
  render(view(game));
  const accept = screen.getByRole("button", { name: "Accept" });
  expect(accept).toBeDisabled();
  expect(await screen.findByText("Line forecast unavailable")).toBeVisible();
  expect(accept).toBeEnabled();
});
