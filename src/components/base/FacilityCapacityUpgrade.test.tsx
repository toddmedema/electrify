import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { store } from "../../Store";
import cloneDeep from "lodash.clonedeep";
import { ThemeProvider, createTheme } from "@mui/material";
import { createGame } from "../../testing/Simulator";
import { currentTick } from "../../helpers/GameSelectors";
import { facilityExpansionQuote } from "../../helpers/FacilityExpansion";
import { getBuildFacilityQuote } from "../../data/Facilities";
import * as facilities from "../../data/Facilities";
import { GameType, isStorage } from "../../Types";
import reducer, { buildFacility } from "../../reducers/Game";
import { expandFacility } from "../../reducers/GameActions";
import type {
  FacilityExpansionRequestResult,
  FacilityExpansionCancellationResult,
} from "../../helpers/RequestFacilityExpansion";
import FacilityCapacityUpgrade from "./FacilityCapacityUpgrade";
import { expansionSizeOptions } from "../../helpers/BuildSizing";
import { multiplayerTerritoryTiles } from "../../helpers/MultiplayerTerritory";
import {
  territoryTilePowerLimit,
  tileSupportsFacilityTechnology,
} from "../../helpers/TerritoryTiles";
import { createWorld } from "../../multiplayer/World";
import { coopBoardGame } from "../../testing/CoopBoardFixtures";
import { COOP_TEST_SPEC, coopSeats } from "../../testing/MultiplayerFixtures";
import { getDateFromMinute } from "../../helpers/DateTime";

function ready(storage = false) {
  let game = createGame({ scenarioId: storage ? 100 : 104, seed: 818 });
  currentTick(game)!.cash = 1e12;
  if (storage) {
    const quote = getBuildFacilityQuote(game, {
      name: "Battery",
      peakWh: 10e6,
    })!;
    game = cloneDeep(
      reducer(game, buildFacility({ facility: quote, financed: false })),
    );
    const battery = game.facilities.find(isStorage)!;
    battery.yearsToBuildLeft = 0;
    return { game, facility: battery };
  }
  return { game, facility: game.facilities[0] };
}
function show(storage = false, openOnMount = false) {
  const setup = ready(storage);
  const onExpand = jest.fn(
    async (): Promise<FacilityExpansionRequestResult> => ({
      status: "accepted",
    }),
  );
  const onCancelExpansion = jest.fn(
    async (): Promise<FacilityExpansionCancellationResult> => ({
      status: "accepted" as const,
      refund: 123,
    }),
  );
  const theme = createTheme({
    components: { MuiButtonBase: { defaultProps: { disableRipple: true } } },
  });
  const content = (game: GameType) => (
    <Provider store={store}>
      <ThemeProvider theme={theme}>
        <FacilityCapacityUpgrade
          game={game}
          facility={game.facilities.find(({ id }) => id === setup.facility.id)!}
          openOnMount={openOnMount}
          onExpand={onExpand}
          onCancelExpansion={onCancelExpansion}
        />
      </ThemeProvider>
    </Provider>
  );
  const view = render(content(setup.game));
  return {
    ...setup,
    onExpand,
    onCancelExpansion,
    rerender: (game: GameType) => view.rerender(content(game)),
  };
}
function facilityMaximum(game: GameType, id: number) {
  const size = game.facilities.find((facility) => facility.id === id)!;
  const quote = facilityExpansionQuote(
    game,
    id,
    (size.peakWh ?? size.peakW) + 1,
  );
  if (quote.status !== "ready") throw new Error(quote.reason);
  return quote.maxSize;
}
function open() {
  fireEvent.click(screen.getByRole("button", { name: "Upgrade capacity" }));
  return screen.getByRole("dialog");
}

it("does not price catalogues while the upgrade review is closed or its clock advances", () => {
  const quote = jest.spyOn(facilities, "getBuildFacilityQuote");
  try {
    const view = show();
    expect(quote).not.toHaveBeenCalled();
    const later = cloneDeep(view.game);
    later.date.minute += 1;
    view.rerender(later);
    expect(
      screen.getByRole("button", { name: "Upgrade capacity" }),
    ).toBeEnabled();
    expect(quote).not.toHaveBeenCalled();
    open();
    expect(quote).toHaveBeenCalled();
  } finally {
    quote.mockRestore();
  }
});

