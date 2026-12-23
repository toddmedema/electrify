import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createNextState } from "@reduxjs/toolkit";
import { hexRadius, REGIONAL_MAP_RADIUS } from "../data/RegionalGeography";
import { DEFAULT_CUSTOM_SCENARIO, SCENARIOS } from "../data/Scenarios";
import { LEGACY_SCENARIOS } from "../data/LegacyCampaign";
import { guidedMapViews } from "../data/TutorialMap";
import { getBuildFacilityQuote } from "../data/Facilities";
import gameReducer, { buildFacility, tickState } from "../reducers/Game";
import { acquireTile } from "../reducers/GameActions";
import { createGame } from "../testing/Simulator";
import { getSimLocation } from "../testing/SimData";
import type { GameType, LocationType, ScenarioType } from "../Types";
import { YEARS_PER_TICK } from "../Constants";
import { getDateFromMinute, MINUTES_PER_MONTH } from "./DateTime";
import {
  AWAITING_TILE_CONNECTION,
  facilityBuildConnectionMinute,
} from "./TerritoryConnections";
import { parseSave, serializeSave } from "../SaveGame";
import { currentTick } from "./GameSelectors";
import { HEX_NEIGHBORS } from "./HexNeighbors";
import {
  mapConnectionMode,
  mapConnectionQuote,
  ownsMapTile,
  unavailableMapConnectionReason,
} from "./MapConnections";
import { regionalConnectionQuotes } from "./RegionalConnections";
import {
  projectMapSites,
  projectSiteCapitalCost,
  projectReview,
  projectSiteQuote,
} from "./ProjectBuild";
import { regionalMapViews } from "./RegionalMap";
import {
  validTerritoryNetwork,
  validTerritoryPurchasePrices,
} from "./TerritoryValidation";

const withCash = (game: GameType, cash: number): GameType =>
  createNextState(game, (draft) => {
    currentTick(draft)!.cash = cash;
  });
const richGame = (game: GameType) => withCash(game, 1e12);

// Official scenarios, every Legacy generation and the custom-game scenario.
const everyScenario: ScenarioType[] = [
  ...new Map(
    [...SCENARIOS, ...LEGACY_SCENARIOS, DEFAULT_CUSTOM_SCENARIO].map(
      (scenario) => [scenario.id, scenario],
    ),
  ).values(),
];

/** A first, cheap quote on Los Angeles' board, the scenario the bug was reported against. */
const losAngeles = () => {
  const game = richGame(createGame({ scenarioId: 111, seed: 4 }));
  const quote = [
    ...regionalConnectionQuotes(game, regionalMapViews(game)).values(),
  ][0];
  return { game, quote };
};
const buy = (game: GameType, quote: { tileId: string; quoteKey: string }) =>
  gameReducer(
    game,
    acquireTile({
      tileId: quote.tileId as GameType["facilities"][number]["tileId"] & string,
      quoteKey: quote.quoteKey,
    }),
  );

