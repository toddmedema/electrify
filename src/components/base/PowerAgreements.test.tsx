import { createLegacyAgreementGame } from "../../testing/LegacyAgreementFixture";
import { configureStore } from "@reduxjs/toolkit";
import cloneDeep from "lodash.clonedeep";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Provider, useSelector } from "react-redux";
import type { GameType } from "../../Types";
import type { AgreementForecast } from "../../helpers/AgreementForecast";
import { getDateFromMinute, MINUTES_PER_MONTH } from "../../helpers/DateTime";
import { formatMoneyFull, formatDecimalNumber } from "../../helpers/Format";
import { currentTick } from "../../helpers/GameSelectors";
import { utilityMarketFor } from "../../helpers/UtilityMarket";
import {
  agreementYearMinute,
  connectionAgreements,
  inheritedConnection,
  powerAgreementQuote,
} from "../../helpers/PowerAgreements";
import {
  adjacentMarketPricePerMWh,
  intertieContextForGame,
} from "../../helpers/Transmission";
import { getTutorialStep } from "../../data/Scenarios";
import { parseSave, serializeSave } from "../../SaveGame";
import { tutorialPresentation } from "../tutorials/Presentation";
import {
  acceptPowerAgreement,
  loaded,
  resume,
} from "../../reducers/GameActions";
import gameReducer, { buildTransmissionLine } from "../../reducers/Game";
import { regionalContractEndMinute } from "../../helpers/RegionalPowerContracts";
import FleetAgreements from "../views/FleetAgreements";
import cardReducer from "../../reducers/Card";
import settingsReducer from "../../reducers/Settings";
import userReducer from "../../reducers/User";
import {
  multiplayerMiddleware,
  registerMultiplayerRuntime,
} from "../../multiplayer/Registry";
import uiReducer from "../../reducers/UI";
import { createGame } from "../../testing/Simulator";
import PowerAgreements, { agreementSummary } from "./PowerAgreements";
import { useAgreementForecast } from "./useAgreementForecast";

jest.mock("./useAgreementForecast");
const mockForecast = jest.mocked(useAgreementForecast);
afterEach(() => registerMultiplayerRuntime(undefined));
beforeEach(() =>
  mockForecast.mockReturnValue({
    blocked: undefined,
    result: undefined,
    error: false,
    updating: false,
    retry: jest.fn(),
  }),
);
const rate = (value: number) => `${formatMoneyFull(value)}/MWh`;
function fixture() {
  const game = createLegacyAgreementGame({
    scenarioId: 116,
    difficulty: "Employee",
    seed: 12345,
  });
  const minute = agreementYearMinute(utilityMarketFor(game)!, 2018);
  game.date = getDateFromMinute(minute, game.startingYear);
  for (const tick of game.timeline) tick.minute += minute;
  return game;
}
function mount(game = fixture()) {
  const line = inheritedConnection(utilityMarketFor(game)!, "champlain", 1);
  const store = configureStore({
    reducer: {
      game: gameReducer,
      ui: uiReducer,
      card: cardReducer,
      settings: settingsReducer,
      user: userReducer,
    },
    preloadedState: { game },
    middleware: (getDefault) => getDefault().concat(multiplayerMiddleware),
  });
  const dispatch = jest.spyOn(store, "dispatch");
  function ConnectedAgreements() {
    const state = useSelector((state: { game: GameType }) => state.game);
    return <PowerAgreements game={state} line={line} />;
  }
  render(
    <Provider store={store}>
      <ConnectedAgreements />
    </Provider>,
  );
  return { game, line, dispatch, store };
}
function review(temperatureC = 20) {
  const game = fixture();
  const now = currentTick(game)!;
  now.temperatureC = temperatureC;
  const mounted = mount(game);
  const marketPrice = adjacentMarketPricePerMWh(
    mounted.line.corridorId,
    intertieContextForGame(game),
    now.minute,
    now,
  );
  const quote = powerAgreementQuote(game, "champlain-quebec")!;
  fireEvent.click(
    screen.getByRole("button", { name: "Review Québec hydro replacement" }),
  );
  return {
    ...mounted,
    marketPrice,
    quote,
    dialog: screen.getByRole("dialog", {
      name: "Review Québec hydro replacement",
    }),
  };
}