it("explains unavailable upgrades on hover and focus without opening a review", async () => {
  jest.useFakeTimers();
  try {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const view = show();
    const retrofit = cloneDeep(view.game);
    retrofit.facilities[0].upgradeInProgress = {
      upgrade: "coldWeatherPackage",
      cost: 1e6,
      startsMinute: 0,
      completesMinute: 100,
    };
    view.rerender(retrofit);
    const offer = screen.getByRole("button", { name: "Upgrade capacity" });
    expect(offer).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.queryByText("Finish the existing retrofit first."),
    ).not.toBeInTheDocument();
    await user.hover(offer);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Finish the existing retrofit first.",
    );
    await user.unhover(offer);
    await waitFor(() =>
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument(),
    );

    const capped = cloneDeep(view.game);
    capped.facilities[0].peakW = 6e9;
    view.rerender(capped);
    expect(screen.getByText("Already at Oil's 6GW limit.")).toBeVisible();
    expect(offer).toHaveAccessibleDescription("Already at Oil's 6GW limit.");
    await user.tab();
    expect(offer).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

it("says a named landmark plant cannot be expanded instead of quoting a zero limit", () => {
  const view = show();
  const landmark = cloneDeep(view.game);
  landmark.facilities[0].name = "McNeil";
  view.rerender(landmark);
  const offer = screen.getByRole("button", { name: "Upgrade capacity" });
  expect(offer).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByText("McNeil can't be expanded.")).toBeVisible();
  expect(offer).toHaveAccessibleDescription("McNeil can't be expanded.");
  expect(screen.queryByText(/0 ?W limit/)).not.toBeInTheDocument();
});

it.each([
  [false, "220 MW → 500 MW"],
  [true, "10 MWh → 40 MWh"],
] as const)(
  "reviews exact added capacity and sends only canonical identities (storage=%s)",
  async (storage, capacityChange) => {
    const view = show(storage);
    const dialog = open();
    const size = view.facility.peakWh ?? view.facility.peakW;
    const slider = within(dialog).getByRole("slider", { name: "New capacity" });
    fireEvent.change(slider, { target: { value: "2" } });
    // Index 2 is the third build-slider step above the current size.
    const targetSize = Number(slider.getAttribute("aria-valuenow")) * 1e6;
    expect(targetSize).toBe(
      expansionSizeOptions(
        size,
        facilityMaximum(view.game, view.facility.id),
      )[2],
    );
    const quote = facilityExpansionQuote(
      view.game,
      view.facility.id,
      targetSize,
    );
    expect(quote.status).toBe("ready");
    // Cash and loan compare side by side, like a new build.
    expect(
      within(dialog).getByRole("table", { name: "Cash and loan comparison" }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent(capacityChange);
    expect(dialog).toHaveTextContent("Added maintenance");
    expect(dialog).toHaveTextContent("Added capacity online in");
    expect(dialog).not.toHaveTextContent("Cancel before completion");
    expect(dialog).toHaveTextContent("Current capacity keeps operating");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Pay / }));
    expect(view.onExpand).toHaveBeenCalledWith({
      facilityId: view.facility.id,
      targetSize,
      quoteKey: quote.status === "ready" ? quote.quoteKey : "",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Upgrade capacity" }),
    ).toHaveFocus();
  },
);

it("opens directly from its facility action and offers only larger build-slider steps", () => {
  const view = show(false, true);
  const dialog = screen.getByRole("dialog");
  const slider = within(dialog).getByRole("slider");
  const size = view.facility.peakW;
  const maximum = facilityMaximum(view.game, view.facility.id);
  const sizes = expansionSizeOptions(size, maximum);
  const cash = within(dialog).getByRole("button", { name: "Pay cash" });
  const loan = within(dialog).getByRole("button", { name: "Take loan" });
  expect(sizes[0]).toBeGreaterThan(size);
  expect(slider).toHaveAttribute("aria-valuemin", String(sizes[0] / 1e6));
  expect(slider).toHaveAttribute("aria-valuemax", String(maximum / 1e6));
  fireEvent.change(slider, { target: { value: slider.getAttribute("max") } });
  expect(slider).toHaveAttribute("aria-valuenow", String(maximum / 1e6));
  expect(cash).toBeEnabled();
  expect(loan).toBeEnabled();
  // The leftmost stop is already an upgrade, so it is quoted like any other.
  fireEvent.change(slider, { target: { value: "0" } });
  expect(cash).toBeEnabled();
  expect(loan).toBeEnabled();
  expect(dialog).not.toHaveTextContent("Choose a larger capacity");
  expect(view.onExpand).not.toHaveBeenCalled();
});