describe("connecting tiles in every scenario", () => {
  it.each(everyScenario)(
    "offers $name a priced connection that the reducer accepts",
    (scenario) => {
      const game = richGame(createGame({ scenarioId: scenario.id, scenario }));
      expect(mapConnectionMode(game)).toBe("regional");
      const quotes = regionalConnectionQuotes(game, regionalMapViews(game));
      expect(quotes.size).toBeGreaterThan(0);
      const quote = [...quotes.values()][0];
      expect(quote.price).toBeGreaterThan(0);
      expect(mapConnectionQuote(game, quote.tileId)?.quoteKey).toBe(
        quote.quoteKey,
      );
      const cash = currentTick(game)!.cash;
      const bought = buy(game, quote);
      expect(bought).not.toBe(game);
      expect(ownsMapTile(bought, quote.tileId)).toBe(true);
      expect(currentTick(bought)!.cash).toBeCloseTo(cash - quote.price, 2);
    },
  );

  it.each(everyScenario.filter(({ guidedMap }) => guidedMap))(
    "prices $name's compact lesson map when a route leaves the view",
    (scenario) => {
      const game = richGame(createGame({ scenarioId: scenario.id, scenario }));
      const board = regionalMapViews(game);
      const shown = guidedMapViews(board);
      const full = regionalConnectionQuotes(game, board);
      for (const [tileId, quote] of regionalConnectionQuotes(game, shown))
        expect(quote).toEqual(full.get(tileId));
    },
  );

  it("charges the displayed city parcel cost through the regional build action", () => {
    const { game } = losAngeles();
    const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
    const sites = projectMapSites(game, project, regionalMapViews(game));
    const city = [...sites.values()].find(
      ({ tile }) => tile.terrain === "city",
    )!;
    const rural = [...sites.values()].find(
      ({ tile }) => tile.terrain !== "city",
    )!;
    expect(city.facility.landCost).toBeGreaterThan(rural.facility.landCost!);
    const selected = projectSiteQuote(game, project, city.tile.id);
    expect(selected.facility?.buildCost).toBe(city.facility.buildCost);
    expect(city.facility.buildCost - rural.facility.buildCost).toBeCloseTo(
      city.facility.landCost! - rural.facility.landCost!,
      2,
    );
    const review = projectReview(game, city, false);
    const cash = currentTick(game)!.cash;
    const built = gameReducer(
      game,
      buildFacility({
        facility: city.facility,
        financed: false,
        tileId: city.tile.id,
        reviewKey: review.buildKey,
      }),
    );
    expect(built.facilities).toHaveLength(game.facilities.length + 1);
    expect(built.facilities[0]).toMatchObject({
      tileId: city.tile.id,
      buildCost: city.facility.buildCost,
      landCost: city.facility.landCost,
    });
    expect(currentTick(built)!.cash).toBeCloseTo(cash - review.required, 2);

    const wrongParcel = gameReducer(
      game,
      buildFacility({
        facility: rural.facility,
        financed: false,
        tileId: city.tile.id,
        reviewKey: projectReview(game, { ...rural, tile: city.tile }, false)
          .buildKey,
      }),
    );
    expect(wrongParcel).toBe(game);
  });

  it("quotes urban river frontage at the city land rate and rural river land at the outlying rate", () => {
    const game = richGame(createGame({ scenarioId: 115, seed: 12345 }));
    const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
    const landCost = (tileId: GameType["facilities"][number]["tileId"]) =>
      getBuildFacilityQuote(game, project, undefined, tileId)?.landCost;

    const riverFront = landCost("frontier:1:-1");
    const dryCity = landCost("frontier:-1:0");
    const ruralRiver = landCost("frontier:2:-4");
    expect(riverFront).toBe(dryCity);
    expect(riverFront).toBeGreaterThan(ruralRiver!);

    const sites = projectMapSites(game, project, regionalMapViews(game));
    const site = sites.get("frontier:1:-1")!;
    expect(site).toMatchObject({
      tile: { terrain: "river", urbanRiver: true },
    });
    expect(
      regionalMapViews(game).find(({ tile }) => tile.id === site.tile.id),
    ).toMatchObject({ owned: true, buildSite: true });
    expect(sites.has("frontier:2:-4")).toBe(false);
    expect(site.facility.landCost).toBe(riverFront);
    const review = projectReview(game, site, false);
    const cash = currentTick(game)!.cash;
    const built = gameReducer(
      game,
      buildFacility({
        facility: site.facility,
        tileId: site.tile.id,
        financed: false,
        reviewKey: review.buildKey,
      }),
    );
    expect(
      regionalMapViews(built).find(({ tile }) => tile.id === site.tile.id),
    ).toMatchObject({
      operatingFacility: {
        name: "Solar",
        buildCost: site.facility.buildCost,
        landCost: riverFront,
      },
    });
    expect(currentTick(built)!.cash).toBeCloseTo(cash - review.required, 2);
  });

  it("prices distance from the home city with the Valley's terrain-scaled hookup", () => {
    const { game } = losAngeles();
    const quotes = regionalConnectionQuotes(game);
    const byDistance = new Map<number, Set<number>>();
    for (const quote of quotes.values()) {
      const prices = byDistance.get(quote.connectionDistance) ?? new Set();
      prices.add(Math.round(quote.price));
      byDistance.set(quote.connectionDistance, prices);
    }
    const near = Math.min(...byDistance.keys());
    const far = Math.max(...byDistance.keys());
    expect(far).toBeGreaterThan(near);
    expect(Math.min(...byDistance.get(far)!)).toBeGreaterThan(
      Math.min(...byDistance.get(near)!),
    );
    for (const quote of quotes.values())
      expect(quote.buildMonths).toBe(
        quote.purchases.length *
          { Intern: 1, Employee: 2, Manager: 3, VP: 4, CEO: 6 }[
            game.difficulty
          ],
      );
  });

  it.each([false, true])(
    "offers a priced adjacent solar site and starts both jobs with financed=%s",
    (financed) => {
      const { game } = losAngeles();
      const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
      const views = regionalMapViews(game);
      const adjacent = views.find(
        ({ tile, route }) =>
          route?.tileIds.length === 1 && tile.terrain === "plains",
      )!;
      const connection = regionalConnectionQuotes(game, views).get(
        adjacent.tile.id,
      )!;
      const sites = projectMapSites(game, project, views);
      expect(sites.get(adjacent.tile.id)).toMatchObject({
        owned: false,
        connectionCost: connection.price,
      });
      const site = sites.get(adjacent.tile.id)!;
      expect(projectSiteQuote(game, project, adjacent.tile.id)).toEqual(site);
      expect(projectSiteCapitalCost(site)).toBeCloseTo(
        site.facility.buildCost + connection.price,
        2,
      );

      const review = projectReview(game, site, financed);
      const action = buildFacility({
        facility: site.facility,
        financed,
        tileId: adjacent.tile.id,
        connectionQuoteKey: connection.quoteKey,
        reviewKey: review.buildKey,
      });
      expect(
        gameReducer(
          game,
          buildFacility({ ...action.payload, connectionQuoteKey: undefined }),
        ),
      ).toBe(game);
      const short = withCash(game, review.required - 1);
      expect(gameReducer(short, action)).toBe(short);
      const built = gameReducer(game, action);
      expect(built.facilities[0]).toMatchObject({
        name: "Solar",
        tileId: adjacent.tile.id,
      });
      expect(built.regionalConnections).toEqual([
        {
          ...connection.purchases[0],
          minute: game.date.minute,
        },
      ]);
      expect(currentTick(built)!.cash).toBeCloseTo(
        currentTick(game)!.cash - review.required,
        2,
      );
      expect(gameReducer(built, action)).toBe(built);
      const loaded = parseSave(
        JSON.parse(JSON.stringify(serializeSave(built))),
      )?.game;
      expect(loaded?.regionalConnections).toEqual(built.regionalConnections);
      expect(loaded?.facilities[0].tileId).toBe(adjacent.tile.id);
      expect(facilityBuildConnectionMinute(built, built.facilities[0])).toBe(
        connection.connectionMinute,
      );
    },
  );

  it("buys the shortest route with the plant and adds every segment to cost and time", () => {
    const game = richGame(createGame({ scenarioId: 115, seed: 12345 }));
    const id = "frontier:-5:1";
    const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
    const sites = projectMapSites(game, project, regionalMapViews(game));
    const site = sites.get(id);
    expect(site?.facility.name).toBe("Solar");
    const route = regionalConnectionQuotes(game).get(id)!;
    expect(route.purchases).toHaveLength(2);
    expect(route.purchases[1].tileId).toBe(id);
    expect(route.price).toBe(
      route.purchases[0].price + route.purchases[1].price,
    );
    expect(projectSiteQuote(game, project, id)).toEqual(site);
    const review = projectReview(game, site!, false);
    const action = buildFacility({
      facility: site!.facility,
      financed: false,
      tileId: id,
      reviewKey: review.buildKey,
      connectionQuoteKey: route.quoteKey,
    });
    const short = withCash(game, review.required - 1);
    expect(gameReducer(short, action)).toBe(short);
    const built = gameReducer(game, action);
    expect(built.regionalConnections).toEqual(
      route.purchases.map((p) => ({ ...p, minute: game.date.minute })),
    );
    expect(currentTick(built)!.cash).toBeCloseTo(
      currentTick(game)!.cash - site!.facility.buildCost - route.price,
      2,
    );
    const plant = built.facilities.find((f) => f.tileId === id)!;
    expect(plant.yearsToBuildLeft).toBeCloseTo(
      site!.facility.yearsToBuild + route.buildMonths / 12,
    );
    expect(
      parseSave(JSON.parse(JSON.stringify(serializeSave(built))))?.game
        .regionalConnections,
    ).toEqual(built.regionalConnections);
    const changed = buy(
      game,
      regionalConnectionQuotes(game).get(route.purchases[0].tileId)!,
    );
    expect(gameReducer(changed, action)).toBe(changed);
  });

  it("waits for an unfinished regional connection before commissioning the facility", () => {
    const { game } = losAngeles();
    const project = { name: "Solar", fuel: "Sun", peakW: 1e6 } as const;
    const site = [
      ...projectMapSites(game, project, regionalMapViews(game)).values(),
    ].find(({ connection }) => !!connection)!;
    const connection = site.connection;
    if (!connection || !("connectionMinute" in connection))
      throw new Error("Expected a timed regional connection");
    const built = gameReducer(
      game,
      buildFacility({
        facility: site.facility,
        tileId: site.tile.id,
        financed: false,
        reviewKey: projectReview(game, site, false).buildKey,
        connectionQuoteKey: connection.quoteKey,
      }),
    );
    const waiting = createNextState(built, (draft) => {
      draft.facilities[0].yearsToBuildLeft = YEARS_PER_TICK / 2;
      tickState(draft);
    });
    expect(waiting.facilities[0].yearsToBuildLeft).toBe(
      AWAITING_TILE_CONNECTION,
    );
    const online = createNextState(waiting, (draft) => {
      for (
        let i = 0;
        i < 2000 && draft.date.minute < connection.connectionMinute;
        i++
      )
        tickState(draft);
    });
    expect(online.facilities[0]).toMatchObject({
      yearsToBuildLeft: 0,
      minuteOperational: connection.connectionMinute,
    });
  });

  it("takes the cost and starts a pending connection that becomes a build site", () => {
    const { game, quote } = losAngeles();
    const before = regionalMapViews(game).find(
      ({ tile }) => tile.id === quote.tileId,
    )!;
    expect(before).toMatchObject({ owned: false, connectable: true });
    const bought = buy(game, quote);
    expect(bought.regionalConnections).toEqual([
      {
        tileId: quote.tileId,
        minute: game.date.minute,
        price: quote.price,
        connectionDistance: quote.connectionDistance,
        connectionMinute: quote.connectionMinute,
      },
    ]);
    const pending = regionalMapViews(bought).find(
      ({ tile }) => tile.id === quote.tileId,
    )!;
    expect(pending).toMatchObject({ owned: true, developed: false });
    expect(pending.connection?.connectionMinute).toBe(quote.connectionMinute);
    expect(pending.buildSite).toBeFalsy();
    const live = createNextState(bought, (draft) => {
      for (
        let i = 0;
        i < 2000 && draft.date.minute < quote.connectionMinute;
        i++
      )
        tickState(draft);
    });
    const done = regionalMapViews(live).find(
      ({ tile }) => tile.id === quote.tileId,
    )!;
    expect(done).toMatchObject({
      owned: true,
      developed: true,
      buildSite: true,
    });
    expect(done.connection).toBeUndefined();
  });

  it("builds on a connected tile without wiring the tiles around it for free", () => {
    const { game, quote } = losAngeles();
    const first = regionalMapViews(game).find(
      ({ tile }) => tile.id === quote.tileId,
    )!.tile;
    const boughtFirst = buy(game, quote);
    // Reach one hex farther out, so the new tile's inward neighbors include the first purchase.
    const neighbors = HEX_NEIGHBORS.map(
      ([dq, dr]) => "frontier:" + (first.q + dq) + ":" + (first.r + dr),
    );
    const outward = [
      ...regionalConnectionQuotes(
        boughtFirst,
        regionalMapViews(boughtFirst),
      ).values(),
    ].filter(
      (offer) =>
        offer.connectionDistance > quote.connectionDistance &&
        neighbors.includes(offer.tileId),
    );
    expect(outward.length).toBeGreaterThan(0);
    const ownedIds = (state: GameType) =>
      new Set(
        regionalMapViews(state)
          .filter(({ owned }) => owned)
          .map(({ tile }) => tile.id),
      );
    for (const offer of outward) {
      // Both towers are finished, so the farther tile is a live build site.
      const live = createNextState(buy(boughtFirst, offer), (draft) => {
        for (const receipt of draft.regionalConnections!)
          receipt.connectionMinute = draft.date.minute;
      });
      const before = ownedIds(live);
      const facility = getBuildFacilityQuote(live, {
        name: "Solar",
        peakW: 5e6,
      });
      expect(facility).toBeDefined();
      const built = gameReducer(
        live,
        buildFacility({
          facility: facility!,
          financed: true,
          tileId: offer.tileId,
        }),
      );
      expect(built.facilities).toHaveLength(live.facilities.length + 1);
      // Every tile owned before is still owned and nothing new was handed over.
      expect(ownedIds(built)).toEqual(before);
    }
  });

  it("keeps a paid hillside and its receipt when a pumped-storage project occupies it", () => {
    const game = richGame(createGame({ scenarioId: 111, seed: 2 }));
    const quotes = regionalConnectionQuotes(game);
    const hillside = regionalMapViews(game).find(
      ({ tile }) => tile.terrain === "hills" && quotes.has(tile.id),
    )?.tile;
    if (!hillside) throw new Error("Expected a connectable hillside");
    const quote = quotes.get(hillside.id)!;
    const connected = {
      ...buy(game, quote),
      date: getDateFromMinute(quote.connectionMinute, game.startingYear),
    };
    const facility = getBuildFacilityQuote(connected, {
      name: "Pumped Hydro",
      peakWh: 100e6,
    })!;
    const built = gameReducer(
      connected,
      buildFacility({ facility, financed: false, tileId: hillside.id }),
    );
    expect(built.facilities).toHaveLength(connected.facilities.length + 1);
    expect(
      regionalMapViews(built).find(({ tile }) => tile.id === hillside.id),
    ).toMatchObject({ tile: { terrain: "hills" }, owned: true });
    expect(validTerritoryNetwork(built)).toBe(true);
  });

  it("queues a neighbor behind a tower that is still under construction", () => {
    const { game, quote } = losAngeles();
    const bought = buy(game, quote);
    const next = [
      ...regionalConnectionQuotes(bought, regionalMapViews(bought)).values(),
    ].find(
      (offer) =>
        offer.purchases.length === 1 &&
        regionalConnectionQuotes(game).get(offer.tileId)?.purchases.length ===
          2 &&
        offer.connectionMinute === quote.connectionMinute,
    );
    expect(next).toBeDefined();
    const chained = buy(bought, next!);
    expect(chained.regionalConnections).toHaveLength(2);
  });

  function regionalBoundary(radius: 18 | 19) {
    const game = richGame(createGame({ scenarioId: 111, seed: 4 }));
    const plant = {
      ...game.facilities[0],
      id: Math.max(...game.facilities.map(({ id }) => id)) + 1,
      tileId: `frontier:${radius - 1}:0` as const,
    };
    const { cities } = JSON.parse(
      readFileSync(
        resolve(__dirname, "../../public/data/weather/index.json"),
        "utf8",
      ),
    ) as { cities: Record<string, LocationType> };
    const expanded = {
      ...game,
      location: cities.Riyadh,
      facilities: [...game.facilities, plant],
    };
    const views = regionalMapViews(expanded);
    expect(views.find(({ tile }) => tile.id === plant.tileId)).toMatchObject({
      owned: true,
      operatingFacility: { id: plant.id },
    });
    const tileId = `frontier:${radius}:0` as const;
    const adjacent = views.find(({ tile }) => tile.id === tileId);
    if (adjacent) {
      expect(adjacent).toMatchObject({ owned: false, reserved: false });
      expect(adjacent.tile.city).toBeFalsy();
      expect(["ocean", "lake", "river"]).not.toContain(adjacent.tile.terrain);
    }
    const quote = regionalConnectionQuotes(expanded, views).get(tileId);
    return { expanded, adjacent, quote, tileId };
  }

  it("offers a purchasable connection at regional radius 18", () => {
    const { expanded, adjacent, quote, tileId } = regionalBoundary(18);
    expect(adjacent!.connectable).toBe(true);
    expect(quote).toBeDefined();
    expect(ownsMapTile(buy(expanded, quote!), tileId)).toBe(true);
  });

  it("ends the board at regional radius 18, past which nothing is connected or built", () => {
    const { expanded, adjacent, quote, tileId } = regionalBoundary(19);
    expect(adjacent).toBeUndefined();
    expect(
      Math.max(
        ...regionalMapViews(expanded).map(({ tile }) => hexRadius(tile)),
      ),
    ).toBe(18);
    expect(quote).toBeUndefined();
    expect(mapConnectionQuote(expanded, tileId)).toBeUndefined();
    const facility = getBuildFacilityQuote(expanded, {
      name: "Solar",
      peakW: 5e6,
    })!;
    expect(facility).toBeDefined();
    expect(
      gameReducer(
        expanded,
        buildFacility({ facility, financed: true, tileId }),
      ),
    ).toBe(expanded);
  });

  it("keeps a purchased outer-ring site when the fleet no longer needs that ring", () => {
    const { game } = losAngeles();
    const outerPlant = {
      ...game.facilities[0],
      id: Math.max(...game.facilities.map(({ id }) => id)) + 1,
      tileId: `frontier:${REGIONAL_MAP_RADIUS + 1}:0` as const,
    };
    const expanded = { ...game, facilities: [...game.facilities, outerPlant] };
    const quote = [...regionalConnectionQuotes(expanded).values()].find(
      ({ connectionDistance }) => connectionDistance > REGIONAL_MAP_RADIUS,
    )!;
    const bought = buy(expanded, quote);
    const reduced = { ...bought, facilities: game.facilities };
    const views = regionalMapViews(reduced);
    const purchased = views.find(({ tile }) => tile.id === quote.tileId);
    expect(purchased).toMatchObject({
      owned: true,
      developed: false,
      connection: { connectionMinute: quote.connectionMinute },
    });
    expect(validTerritoryNetwork(reduced)).toBe(true);
    expect(validTerritoryPurchasePrices(reduced)).toBe(true);
    const finished = {
      ...reduced,
      date: { ...reduced.date, minute: quote.connectionMinute },
    };
    expect(
      regionalMapViews(finished).find(({ tile }) => tile.id === quote.tileId),
    ).toMatchObject({ owned: true, developed: true, buildSite: true });
    const placements = (board: ReturnType<typeof regionalMapViews>) =>
      board.flatMap(({ tile, operatingFacility }) =>
        operatingFacility ? [[operatingFacility.id, tile.id]] : [],
      );
    expect(placements(views)).toEqual(placements(regionalMapViews(game)));
  });

  it("rejects stale quotes, duplicates, thin cash and blocked tiles", () => {
    const { game, quote } = losAngeles();
    expect(buy(game, { ...quote, quoteKey: "stale" })).toBe(game);
    expect(
      buy(withCash(game, quote.price - 1), quote).regionalConnections,
    ).toBe(undefined);
    const bought = buy(game, quote);
    expect(buy(bought, quote)).toBe(bought);
    const views = regionalMapViews(game);
    const distant = views.find(
      ({ tile, owned, connectable }) =>
        !owned && !connectable && tile.terrain !== "ocean" && !tile.city,
    )!;
    expect(mapConnectionQuote(game, distant.tile.id)).toBeUndefined();
    expect(unavailableMapConnectionReason(game, distant)).toMatch(
      /route|cannot be connected/,
    );
    const blockedWater = views.find(
      ({ tile }) => tile.terrain === "ocean" || tile.terrain === "lake",
    )!;
    expect(blockedWater.connectable).toBeFalsy();
    expect(unavailableMapConnectionReason(game, blockedWater)).toBe(
      "This tile cannot be connected.",
    );
  });

  it("connects a rural river as a corridor and does not offer a build site there", () => {
    const game = richGame(createGame({ scenarioId: 115, seed: 12345 }));
    const before = regionalMapViews(game).find(
      ({ tile }) => tile.id === "frontier:1:-3",
    )!;
    expect(before).toMatchObject({
      owned: false,
      connectable: true,
      buildSite: false,
      tile: { terrain: "river" },
    });
    expect(before.tile.urbanRiver).toBeUndefined();
    const further = regionalMapViews(game).find(
      ({ tile }) => tile.id === "frontier:2:-4",
    )!;
    expect(further.route?.tileIds).toHaveLength(2);
    const quote = mapConnectionQuote(game, before.tile.id)!;
    expect(quote.price).toBeGreaterThan(0);
    const bought = buy(game, quote);
    const after = regionalMapViews(bought);
    expect(after.find(({ tile }) => tile.id === before.tile.id)).toMatchObject({
      owned: true,
      buildSite: false,
    });
    expect(after.find(({ tile }) => tile.id === further.tile.id)).toMatchObject(
      {
        connectable: true,
        buildSite: false,
        route: { tileIds: [further.tile.id] },
      },
    );
  });

  // Municipal fleet sites and the two outlying spare plots change opening wires.
  // Use a seed with the same unconnected pond in each generation of the layout.
  it.each([
    { seed: 4, municipalUtilities: undefined },
    { seed: 11, municipalUtilities: true as const },
  ])(
    "connects a single lake in Managua, restores it and blocks a larger lake (seed $seed)",
    ({ seed, municipalUtilities }) => {
      const pond = "frontier:1:2";
      const opening = createGame({
        scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
        scenario: {
          ...DEFAULT_CUSTOM_SCENARIO,
          locationId: "Managua",
          location: getSimLocation("Managua"),
        },
        seed,
      });
      const game = richGame({
        ...opening,
        municipalUtilities: municipalUtilities
          ? opening.municipalUtilities
          : undefined,
      });
      const views = regionalMapViews(game);
      const view = views.find(({ tile }) => tile.id === pond)!;
      expect(view).toMatchObject({
        tile: { terrain: "lake" },
        buildSite: false,
      });
      const quote = mapConnectionQuote(game, pond);
      expect(quote?.tileId).toBe(pond);
      const bought = buy(game, quote!);
      expect(validTerritoryNetwork(bought)).toBe(true);
      expect(validTerritoryPurchasePrices(bought)).toBe(true);
      expect(
        regionalMapViews(bought).find(({ tile }) => tile.id === pond),
      ).toMatchObject({
        tile: { terrain: "lake" },
        owned: true,
        buildSite: false,
      });
      const large = views.find(
        ({ tile }) =>
          tile.id !== pond &&
          tile.terrain === "lake" &&
          views.some(
            ({ tile: other }) =>
              other.terrain === "lake" &&
              HEX_NEIGHBORS.some(
                ([dq, dr]) =>
                  other.q === tile.q + dq && other.r === tile.r + dr,
              ),
          ),
      )!;
      expect(large).toBeDefined();
      expect(mapConnectionQuote(game, large.tile.id)).toBeUndefined();
      expect(unavailableMapConnectionReason(game, large)).toBe(
        "This tile cannot be connected.",
      );
      const rejected = {
        ...bought,
        regionalConnections: [
          {
            ...bought.regionalConnections![0],
            tileId: large.tile.id,
            connectionDistance: Math.max(
              Math.abs(large.tile.q),
              Math.abs(large.tile.r),
              Math.abs(large.tile.q + large.tile.r),
            ),
          },
        ],
      } as GameType;
      expect(validTerritoryNetwork(rejected)).toBe(false);
    },
  );

  it("keeps wired land that older saves derive from the fleet", () => {
    const game = createGame({ scenarioId: 111, seed: 4 });
    expect(game.regionalConnections).toBeUndefined();
    const views = regionalMapViews(game);
    for (const facility of game.facilities)
      expect(
        views.find(
          ({ operatingFacility }) => operatingFacility?.id === facility.id,
        ),
      ).toMatchObject({ owned: true });
    expect(
      views.filter(({ buildSite }) => buildSite).length,
    ).toBeGreaterThanOrEqual(2);
    expect(views.every(({ connection }) => !connection)).toBe(true);
  });

  it("does not offer regional connections in co-op, where claims own the board", () => {
    const game = createGame({ scenarioId: 111, seed: 4 });
    const coop = { ...game, multiplayer: { seat: "a" } } as unknown as GameType;
    expect(regionalMapViews(coop).some(({ connectable }) => connectable)).toBe(
      false,
    );
  });
});