it("keeps commitment and minimum exposure visible while disclosing secondary terms", () => {
  const game = fixture();

  const source = connectionAgreements(game, "champlain").find(
    (entry) => entry.id === "champlain-nuclear",
  )!;
  mount(game);
  const active = screen.getByRole("region", { name: "Active" });
  const agreement = within(active).getByRole("article", {
    name: "Regional nuclear",
  });
  expect(within(agreement).getByText("Buy up to")).toBeVisible();
  expect(within(agreement).getByText("95MW")).toBeVisible();
  expect(within(agreement).getByText(rate(source.priceToday))).toBeVisible();
  expect(within(agreement).getByText("Dec 2019")).toBeVisible();
  expect(within(agreement).getByText(/MWh\/month/)).toBeVisible();
  const disclosure = within(agreement).getByRole("button", {
    name: "Show Regional nuclear details",
  });
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  expect(within(agreement).queryByText(/Market now/)).not.toBeInTheDocument();
  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  expect(within(agreement).getByText(/Market now/)).toBeVisible();
  expect(within(agreement).queryAllByText("Paid even if unused")).toHaveLength(
    0,
  );
  expect(
    within(agreement).getByRole("table", { name: "Agreement details" }),
  ).toBeVisible();
  expect(within(agreement).queryByText("First month")).not.toBeInTheDocument();
});

it("shows recorded usage as a labeled share of available energy in Details", () => {
  const game = fixture();
  game.transmission!.agreementAccounts = [
    {
      agreementId: "champlain-nuclear",
      termsVersion: 3,
      accountingStartMinute: 0,
      accountedThroughMinute: 1440,
      months: [
        {
          month: 0,
          availableMWh: 100,
          usefulMWh: 65,
          availableValue: 0,
          usefulValue: 0,
          payment: 0,
        },
      ],
    },
  ];
  mount(game);
  const agreement = screen.getByRole("article", { name: "Regional nuclear" });
  fireEvent.click(
    within(agreement).getByRole("button", {
      name: "Show Regional nuclear details",
    }),
  );
  expect(
    within(agreement).getByLabelText("Share of available energy used"),
  ).toHaveAttribute("value", "65");
  expect(within(agreement).getByText(/65% used/)).toBeVisible();
});

it("targets Valley supply and Accept when resuming Mission 7 without a regional line", () => {
  const game = createLegacyAgreementGame({ scenarioId: 112, seed: 249007 });
  game.tutorialStep = 1;
  const saved = parseSave(serializeSave(game))!;
  const resumed = gameReducer(
    gameReducer(undefined, resume(saved.game)),
    loaded(),
  );
  expect(resumed.regionalContracts).toBeUndefined();
  expect(resumed.transmission!.lines).toHaveLength(0);
  const { store } = mount(resumed);
  const step = getTutorialStep(resumed)!;
  const { target, content } = tutorialPresentation(step);
  expect(step.advanceOn!(store.getState())).toBe(false);
  const offer = screen.getByRole("button", {
    name: "Review Valley Electric supply agreement",
  });
  expect(offer.matches(target!)).toBe(true);
  const { container } = render(<Provider store={store}>{content}</Provider>);
  expect(container).toHaveTextContent("Valley Electric supply");
  expect(container).toHaveTextContent("70%");
  fireEvent.click(offer);
  const accept = screen.getByRole("button", { name: "Accept agreement" });
  expect(accept.matches(target!)).toBe(true);
  fireEvent.click(accept);
  expect(step.advanceOn!(store.getState())).toBe(true);
});

it("uses a short offer action with a unique accessible contract name", () => {
  mount();
  expect(screen.getAllByRole("article")[0]).toHaveAccessibleName(
    "Regional nuclear",
  );
  const offers = screen.getByRole("region", { name: "Offers" });
  const offer = within(offers).getByRole("button", {
    name: "Review Valley Electric supply agreement",
  });
  expect(offer).toHaveTextContent(/^Review$/);
  expect(
    screen.queryByRole("heading", {
      name: "Supply agreements",
    }),
  ).not.toBeInTheDocument();
  fireEvent.click(offer);
  const dialog = screen.getByRole("dialog", {
    name: "Review Valley Electric supply agreement",
  });
  expect(
    within(dialog).getByRole("table", { name: "Agreement terms" }),
  ).toBeVisible();
});