it("uses the multiplayer board to explain a solar expansion ceiling", () => {
  const view = show();
  const { grids } = createWorld(
    { ...COOP_TEST_SPEC, territorialVersion: 1 },
    coopSeats(2),
    "expansion",
    "board",
  );
  const game = cloneDeep(grids[0]);
  const solar = game.facilities.find(({ name }) => name === "Solar")!;
  const site = multiplayerTerritoryTiles(game).find(
    (tile) =>
      tileSupportsFacilityTechnology(tile, solar) &&
      territoryTilePowerLimit(tile, solar) > 0,
  )!;
  const limit = territoryTilePowerLimit(site, solar);
  game.facilities = [
    { ...solar, id: view.facility.id, peakW: limit, tileId: site.id },
  ];
  const quote = facilityExpansionQuote(game, view.facility.id, limit + 1e6);
  if (quote.status !== "unavailable") throw new Error("Expected a site limit");
  expect(quote.maxSize).toBe(limit);
  view.rerender(game);
  const upgrade = screen.getByRole("button", { name: "Upgrade capacity" });
  expect(upgrade).toHaveAccessibleDescription(
    quote.reason.replace("That size is above", "Already at"),
  );
  expect(upgrade).toHaveAttribute("aria-disabled", "true");
});

it("quotes and displays the remaining capacity of storage on a co-op mountain", () => {
  const view = show(true);
  if (!isStorage(view.facility)) throw new Error("Expected a Battery");
  const { game, tiles } = coopBoardGame(["mountain"]);
  game.date = getDateFromMinute(0, 2025);
  const facility = {
    ...view.facility,
    peakW: 400e6,
    peakWh: 500e6,
    tileId: tiles.mountain,
  };
  game.facilities = [facility];
  view.rerender(game);
  const reason = "Already at the 500MWh limit on this mountain.";
  const upgrade = screen.getByRole("button", { name: "Upgrade capacity" });
  expect({
    quote: facilityExpansionQuote(game, facility.id, 510e6),
    described: screen.queryByText(reason)?.id,
  }).toMatchObject({
    quote: {
      status: "unavailable",
      maxSize: 500e6,
      reason: "That size is above the 500MWh limit on this mountain.",
    },
    described: upgrade.getAttribute("aria-describedby"),
  });
  expect(upgrade).toHaveAccessibleDescription(reason);
});

it("distinguishes a plant just below its limit from the proposed capacity", () => {
  const view = show();
  const nearLimit = cloneDeep(view.game);
  const maximum = facilityMaximum(view.game, view.facility.id);
  nearLimit.facilities[0].peakW = maximum - 400_000;
  view.rerender(nearLimit);

  const dialog = open();
  expect(dialog).toHaveTextContent("5,999.6 MW → 6,000 MW");
  expect(within(dialog).getByRole("slider")).toHaveAttribute(
    "aria-valuetext",
    "6,000 MW",
  );
  expect(
    within(dialog).getByRole("button", { name: "Pay cash" }),
  ).toBeEnabled();
});

it("can take a loan when cash falls below the capital cost but covers the down payment", async () => {
  const view = show();
  const dialog = open();
  const slider = within(dialog).getByRole("slider");
  const quote = facilityExpansionQuote(
    view.game,
    view.facility.id,
    Number(slider.getAttribute("aria-valuenow")) * 1e6,
    true,
  );
  if (quote.status !== "ready") throw new Error(quote.reason);
  const poorer = cloneDeep(view.game);
  currentTick(poorer)!.cash = quote.amountDue;
  view.rerender(poorer);
  expect(
    within(dialog).getByRole("button", { name: "Pay cash" }),
  ).toBeDisabled();
  expect(dialog).toHaveTextContent("more cash needed");
  fireEvent.click(within(dialog).getByRole("button", { name: "Take loan" }));
  expect(view.onExpand).toHaveBeenCalledWith({
    facilityId: view.facility.id,
    targetSize: quote.targetSize,
    quoteKey: quote.quoteKey,
    financed: true,
  });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});