describe("regional connection receipts in saved games", () => {
  it("keeps the original line price when a Legacy company reaches the regional era", () => {
    const game = richGame(createGame({ scenarioId: 117, seed: 611 }));
    const quote = [...regionalConnectionQuotes(game).values()][0];
    const bought = buy(game, quote);
    expect(quote.price).toBeGreaterThan(0);
    expect(currentTick(bought)!.cash).toBeCloseTo(
      currentTick(game)!.cash - quote.price,
      2,
    );
    const later = {
      ...bought,
      date: getDateFromMinute(
        (1942 - game.startingYear) * 12 * MINUTES_PER_MONTH,
        game.startingYear,
      ),
    };
    expect(validTerritoryPurchasePrices(later)).toBe(true);
    expect(
      validTerritoryPurchasePrices({
        ...later,
        regionalConnections: bought.regionalConnections!.map((receipt) => ({
          ...receipt,
          price: receipt.price * 2,
        })),
      }),
    ).toBe(false);
  });

  it("rejects a null receipt before projecting the regional map", () => {
    const { game, quote } = losAngeles();
    const bought = buy(game, quote);
    const malformed = {
      ...bought,
      regionalConnections: [...bought.regionalConnections!, null],
    } as unknown as GameType;
    expect(validTerritoryNetwork(malformed)).toBe(false);
  });

  it("accepts a valid receipt and refuses edited or misplaced ones", () => {
    const { game, quote } = losAngeles();
    const bought = buy(game, quote);
    expect(validTerritoryNetwork(bought)).toBe(true);
    expect(validTerritoryPurchasePrices(bought)).toBe(true);
    const edit = (change: (receipt: Record<string, unknown>) => void) =>
      createNextState(bought, (draft) => {
        change(
          draft.regionalConnections![0] as unknown as Record<string, unknown>,
        );
      });
    expect(validTerritoryNetwork(edit((r) => (r.price = 1)))).toBe(false);
    expect(
      validTerritoryNetwork(edit((r) => (r.tileId = "frontier:0:0"))),
    ).toBe(false);
    expect(validTerritoryNetwork(edit((r) => (r.connectionMinute = 0)))).toBe(
      false,
    );
    expect(validTerritoryNetwork(edit((r) => (r.extra = true)))).toBe(false);
    const duplicated = createNextState(bought, (draft) => {
      draft.regionalConnections!.push({ ...draft.regionalConnections![0] });
    });
    expect(validTerritoryNetwork(duplicated)).toBe(false);
    const valley = createGame({ scenarioId: 116, seed: 4 });
    expect(
      validTerritoryNetwork({
        ...valley,
        regionalConnections: bought.regionalConnections,
      }),
    ).toBe(false);
  });
});