it("reviews the surplus terms and moves the signed sale from Offers to Active", async () => {
  const { store } = mount();
  const offers = screen.getByRole("region", { name: "Offers" });
  const offer = within(offers).getByRole("article", {
    name: "Regional surplus",
  });
  expect(within(offer).getByText("Sell up to")).toBeVisible();
  expect(within(offer).getByText("38MW")).toBeVisible();
  expect(within(offer).getByText("Feb 2018 – Jan 2021")).toBeVisible();
  fireEvent.click(
    within(offer).getByRole("button", { name: "Review Regional surplus sale" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Review Regional surplus sale",
  });
  expect(
    within(dialog).getByRole("row", { name: /What you sell/ }),
  ).toHaveTextContent(
    "You earn only for power delivered after serving customers and charging storage.",
  );
  expect(
    within(dialog).getByRole("row", { name: /^Sale price/ }),
  ).toHaveTextContent("Set at the market price when you sign");
  expect(
    within(dialog).getByRole("row", { name: /^First month/ }),
  ).toHaveTextContent("Feb 2018");
  expect(
    within(dialog).queryByRole("row", {
      name: /Discount|Min purchase|Reference price/,
    }),
  ).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Accept sale" }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(
    store.getState().game.transmission?.acceptedAgreements?.[0],
  ).toMatchObject({
    blockId: "champlain-sale",
  });
  expect(
    within(offers).queryByRole("article", { name: "Regional surplus" }),
  ).not.toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: "Active" })).getByRole(
      "article",
      { name: "Regional surplus" },
    ),
  ).toBeVisible();
});

it("retains expired recorded history without a live commitment or forecast", () => {
  const game = fixture();
  const expired = agreementYearMinute(utilityMarketFor(game)!, 2020);
  game.date = getDateFromMinute(expired, game.startingYear);
  game.transmission!.agreementAccounts = [
    {
      agreementId: "champlain-nuclear",
      termsVersion: 3,
      accountingStartMinute: expired - 1440,
      accountedThroughMinute: expired,
      months: [
        {
          month: 179,
          availableMWh: 0,
          usefulMWh: 0,
          availableValue: 0,
          usefulValue: 0,
          payment: 0,
        },
      ],
    },
  ];
  mount(game);
  fireEvent.click(screen.getByText("History", { exact: true }));
  const agreement = screen.getByRole("article", { name: "Regional nuclear" });
  expect(
    within(agreement).queryByText(/Minimum payment/),
  ).not.toBeInTheDocument();
  expect(within(agreement).queryByText("Buy up to")).not.toBeInTheDocument();
  fireEvent.click(
    within(agreement).getByRole("button", {
      name: "Regional nuclear recorded history",
    }),
  );
  expect(
    within(screen.getByRole("dialog")).getByRole("table", {
      name: "Recorded agreement history",
    }),
  ).toBeVisible();
  expect(mockForecast.mock.lastCall?.[1]).toBeUndefined();
});

it("quotes the Ridge supplier's own reference price", () => {
  const { game, line } = mount();
  const now = currentTick(game)!;
  const otherMarket = adjacentMarketPricePerMWh(
    line.corridorId,
    intertieContextForGame(game),
    now.minute,
    now,
  );
  const quote = powerAgreementQuote(game, "ridge-purchase")!;
  const reference = quote.receipt.signingMarketPricePerMWh!;
  expect(reference).not.toBe(otherMarket);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Review Ridge Electric supply agreement",
    }),
  );
  expect(
    within(screen.getByRole("dialog")).getByRole("row", {
      name: /Reference price/,
    }),
  ).toHaveTextContent(rate(reference));
});