it("requires explicit review when the quote changes while open", () => {
  const view = show();
  const dialog = open();
  const nextMonth = cloneDeep(view.game);
  nextMonth.date.month = nextMonth.date.month === "Jan" ? "Feb" : "Jan";
  view.rerender(nextMonth);
  expect(within(dialog).getByRole("button", { name: /^Pay / })).toBeDisabled();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Review updated quote" }),
  );
  expect(within(dialog).getByRole("button", { name: /^Pay / })).toBeEnabled();
});

it("locks dismissal and duplicate submission until the host responds, keeping rejections reviewable", async () => {
  const view = show();
  let resolve!: (value: FacilityExpansionRequestResult) => void;
  view.onExpand.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const dialog = open();
  const pay = within(dialog).getByRole("button", { name: /^Pay / });
  fireEvent.click(pay);
  fireEvent.click(pay);
  expect(view.onExpand).toHaveBeenCalledTimes(1);
  expect(within(dialog).getByRole("slider")).toBeDisabled();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  expect(dialog).toBeInTheDocument();
  await act(async () =>
    resolve({ status: "rejected", message: "Host rejected the stale quote." }),
  );
  expect(dialog).toBeInTheDocument();
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    "Host rejected the stale quote",
  );
  expect(within(dialog).getByRole("button", { name: /^Pay / })).toBeDisabled();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Review updated quote" }),
  );
  expect(within(dialog).getByRole("button", { name: /^Pay / })).toBeEnabled();
});

it("closes on Escape and restores focus to the offer", async () => {
  show();
  const offer = screen.getByRole("button", { name: "Upgrade capacity" });
  expect(
    screen.queryByRole("heading", { name: "Capacity upgrade" }),
  ).not.toBeInTheDocument();
  act(() => offer.focus());
  open();
  await userEvent.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(offer).toHaveFocus();
});

it("shows expansion progress and confirms the refund before canceling", async () => {
  const view = show();
  const quote = facilityExpansionQuote(
    view.game,
    view.facility.id,
    view.facility.peakW * 1.2,
  );
  if (quote.status !== "ready") throw new Error(quote.reason);
  const started = cloneDeep(
    reducer(
      view.game,
      expandFacility({
        facilityId: view.facility.id,
        targetSize: quote.targetSize,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  started.facilities[0].expansionInProgress!.yearsToBuildLeft *= 0.5;
  // A scheduled closure must not hide the option to cancel work already paid for.
  started.facilities[0].permanentShutdownMonth = 1;
  view.rerender(started);
  expect(
    screen.getByRole("progressbar", { name: "Capacity upgrade construction" }),
  ).toHaveAttribute("aria-valuenow", "50");
  expect(
    screen.getByRole("region", { name: "Capacity upgrade" }),
  ).toHaveTextContent("Only the added capacity is under construction");
  fireEvent.click(
    screen.getByRole("button", { name: "Cancel capacity upgrade" }),
  );
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("full refund");
  expect(view.onCancelExpansion).not.toHaveBeenCalled();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Cancel upgrade" }),
  );
  expect(view.onCancelExpansion).toHaveBeenCalledWith(
    view.facility.id,
    quote.quoteKey,
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("status")).toHaveTextContent("refunded");
});

it("keeps cancellation locked until the host distinguishes completion from a refund", async () => {
  const view = show();
  const quote = facilityExpansionQuote(
    view.game,
    view.facility.id,
    view.facility.peakW * 1.2,
  );
  if (quote.status !== "ready") throw new Error(quote.reason);
  const started = cloneDeep(
    reducer(
      view.game,
      expandFacility({
        facilityId: view.facility.id,
        targetSize: quote.targetSize,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  view.rerender(started);
  let resolve!: (result: FacilityExpansionCancellationResult) => void;
  view.onCancelExpansion.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Cancel capacity upgrade" }),
  );
  const dialog = screen.getByRole("dialog");
  const confirm = within(dialog).getByRole("button", {
    name: "Cancel upgrade",
  });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(view.onCancelExpansion).toHaveBeenCalledTimes(1);
  expect(
    within(dialog).getByRole("button", { name: "Keep building" }),
  ).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  expect(dialog).toBeInTheDocument();
  await act(async () =>
    resolve({
      status: "completed",
      message: "The upgrade already completed; no refund was issued.",
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("status")).toHaveTextContent("no refund was issued");
});
