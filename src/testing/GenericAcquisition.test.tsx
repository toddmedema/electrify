import { getScenario } from "../data/Scenarios";
import { acquisitionQuote, ownedUtility } from "../helpers/Expansion";
import { validUtilityExpansion } from "../helpers/ExpansionValidation";
import { currentTick } from "../helpers/GameSelectors";
import { HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import {
  bordersCompetitor,
  regionalMapViews,
} from "../helpers/RegionalMap";
import { utilityMarketFor } from "../helpers/UtilityMarket";
import reducer from "../reducers/Game";
import { acquireUtility } from "../reducers/GameActions";
import { parseSave, serializeSave } from "../SaveGame";
import type { GameType, ScenarioType, UtilityMarketType } from "../Types";
import { borderingGame } from "./AcquisitionFixtures";
import { copyOfficialGame } from "./OfficialScenarioExecutionFixtures";
import { competitorRoute, createGame } from "./Simulator";

/**
 * Nothing about acquisitions belongs to Across the Valley: a scenario in another city declares a
 * neighboring utility as data, and the same board, border rule and purchase apply.
 */
function pittsburghWithNeighbor(): ScenarioType {
  const base = getScenario(103)!;
  const opening = createGame({ scenarioId: 103, seed: 12345 });
  const market: UtilityMarketType = {
    priceYear: base.startingYear,
    contractEndYear: base.startingYear + 20,
    marketId: "us-pjm",
    home: {
      id: "shale-home",
      name: "Allegheny Light",
      customers: currentTick(opening)!.customers,
      addressablePool: opening.customerMarketSize,
      energyShares: { Residential: 0.35, Commercial: 0.4, Industrial: 0.25 },
      demandScale: opening.startingDemandScale,
      demandShapeExponent: 1,
      annualNetworkOM: 0,
      sourceInterfaceW: 0,
      corridorId: "pit-home",
      entitlements: [],
    },
    competitors: [
      {
        id: "washington-power",
        name: "Washington Power",
        town: "Washington",
        lat: 40.174,
        long: -80.2462,
        customers: 12000,
        addressablePool: 24000,
        energyShares: { Residential: 0.35, Commercial: 0.4, Industrial: 0.25 },
        demandScale: opening.startingDemandScale,
        demandShapeExponent: 1,
        annualNetworkOM: 0,
        sourceInterfaceW: 0,
        corridorId: "pit-home",
        entitlements: [],
        equityPrice: 40e6,
        assumedDebt: 0,
        fee: 0,
        facilities: [
          {
            assetId: "washington-peaker",
            name: "Natural Gas Peaker",
            fuel: "Natural Gas",
            peakW: 50e6,
            initialAgeYears: 10,
          },
        ],
      },
    ],
    agreementBlocks: [],
  };
  // Washington, Pennsylvania lies southwest of the city, on the same side of its rivers.
  return { ...base, id: 9103, name: "Shale Neighbors", utilityMarket: market };
}

it("lets a scenario in another city declare a competitor and buy it on its regional board", () => {
  const scenario = pittsburghWithNeighbor();
  const opening = createGame({ scenario, scenarioId: scenario.id });
  expect(opening.location.id).toBe("PIT");
  expect(utilityMarketFor(opening)?.competitors.map(({ id }) => id)).toEqual([
    "washington-power",
  ]);
  // The generator draws Washington's town and plant on Pittsburgh's board.
  const sellerTiles = regionalMapViews(opening).filter(
    ({ acquisitionId }) => acquisitionId === "washington-power",
  );
  expect(sellerTiles.some(({ tile }) => tile.city)).toBe(true);
  expect(sellerTiles.some(({ facility }) => facility?.peakW === 50e6)).toBe(
    true,
  );
  expect(acquisitionQuote(opening, "washington-power")).toBeUndefined();

  const game = borderingGame(["washington-power"], {
    scenario,
    scenarioId: scenario.id,
    cash: 1e9,
  });
  const quote = acquisitionQuote(game, "washington-power")!;
  expect(quote).toMatchObject({ town: "Washington" });
  const before = currentTick(game)!;
  const bought = copyOfficialGame(
    reducer(
      game,
      acquireUtility({
        targetId: "washington-power",
        financed: false,
        quoteKey: quote.quoteKey,
      }),
    ),
  );
  expect(ownedUtility(bought, "washington-power")).toBe(true);
  expect(bought.utilityExpansion!.acquisitions).toEqual([
    expect.objectContaining({ targetId: "washington-power", financed: false }),
  ]);
  expect(currentTick(bought)!.cash).toBeCloseTo(before.cash - quote.cashDue, 4);
  expect(currentTick(bought)!.customers).toBeCloseTo(
    before.customers + quote.customers,
    6,
  );
  expect(
    bought.facilities.filter(
      ({ startingAssetId }) => startingAssetId === "washington-peaker",
    ),
  ).toHaveLength(1);
  // The seller's tiles become company property.
  expect(
    regionalMapViews(bought).some(
      ({ acquisitionId }) => acquisitionId === "washington-power",
    ),
  ).toBe(false);
  expect(validUtilityExpansion(bought)).toBe(true);
  const restored = parseSave(JSON.parse(JSON.stringify(serializeSave(bought))));
  expect(restored?.game.utilityExpansion).toEqual(bought.utilityExpansion);
});

/** Pairs of neighboring tiles held by two different companies, "you" or a competitor. */
function touching(game: GameType) {
  const holders = new Map(
    regionalMapViews(game).flatMap(({ tile, owned, acquisitionId }) => {
      const holder = owned ? "you" : acquisitionId;
      return holder ? [[`${tile.q},${tile.r}`, { tile, holder }] as const] : [];
    }),
  );
  return [...holders.values()].flatMap(({ tile, holder }) =>
    HEX_NEIGHBORS.flatMap(([dq, dr]) => {
      const other = holders.get(`${tile.q + dq},${tile.r + dr}`)?.holder;
      return other && other !== holder ? [`${holder} beside ${other}`] : [];
    }),
  );
}

/** At the opening every competitor stands apart, with land the company can buy to reach it. */
function expectEachNeedsItsOwnLink(game: GameType) {
  expect(touching(game)).toEqual([]);
  for (const { id } of utilityMarketFor(game)!.competitors) {
    expect([id, bordersCompetitor(game, id)]).toEqual([id, false]);
    expect([id, competitorRoute(game, id)?.length ?? 0]).not.toEqual([id, 0]);
  }
}

it.each([112, 116])(
  "scenario %i starts every competitor out of reach",
  (scenarioId) => {
    for (const seed of [1, 2, 3, 12345])
      expectEachNeedsItsOwnLink(createGame({ scenarioId, seed }));
  },
);

it("keeps competitors apart even when their real locations would collide", () => {
  const scenario = pittsburghWithNeighbor();
  const market = scenario.utilityMarket!;
  const [neighbor] = market.competitors;
  // Two sellers addressed to the middle of the home city.
  const downtown = (id: string, name: string) => ({
    ...neighbor,
    id,
    name,
    lat: 40.4406,
    long: -79.9959,
    facilities: neighbor.facilities.map((facility) => ({
      ...facility,
      assetId: `${id}-peaker`,
    })),
  });
  const crowded: ScenarioType = {
    ...scenario,
    utilityMarket: {
      ...market,
      competitors: [
        downtown("east-power", "East Power"),
        downtown("west-power", "West Power"),
      ],
    },
  };
  expectEachNeedsItsOwnLink(
    createGame({ scenario: crowded, scenarioId: crowded.id, seed: 12345 }),
  );
});