it("shows the direct discount alongside monthly energy and deliverable power", () => {
  const { game, line, dialog, quote } = review();
  expect(agreementSummary(game, line.corridorId)).toContain("210MW committed");
  const table = within(dialog).getByRole("table");
  expect(
    within(table)
      .getAllByRole("rowheader")
      .map((cell) => cell.textContent),
  ).toEqual([
    "Agreement price",
    "Reference price",
    "Discount",
    "Minimum purchase",
    "Maximum supply",
    "First month",
    "Final month",
    "Forecasted savings",
    "Demand served",
  ]);
  const max = within(table).getByRole("row", { name: /Maximum supply/ });
  expect(max).toHaveTextContent("57 MW");
  expect(max).toHaveTextContent(
    `${formatDecimalNumber(quote.maximumMWhPerMonth, { digits: 6, trim: true })} MWh/month`,
  );
  expect(max).not.toHaveTextContent("60 MW");
  const minimum = within(table).getByRole("row", { name: /^Minimum purchase/ });
  expect(minimum).toHaveTextContent(
    `${formatDecimalNumber(quote.minimumMWhPerMonth, { digits: 6, trim: true })} MWh/month`,
  );
  expect(minimum).not.toHaveTextContent(/unused energy/i);
  expect(within(dialog).getByText("10 years")).toBeVisible();
  expect(
    within(dialog).getByRole("row", { name: /^Final month/ }),
  ).toHaveTextContent("Dec 2029");
  expect(dialog).not.toHaveTextContent("Delivery and emissions follow");
  expect(dialog).not.toHaveTextContent("2005 dollars");
  expect(dialog).not.toHaveTextContent("Local generation can reduce purchases");
  expect(dialog).not.toHaveTextContent("The price follows inflation");
  expect(
    within(dialog).getByRole("slider", { name: "Duration" }),
  ).toBeVisible();
  expect(
    within(dialog).queryByText("Duration", {
      selector: ".powerAgreementDuration .MuiTypography-root",
    }),
  ).not.toBeInTheDocument();
});

it("keeps the grid impact row mounted while the duration changes", () => {
  const initial = { blocked: undefined, error: false, retry: jest.fn() };
  const result = {
    cashDifference: 1000,
    withAgreement: { demandMWh: 100, servedMWh: 100 },
    withoutAgreement: { demandMWh: 100, servedMWh: 60 },
  } as AgreementForecast;
  mockForecast.mockImplementation((_game, offer, committed) => ({
    ...initial,
    result: committed && offer?.durationYears === 10 ? result : undefined,
    updating: offer?.durationYears === 1,
  }));

  const { dialog } = review();
  const gridImpact = () =>
    within(dialog).getByRole("row", { name: /^Demand served/ });
  const row = gridImpact();
  expect(row).toHaveTextContent("60 → 100%");
  const savings = within(dialog).getByRole("row", {
    name: /Forecasted savings/,
  });
  expect(savings).not.toHaveTextContent("Demand served");
  expect(savings.textContent?.includes("-$")).toBe(false);

  fireEvent.change(within(dialog).getByRole("slider", { name: "Duration" }), {
    target: { value: "1" },
  });
  expect(gridImpact()).toBe(row);
  expect(row).not.toHaveTextContent("60 → 100%");
});

it.each([20, -40])(
  "shows precise agreement and real market prices at %s°C",
  (temperature) => {
    const { dialog, marketPrice, quote } = review(temperature);
    expect(quote.priceToday).toBeLessThan(marketPrice);
    expect(
      within(dialog).getByRole("row", { name: /Agreement price/ }),
    ).toHaveTextContent(`${rate(quote.priceToday)}Follows inflation`);
    const comparison = within(dialog).getByRole("row", {
      name: /Reference price/,
    });
    expect(comparison).toHaveTextContent(rate(marketPrice));
    expect(comparison).not.toHaveTextContent("higher");
    expect(
      within(dialog).getByRole("row", { name: /^Discount/ }),
    ).toHaveTextContent("20%");
  },
);

it("changes price and end date with duration and signs that exact canonical quote", () => {
  const { game, dialog, quote, dispatch, store } = review();
  const slider = within(dialog).getByRole("slider", { name: /^Duration/ });
  expect(slider).toHaveAttribute("min", "1");
  expect(slider).toHaveAttribute("max", "10");
  fireEvent.change(slider, { target: { value: "1" } });
  const short = powerAgreementQuote(game, quote.id, 1)!;
  expect(
    within(dialog).getByRole("row", { name: /Agreement price/ }),
  ).toHaveTextContent(rate(short.priceToday));
  expect(short.priceToday).toBeGreaterThan(quote.priceToday);
  expect(
    within(dialog).getByRole("row", { name: /^Discount/ }),
  ).toHaveTextContent("1%");
  expect(within(dialog).getByText("1 year")).toBeVisible();
  expect(
    within(dialog).getByRole("row", { name: /^Final month/ }),
  ).toHaveTextContent("Dec 2020");
  expect(mockForecast).toHaveBeenLastCalledWith(
    store.getState().game,
    short.receipt,
    true,
  );
  fireEvent.change(slider, { target: { value: "5" } });
  const selected = powerAgreementQuote(game, quote.id, 5)!;
  expect(
    within(dialog).getByRole("row", { name: /^Discount/ }),
  ).toHaveTextContent("9.4%");
  expect(within(dialog).getByText("5 years")).toBeVisible();
  expect(
    within(dialog).getByRole("row", { name: /^Final month/ }),
  ).toHaveTextContent("Dec 2024");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Accept agreement" }),
  );
  expect(dispatch).toHaveBeenCalledWith(
    acceptPowerAgreement({
      blockId: selected.id,
      quoteKey: selected.quoteKey,
      durationYears: 5,
    }),
  );
});

it("displays exact converted agreement prices without changing the quoted terms", () => {
  const game = fixture();
  game.location = { ...game.location, country: "France" };
  const quote = powerAgreementQuote(game, "champlain-quebec")!;
  const before = JSON.stringify(quote.receipt);
  mount(game);
  fireEvent.click(
    screen.getByRole("button", { name: "Review Québec hydro replacement" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Review Québec hydro replacement",
  });
  const localPrice = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(quote.priceToday * 0.851);
  expect(within(dialog).getByText(`€${localPrice}/MWh`)).toBeInTheDocument();
  expect(
    JSON.stringify(powerAgreementQuote(game, "champlain-quebec")!.receipt),
  ).toBe(before);
});

/** California's northern intertie, open with this many months left in the run. */
function regionalFixture(monthsLeft: number) {
  const game = cloneDeep(
    gameReducer(
      createGame({ scenarioId: 100, seed: 61 }),
      buildTransmissionLine({
        corridorId: "california-north",
        financed: false,
      }),
    ),
  );
  game.transmission!.lines[0].yearsToBuildLeft = 0;
  const minute =
    regionalContractEndMinute(game) - monthsLeft * MINUTES_PER_MONTH;
  const shift = minute - game.date.minute;
  game.date = getDateFromMinute(minute, game.startingYear);
  for (const tick of game.timeline) tick.minute += shift;
  return game;
}
function showRegionalOffers(game: GameType) {
  render(
    <Provider
      store={configureStore({
        reducer: {
          game: gameReducer,
          ui: uiReducer,
          card: cardReducer,
          settings: settingsReducer,
          user: userReducer,
        },
      })}
    >
      <PowerAgreements game={game} line={game.transmission!.lines[0]} />
    </Provider>,
  );
}

function compareOffers() {
  fireEvent.click(screen.getByRole("button", { name: "Compare offers" }));
}

it("only compares offers for the selected intertie", () => {
  const game = regionalFixture(60);
  game.transmission!.lines.push({
    ...game.transmission!.lines[0],
    id: 2,
    corridorId: "california-south",
  });
  expect(
    powerAgreementQuote(game, "regional:california-south:firm"),
  ).toBeDefined();
  showRegionalOffers(game);
  expect(screen.getByText("3 offers")).toBeVisible();
  compareOffers();
  expect(
    screen.queryByRole("button", { name: /Review Desert Southwest/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /Review Pacific Northwest: Firm/ }),
  ).toBeVisible();
});

it("keeps a signed term visible while reviewing its non-overlapping renewal", () => {
  const game = regionalFixture(60);
  const block = "regional:california-north:firm";
  const signed = powerAgreementQuote(game, block)!;
  game.transmission!.acceptedAgreements = [signed.receipt];
  expect(powerAgreementQuote(game, block)?.receipt.startMinute).toBe(
    signed.receipt.endMinute,
  );
  showRegionalOffers(game);
  const agreements = screen.getByRole("region", { name: "Signed agreements" });
  expect(agreements).toHaveTextContent("Firm supply");
  expect(agreements).toHaveTextContent("Starts");
  fireEvent.click(screen.getByRole("button", { name: "Review renewal" }));
  expect(
    screen.getByRole("dialog", { name: /Firm supply renewal/ }),
  ).toBeVisible();
});

it("explains how to resume offers when the only intertie is paused", () => {
  const game = regionalFixture(60);
  game.transmission!.lines[0].paused = true;
  showRegionalOffers(game);
  expect(
    screen.getByRole("region", { name: "Power agreements" }),
  ).toHaveTextContent(/resume this intertie to check for offers/i);
});

it.each([6, 12])(
  "explains why a new offer cannot fit with %i months left",
  (monthsLeft) => {
    const game = regionalFixture(monthsLeft);
    expect(
      powerAgreementQuote(game, "regional:california-north:firm"),
    ).toBeUndefined();
    showRegionalOffers(game);
    expect(
      screen.getByRole("region", { name: "Power agreements" }),
    ).toHaveTextContent(/at least a year/i);
  },
);

it("still offers a year of supply starting next month with 13 months left", () => {
  const game = regionalFixture(13);
  expect(
    powerAgreementQuote(game, "regional:california-north:firm")?.receipt
      .startMinute,
  ).toBe(game.date.minute + MINUTES_PER_MONTH);
  showRegionalOffers(game);
  compareOffers();
  expect(
    screen.getByRole("button", {
      name: "Review Pacific Northwest: Firm supply agreement",
    }),
  ).toBeVisible();
});

it("shows the share players must pay for before opening a regional offer", () => {
  showRegionalOffers(regionalFixture(60));
  expect(
    screen.queryByRole("region", { name: "Active" }),
  ).not.toBeInTheDocument();
  compareOffers();
  for (const [name, minimum] of [
    ["Seasonal surplus", "None"],
    ["Firm supply", "10%"],
    ["Long-term supply", "70%"],
  ]) {
    const offer = screen.getByRole("article", { name: new RegExp(name) });
    expect(offer).toHaveTextContent(`Monthly minimum${minimum}`);
  }
});

function reviewRegional(product: string, monthsLeft: number) {
  showRegionalOffers(regionalFixture(monthsLeft));
  compareOffers();
  fireEvent.click(
    screen.getByRole("button", {
      name: `Review Pacific Northwest: ${product} agreement`,
    }),
  );
  return screen.getByRole("dialog");
}

it.each([
  [20, false],
  [60, true],
])(
  "shows a duration slider only when a regional agreement has a choice (%i months left)",
  (monthsLeft, choice) => {
    const dialog = reviewRegional("Firm supply", monthsLeft);
    expect(!!within(dialog).queryByRole("slider", { name: "Duration" })).toBe(
      choice,
    );
    expect(within(dialog).getByText("1 year")).toBeInTheDocument();
  },
);

it.each([
  ["Seasonal surplus", false],
  ["Firm supply", true],
  ["Long-term supply", true],
])("discloses before signing whether %s locks the line", (product, locks) => {
  const dialog = reviewRegional(product, 60);
  expect(dialog).toHaveTextContent("One agreement at a time per intertie.");
  expect(
    !!dialog.textContent?.includes(
      "You can't pause this intertie until the agreement ends.",
    ),
  ).toBe(locks);
});

it.each([
  [68.8e6, "68.8/69.35MW"],
  [69.2e6, "69.2/69.35MW"],
  [69.35e6, "69/69MW"],
  // Synthetic meter edge above the contracted delivery limit.
  [69.4e6, "69.4/69.35MW"],
] as const)(
  "shows %d W while active and drops the Fleet agreements list once every regional agreement has ended",
  (flowW, reading) => {
    const game = regionalFixture(60);
    const quote = powerAgreementQuote(game, "regional:california-north:firm")!;
    game.transmission!.acceptedAgreements = [quote.receipt];
    const receipt = quote.receipt;
    expect(quote.deliverableW).toBe(69.35e6);
    const activeTick = {
      ...currentTick(game)!,
      minute: receipt.startMinute,
      agreementImportedW: { [`${receipt.blockId}:${receipt.cycle}`]: flowW },
    };
    const view = (minute: number) => (
      <FleetAgreements
        game={{
          ...game,
          timeline:
            minute === receipt.startMinute ? [activeTick] : game.timeline,
          date: getDateFromMinute(minute, game.startingYear),
        }}
        sensors={[]}
        onDragStart={jest.fn()}
        onDragEnd={jest.fn()}
      />
    );
    const { container, rerender } = render(view(game.date.minute));
    expect(
      screen.getByRole("region", { name: "Fleet agreements" }),
    ).toBeVisible();
    rerender(view(receipt.startMinute));
    expect(
      screen.getByRole("button", {
        name: `Reorder Pacific Northwest: Firm supply, Importing · ${reading}`,
      }),
    ).toHaveTextContent(`Importing · ${reading}`);
    rerender(view(quote.receipt.endMinute));
    expect(container).toBeEmptyDOMElement();
  },
);

it("keeps the regional offer’s binding MW and monthly MWh quantities", () => {
  const dialog = reviewRegional("Firm supply", 60);
  const max = within(dialog).getByRole("row", { name: /Maximum supply/ });
  expect(max).toHaveTextContent("69.35 MW");
  expect(max).toHaveTextContent("50,625.5 MWh/month");
});
