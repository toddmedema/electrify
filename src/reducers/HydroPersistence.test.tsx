import * as connections from "../helpers/TerritoryConnections";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { regionalMapViews } from "../helpers/RegionalMap";
import { regionalConnectionQuotes } from "../helpers/RegionalConnections";
import { projectReview, projectSiteQuote } from "../helpers/ProjectBuild";
import { currentTick } from "../helpers/GameSelectors";
import cloneDeep from "lodash.clonedeep";
import { LOCATIONS, TICK_MINUTES, YEARS_PER_TICK } from "../Constants";
import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { GENERATORS, getBuildFacilityQuote } from "../data/Facilities";
import { getHydroAvailability, validHydroClaims } from "../data/HydroSites";
import { acquisitionQuote } from "../helpers/Expansion";
import { borderingGame } from "../testing/AcquisitionFixtures";
import { createGame } from "../testing/Simulator";
import { parseSave, serializeSave } from "../SaveGame";
import { GameType, ScenarioFacilityType } from "../Types";
import gameReducer, { buildFacility, sellFacility, tickState } from "./Game";
import { acquireTile, acquireUtility } from "./GameActions";
// Keep the real receipt sequence and commissioning gate while fitting a
// multi-tile build into a handful of ticks in the sale and save fixtures.
function shortConnections() {
  jest
    .spyOn(connections, "tileConnectionDuration")
    .mockReturnValue(TICK_MINUTES);
}
afterEach(() => jest.restoreAllMocks());
function commission(game: GameType, dam: GameType["facilities"][number]) {
  dam.yearsToBuildLeft = YEARS_PER_TICK / 2;
  const ready =
    connections.facilityBuildConnectionMinute(game, dam) ?? game.date.minute;
  do {
    tickState(game);
  } while (game.date.minute < ready);
}

const options = { scenarioId: 103, seed: 123 };
function dispatch(state: GameType, action: Parameters<typeof gameReducer>[1]) {
  return cloneDeep(gameReducer(state, action));
}
function quote(state: GameType) {
  return GENERATORS(state, 1000000, [], []).find((g) => g.name === "Hydro")!;
}

function rebuildUtilityDam(before: GameType, siteId: string, peakW: number) {
  const dam = before.facilities.find(
    ({ hydroSiteId }) => hydroSiteId === siteId,
  )!;
  expect(dam.peakW).toBe(peakW);
  const site = regionalMapViews(before).find(
    ({ operatingFacility }) => operatingFacility?.id === dam.id,
  )!.tile.id;
  expect(getHydroAvailability(before, peakW).selected).toBeUndefined();
  const sold = dispatch(before, sellFacility(dam.id));
  expect(
    regionalMapViews(sold).find(({ tile }) => tile.id === site),
  ).toMatchObject({ reservoirSite: true, reserved: false });
  const replacement = getHydroAvailability(sold, dam.peakW, "champlain", site);
  expect(replacement.selected).toMatchObject({
    id: dam.hydroSiteId,
    maxPeakW: dam.peakW,
  });
  expect(getHydroAvailability(sold, peakW).selected).toEqual(
    replacement.selected,
  );
  const project = { name: "Hydro", fuel: "Hydro", peakW } as const;
  expect(projectSiteQuote(sold, project, site).facility).toMatchObject({
    hydroSiteId: siteId,
    peakW,
  });
  expect(
    getHydroAvailability(sold, peakW + 1, "champlain", site).selected,
  ).toBeUndefined();
  expect(
    getHydroAvailability(sold, peakW, "champlain", "frontier:0:0").selected,
  ).toBeUndefined();
  const rebuilt = dispatch(
    sold,
    buildFacility({ facility: project, tileId: site, financed: true }),
  );
  expect(
    rebuilt.facilities.find(({ tileId }) => tileId === site),
  ).toMatchObject({
    hydroSiteId: dam.hydroSiteId,
    peakW: dam.peakW,
  });
  expect(validHydroClaims(rebuilt)).toBe(true);
  expect(getHydroAvailability(rebuilt, peakW).selected).toBeUndefined();
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(rebuilt)))),
  ).not.toBeNull();
}

it("rebuilds the inherited Champlain dam at its original output and tile", () => {
  const before = createGame({ scenarioId: 116, seed: 12345 });
  currentTick(before)!.cash = 2e9;
  rebuildUtilityDam(before, "scenario-116-champlain-hydro-site", 36e6);
});

it("rebuilds the acquired Valley dam at its original output and tile", () => {
  const targetId = "valley-electric";
  const game = borderingGame([targetId]);
  const quote = acquisitionQuote(game, targetId)!;
  const acquired = dispatch(
    game,
    acquireUtility({
      targetId,
      financed: true,
      quoteKey: quote.quoteKey,
    }),
  );
  rebuildUtilityDam(acquired, "scenario-116-valley-hydro-site", 45e6);
});

it("keeps new utility dam sites closed without a commissioned reservoir", () => {
  const before = createGame({ scenarioId: 116, seed: 12345 });
  const dam = before.facilities.find(({ fuel }) => fuel === "Hydro")!;
  const sold = dispatch(before, sellFacility(dam.id));
  const [receipt] = sold.retiredRegionalDams!;
  const uncommissioned = { ...sold, commissionedHydroSiteIds: [] };
  const unclaimed = { ...sold, retiredRegionalDams: undefined };
  const unowned = {
    ...sold,
    commissionedHydroSiteIds: ["scenario-116-valley-hydro-site"],
    retiredRegionalDams: [
      { ...receipt, siteId: "scenario-116-valley-hydro-site" },
    ],
  };
  for (const state of [uncommissioned, unclaimed, unowned]) {
    expect(getHydroAvailability(state, 1e6).status).toBe("prohibited");
    expect(
      getBuildFacilityQuote(
        state,
        { name: "Hydro", fuel: "Hydro", peakW: 1e6 },
        undefined,
        receipt.tileId,
      ),
    ).toBeUndefined();
  }
});

it.each([1, 7])(
  "keeps a zero-age inherited dam on the map through sale in opening month %i",
  (startingMonth) => {
    const game = createGame({
      scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
      seed: 123,
      scenario: {
        ...DEFAULT_CUSTOM_SCENARIO,
        location: LOCATIONS.PIT,
        startingMonth,
        facilities: [{ name: "Hydro", peakW: 1e6, initialAgeYears: 0 }],
      },
    });
    const [dam] = game.facilities;
    const opening = (startingMonth - 1) * MINUTES_PER_MONTH;
    expect(dam.minuteOperational).toBe(opening);
    expect(dam.hydroSiteId).toBeDefined();
    expect(dam.tileId).toBeUndefined();
    const placed = (state: GameType) =>
      regionalMapViews(state).find(
        ({ operatingFacility }) => operatingFacility?.id === dam.id,
      );
    const site = placed(game);
    expect(site).toBeDefined();
    const sold = dispatch(game, sellFacility(dam.id));
    expect(sold.retiredRegionalDams).toEqual([
      { siteId: dam.hydroSiteId, tileId: site!.tile.id },
    ]);
    expect(
      regionalMapViews(sold).find(({ tile }) => tile.id === site!.tile.id)?.tile
        .terrain,
    ).toBe(site!.tile.terrain);
  },
);

it.each(["paid", "commissioned"])(
  "rejects schema 49 before assigning a plot to a %s untiled dam",
  (phase) => {
    shortConnections();
    const starting = createGame({ scenarioId: 100, seed: 931 });
    currentTick(starting)!.cash = 1e12;
    const tileId = "frontier:-2:3";
    const quote = regionalConnectionQuotes(starting).get(tileId)!;
    const connected = dispatch(
      starting,
      acquireTile({ tileId, quoteKey: quote.quoteKey }),
    );
    const hydroSiteId = "edward-c-hyatt-us";
    const plot = regionalMapViews(connected).find(
      ({ tile }) => tile.hydroSiteId === hydroSiteId,
    )!.tile.id;
    const built = dispatch(
      connected,
      buildFacility({
        facility: { name: "Hydro", fuel: "Hydro", peakW: 10e6, hydroSiteId },
        tileId: plot,
        financed: false,
      }),
    );
    const dam = built.facilities.find((f) => f.hydroSiteId === hydroSiteId)!;
    if (phase === "commissioned") {
      commission(built, dam);
    }
    expect(built.commissionedHydroSiteIds.includes(hydroSiteId)).toBe(
      phase === "commissioned",
    );
    const save = JSON.parse(JSON.stringify(serializeSave(built)));
    const reopened = parseSave(save)!.game;
    expect(reopened.regionalConnections).toEqual(built.regionalConnections);
    expect(reopened.regionalConnections).toEqual(
      expect.arrayContaining(connected.regionalConnections!),
    );
    expect(
      regionalMapViews(reopened).find(({ tile }) => tile.id === plot)
        ?.operatingFacility,
    ).toMatchObject({ id: dam.id, hydroSiteId, tileId: plot });
    const forgedOpening = cloneDeep(save);
    forgedOpening.game.facilities.find(
      (f: { id: number }) => f.id === dam.id,
    ).minuteOperational = 0;
    expect(parseSave(forgedOpening) === null).toBe(true);
    // This site was supplied from outside the map in schema 49.
    save.schemaVersion = 49;
    delete save.game.facilities.find((f: { id: number }) => f.id === dam.id)
      .tileId;
    expect(parseSave(save) === null).toBe(true);
    const backdated = cloneDeep(save);
    backdated.game.facilities.find(
      (f: { id: number }) => f.id === dam.id,
    ).minuteOperational = 0;
    expect(parseSave(backdated) === null).toBe(true);
  },
);

it("releases a mapped Hydro site after cancellation or sale of the commissioned dam", () => {
  shortConnections();
  const starting = createGame({ scenarioId: 100, seed: 931 });
  currentTick(starting)!.cash = 1e12;
  const facility = {
    name: "Hydro",
    fuel: "Hydro",
    peakW: 10e6,
    hydroSiteId: "edward-c-hyatt-us",
  } as const;
  const tileId = regionalMapViews(starting).find(
    (view) => view.tile.hydroSiteId === facility.hydroSiteId,
  )!.tile.id;
  const order = buildFacility({ facility, financed: false, tileId });
  const built = dispatch(starting, order);
  const project = built.facilities.find(
    ({ hydroSiteId }) => hydroSiteId === facility.hydroSiteId,
  )!;
  expect(project).toBeDefined();
  expect(project.tileId).toBe(tileId);
  expect(
    getBuildFacilityQuote(built, facility, undefined, tileId),
  ).toBeUndefined();

  const cancelled = dispatch(cloneDeep(built), sellFacility(project.id));
  expect(
    getBuildFacilityQuote(cancelled, facility, undefined, tileId)?.hydroSiteId,
  ).toBe(facility.hydroSiteId);

  expect(project.minuteOperational).toBeUndefined();
  commission(built, project);
  expect(project.minuteOperational).toBe(built.date.minute);
  expect(currentTick(built)!.hydroReservoirCapacityWh).toBe(
    project.reservoirCapacityWh,
  );
  const reopened = parseSave(JSON.parse(JSON.stringify(serializeSave(built))))!;
  expect(reopened.game.commissionedHydroSiteIds).toContain(
    facility.hydroSiteId,
  );
  expect(
    reopened.game.facilities.find(({ id }) => id === project.id)?.tileId,
  ).toBe(tileId);
  const retired = dispatch(reopened.game, sellFacility(project.id));
  expect(retired.retiredRegionalDams).toContainEqual({
    siteId: facility.hydroSiteId,
    tileId,
  });
  expect(
    getBuildFacilityQuote(retired, facility, undefined, tileId),
  ).toMatchObject(facility);
  const replacement = dispatch(retired, order);
  expect(replacement.facilities).toContainEqual(
    expect.objectContaining({
      ...facility,
      yearsToBuildLeft: expect.any(Number),
    }),
  );
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(replacement)))),
  ).not.toBeNull();
});

it("round trips historical and reserved claims through real save validation after sale", () => {
  shortConnections();
  let state = createGame(options);
  currentTick(state)!.cash = 1e12;
  state = dispatch(
    state,
    buildFacility({ facility: quote(state), financed: false }),
  );
  commission(state, state.facilities[0]);
  const id = state.facilities[0].hydroSiteId!;
  state = dispatch(state, sellFacility(state.facilities[0].id));
  state = dispatch(
    state,
    buildFacility({ facility: quote(state), financed: false }),
  );
  const saved = JSON.parse(JSON.stringify(serializeSave(state)));
  const parsed = parseSave(saved)!;
  expect(parsed).not.toBeNull();
  expect(parsed.game.commissionedHydroSiteIds).toEqual([id]);
  expect(parsed.game.facilities).toEqual(state.facilities);
  const malformed = [undefined, [id, id], ["invented"]];
  for (const claims of malformed) {
    const bad = cloneDeep(saved);
    bad.game.commissionedHydroSiteIds = claims;
    expect(parseSave(bad)).toBeNull();
  }
  const bad = cloneDeep(saved);
  bad.game.hydroInventoryKey = "scenario:114";
  expect(parseSave(bad)).toBeNull();
  const spoof = cloneDeep(saved);
  spoof.game.location.lat += 1;
  expect(parseSave(spoof)).toBeNull();
});
it("restores a sold dam's chosen river tile when its save is reopened", () => {
  const state = createGame({ scenarioId: 114, seed: 123 });
  const dam = state.facilities.find(({ hydroSiteId }) => hydroSiteId)!;
  const views = regionalMapViews(state);
  const original = views.find(
    ({ operatingFacility }) => operatingFacility?.id === dam.id,
  )!;
  const chosen = views.find(
    ({ tile, reserved }) => tile.terrain === "river" && !reserved,
  )!.tile;
  expect(chosen.id).not.toBe(original.tile.id);
  const placed = {
    ...state,
    facilities: state.facilities.map((facility) =>
      facility === dam ? { ...dam, tileId: chosen.id } : facility,
    ),
  };
  const current = regionalMapViews(placed).find(
    ({ tile }) => tile.id === chosen.id,
  )!;
  expect(current.operatingFacility?.id).toBe(dam.id);
  const retired = dispatch(placed, sellFacility(dam.id));
  const saved = JSON.parse(JSON.stringify(serializeSave(retired)));
  const reopened = parseSave(saved);
  expect(reopened).not.toBeNull();
  const preserved = regionalMapViews(reopened!.game).find(
    ({ tile }) => tile.id === chosen.id,
  )!;
  expect(preserved.tile.terrain).toBe("river");
  expect(preserved.offMapRiverEdge).toBe(current.offMapRiverEdge);
  expect(preserved.reservoirSite).toBe(true);
  expect(preserved.facility).toBeUndefined();
  expect(reopened!.game.retiredRegionalDams).toEqual([
    { siteId: dam.hydroSiteId, tileId: chosen.id },
  ]);
  const roundTrip = parseSave(
    JSON.parse(JSON.stringify(serializeSave(reopened!.game))),
  );
  expect(roundTrip?.game).toEqual(reopened!.game);
  for (let tick = 0; tick < 3; tick++) {
    tickState(reopened!.game);
    tickState(roundTrip!.game);
  }
  expect(roundTrip!.game).toEqual(reopened!.game);
  expect(reopened!.game.retiredRegionalDams).toEqual(
    retired.retiredRegionalDams,
  );

  const edited = cloneDeep(saved);
  edited.game.retiredRegionalDams[0].tileId = "frontier:0:0";
  expect(parseSave(edited)).toBeNull();

  const active = JSON.parse(JSON.stringify(serializeSave(placed)));
  active.game.retiredRegionalDams = [
    { siteId: dam.hydroSiteId, tileId: original.tile.id },
  ];
  expect(parseSave(active)).toBeNull();
});

it("reopens a paid river connection after the commissioned dam is sold", () => {
  let state = createGame({ scenarioId: 114, seed: 123 });
  const views = regionalMapViews(state);
  const quotes = regionalConnectionQuotes(state, views);
  const river = views.find(
    ({ tile }) =>
      tile.terrain === "river" &&
      tile.hydroSiteId === "kafue-gorge-zmb" &&
      quotes.has(tile.id),
  )?.tile;
  if (!river) throw new Error("Expected a connectable Hydro river site");
  const dry = views.find(
    ({ tile }) =>
      tile.terrain === "hills" && quotes.get(tile.id)?.purchases.length === 1,
  )?.tile;
  if (!dry) throw new Error("Expected a connectable dry parcel");
  for (const { id } of [river, dry]) {
    const quote = quotes.get(id)!;
    const cash = currentTick(state)!.cash;
    state = dispatch(
      state,
      acquireTile({ tileId: id, quoteKey: quote.quoteKey }),
    );
    expect(currentTick(state)!.cash).toBeCloseTo(cash - quote.price, 2);
  }
  expect(state.regionalConnections?.map(({ tileId }) => tileId)).toEqual([
    river.id,
    dry.id,
  ]);
  const connections = state.regionalConnections;
  // Order the dam on a later tick while its separately purchased line is pending.
  tickState(state);
  const paidTile = regionalMapViews(state).find(
    ({ tile }) => tile.id === river.id,
  )?.tile;
  expect(paidTile?.terrain).toBe("river");
  expect(paidTile?.hydroSiteId).toBe(river.hydroSiteId);

  const site = projectSiteQuote(
    state,
    { name: "Hydro", fuel: "Hydro", peakW: 1e6 },
    river.id,
  );
  if (!site.facility || !site.tile)
    throw new Error("Expected a buildable river site");
  const review = projectReview(state, site, false);
  expect(review.remaining).toBeGreaterThan(0);
  state = dispatch(
    state,
    buildFacility({
      facility: site.facility,
      financed: false,
      tileId: river.id,
      reviewKey: review.buildKey,
    }),
  );
  const dam = state.facilities.find(({ tileId }) => tileId === river.id)!;
  expect(dam.hydroSiteId).toBe("kafue-gorge-zmb");
  expect(dam.yearsToBuildLeft).toBeGreaterThan(0);

  const moved = JSON.parse(JSON.stringify(serializeSave(state)));
  expect(parseSave(moved)).not.toBeNull();
  const scenery = views.find(
    ({ tile, reserved }) =>
      !reserved &&
      tile.terrain === "river" &&
      !tile.hydroSiteId &&
      Math.abs(tile.q - river.q) > 3,
  )!;
  moved.game.facilities.find((f: { id: number }) => f.id === dam.id).tileId =
    scenery.tile.id;
  expect(parseSave(moved)).toBeNull();

  // Finish the dam while the paid river connection is still under construction.
  const { connectionMinute } = quotes.get(river.id)!;
  dam.yearsToBuildLeft = YEARS_PER_TICK / 2;
  tickState(state);
  expect(state.date.minute).toBeLessThan(connectionMinute);
  expect(dam.minuteOperational).toBeUndefined();
  expect(state.commissionedHydroSiteIds).not.toContain(dam.hydroSiteId);

  for (
    let minute = state.date.minute;
    minute < connectionMinute;
    minute += TICK_MINUTES
  )
    tickState(state);
  expect(state.date.minute).toBe(connectionMinute);
  expect(
    state.facilities.find(({ id }) => id === dam.id)?.minuteOperational,
  ).toBe(connectionMinute);
  expect(state.commissionedHydroSiteIds).toContain(dam.hydroSiteId);
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(state)))),
  ).not.toBeNull();

  const retired = dispatch(state, sellFacility(dam.id));
  const saved = JSON.parse(JSON.stringify(serializeSave(retired)));
  const retirement = { siteId: dam.hydroSiteId, tileId: river.id };
  expect(retired.retiredRegionalDams).toEqual([retirement]);
  expect(retired.facilities.some(({ id }) => id === dam.id)).toBe(false);

  const forged = cloneDeep(saved);
  forged.game.retiredRegionalDams[0].tileId = dry.id;
  expect(
    regionalMapViews(forged.game).find(({ tile }) => tile.id === dry.id),
  ).toMatchObject({ tile: { terrain: "lake" }, owned: true, reserved: false });
  expect(parseSave(forged)).toBeNull();

  const reopened = parseSave(saved);
  expect(reopened).not.toBeNull();
  expect(reopened!.game.retiredRegionalDams).toEqual([retirement]);
  expect(reopened!.game.regionalConnections).toEqual(connections);
  const plot = regionalMapViews(reopened!.game).find(
    ({ tile }) => tile.id === river.id,
  );
  expect(plot).toMatchObject({
    tile: { terrain: "river" },
    owned: true,
    reserved: false,
  });
  expect(plot?.operatingFacility).toBeUndefined();
  const replacementQuote = projectSiteQuote(
    reopened!.game,
    { name: "Hydro", fuel: "Hydro", peakW: dam.peakW },
    river.id,
  );
  expect(replacementQuote.facility).toMatchObject({
    hydroSiteId: dam.hydroSiteId,
    peakW: dam.peakW,
  });
  if (!replacementQuote.facility || !replacementQuote.tile)
    throw new Error("Expected a buildable replacement site");
  const replacement = dispatch(
    reopened!.game,
    buildFacility({
      facility: replacementQuote.facility,
      financed: false,
      tileId: river.id,
      reviewKey: projectReview(reopened!.game, replacementQuote, false)
        .buildKey,
    }),
  );
  expect(
    regionalMapViews(replacement).find(({ tile }) => tile.id === river.id),
  ).toMatchObject({
    reserved: true,
    reservoirSite: true,
    operatingFacility: { hydroSiteId: dam.hydroSiteId, peakW: dam.peakW },
  });
  expect(
    parseSave(JSON.parse(JSON.stringify(serializeSave(replacement)))),
  ).not.toBeNull();
});

it("rejects invalid starting Hydro through initialization without silently dropping plants", () => {
  for (const facilities of [
    [{ name: "Coal", fuel: "Hydro" as const, peakW: 1000000 }],
    [{ name: "Hydro", peakW: 1e12 }],
    [{ name: "Hydro", peakW: 1000000, peakWh: 1000000 }],
    // Deliberately both a generator and storage, which the type system otherwise forbids
    [
      {
        fuel: "Hydro" as const,
        peakW: 1000000,
        peakWh: 1000000,
      } as unknown as ScenarioFacilityType,
    ],
  ]) {
    expect(() =>
      createGame({
        scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
        scenario: {
          ...DEFAULT_CUSTOM_SCENARIO,
          location: LOCATIONS.PIT,
          facilities,
        },
      }),
    ).toThrow("Hydro");
  }
  expect(() =>
    createGame({
      scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
      scenario: {
        ...DEFAULT_CUSTOM_SCENARIO,
        location: LOCATIONS.PIT,
        startingYear: 1880,
        facilities: [{ name: "Hydro", peakW: 1000000 }],
      },
    }),
  ).toThrow("unavailable");
});
it("keeps authored order and exact integer watts while reserving explicit starts first", () => {
  const s = createGame(options);
  const site = getHydroAvailability(s, 1000000).largest!;
  const game = createGame({
    scenarioId: DEFAULT_CUSTOM_SCENARIO.id,
    scenario: {
      ...DEFAULT_CUSTOM_SCENARIO,
      location: { ...LOCATIONS.PIT, resources: { hydro: false } },
      facilities: [
        { name: "Hydro", peakW: 1000001, label: "First dam" },
        { name: "Coal", peakW: 10000000 },
        {
          name: "Hydro",
          peakW: site.maxPeakW,
          hydroSiteId: site.id,
          label: "Big dam",
        },
      ],
    },
  });
  expect(game.facilities.map((f) => f.name)).toEqual([
    "First dam",
    "Coal",
    "Big dam",
  ]);
  expect(game.facilities.map((f) => f.id)).toEqual([1, 2, 3]);
  expect(game.facilities[0].peakW).toBe(1000001);
  expect(game.facilities[2].hydroSiteId).toBe(site.id);
  expect(game.commissionedHydroSiteIds).toHaveLength(2);
});

function wildfireHydro() {
  const game = createGame({
    scenarioId: 111,
    seed: 12345,
    difficulty: "Intern",
  });
  currentTick(game)!.cash = 1e12;
  return game;
}

it("buys the full Isabella route and keeps the land after cancellation and reload", () => {
  const game = wildfireHydro();
  const hydroSiteId = "isabella-hydro-project-us";
  const tileId = regionalMapViews(game).find(
    ({ tile }) => tile.hydroSiteId === hydroSiteId,
  )!.tile.id;
  const project = {
    name: "Hydro",
    fuel: "Hydro",
    peakW: 1e6,
    hydroSiteId,
  } as const;
  const site = projectSiteQuote(game, project, tileId);
  if (!site.facility) throw new Error("Missing dam");
  expect(site.connection?.purchases.length ?? 0).toBeGreaterThan(1);
  if (!site.connection) throw new Error("Missing route");
  const review = projectReview(game, site, true);
  const action = buildFacility({
    tileId,
    financed: true,
    facility: site.facility,
    connectionQuoteKey: site.connection.quoteKey,
    reviewKey: review.buildKey,
  });
  const short = cloneDeep(game);
  currentTick(short)!.cash = review.required - 1;
  expect(gameReducer(short, action)).toBe(short);
  const built = dispatch(game, action);
  expect(currentTick(built)!.cash).toBeCloseTo(
    currentTick(game)!.cash - review.required,
    2,
  );
  expect(built.regionalConnections).toEqual(
    site.connection.purchases.map((step) => ({
      ...step,
      minute: game.date.minute,
    })),
  );
  const dam = built.facilities.find((f) => f.tileId === tileId)!;
  const cancelled = dispatch(built, sellFacility(dam.id));
  expect(currentTick(cancelled)!.cash).toBeCloseTo(
    currentTick(game)!.cash - site.connection.price,
    2,
  );
  for (const state of [built, cancelled]) {
    const reopened = parseSave(
      JSON.parse(JSON.stringify(serializeSave(state))),
    )!.game;
    const views = regionalMapViews(reopened);
    for (const step of site.connection.purchases) {
      expect(views.find((v) => v.tile.id === step.tileId)).toMatchObject({
        owned: true,
        ownerKey: "you",
      });
    }
  }
});

it("keeps paid land through construction, cancellation and sale at all 15 LA dams", () => {
  shortConnections();
  const game = wildfireHydro();
  const { tileId, quoteKey } =
    regionalConnectionQuotes(game).get("frontier:3:-2")!;
  const connected = dispatch(game, acquireTile({ tileId, quoteKey }));
  expect(connected.regionalConnections).toHaveLength(1);
  const opening = regionalMapViews(connected);
  const dams = opening.filter(({ tile }) => tile.hydroSiteId);
  expect(dams).toHaveLength(15);
  const offers = regionalConnectionQuotes(connected, opening);
  for (const { tile } of dams) {
    const facility = {
      name: "Hydro",
      fuel: "Hydro",
      peakW: 1e6,
      hydroSiteId: tile.hydroSiteId,
    } as const;
    const built = dispatch(
      connected,
      buildFacility({ tileId: tile.id, facility, financed: false }),
    );
    const dam = built.facilities.find((f) => f.tileId === tile.id)!;
    expect(dam.hydroSiteId).toBe(tile.hydroSiteId);
    const route = offers.get(tile.id)!;
    const receipts = [
      ...connected.regionalConnections!,
      ...route.purchases.map((step) => ({
        ...step,
        minute: connected.date.minute,
      })),
    ];
    const check = (state: GameType) => {
      expect(state.regionalConnections).toEqual(receipts);
      const views = regionalMapViews(state);
      for (const receipt of receipts) {
        expect(views.find((v) => v.tile.id === receipt.tileId)).toMatchObject({
          owned: true,
          ownerKey: "you",
        });
      }
    };
    check(built);
    const cancelled = dispatch(cloneDeep(built), sellFacility(dam.id));
    check(cancelled);
    expect(
      getBuildFacilityQuote(cancelled, facility, undefined, tile.id),
    ).toMatchObject(facility);
    commission(built, dam);
    const reopened = parseSave(
      JSON.parse(JSON.stringify(serializeSave(built))),
    )!.game;
    expect(reopened.commissionedHydroSiteIds).toContain(tile.hydroSiteId);
    check(reopened);
    const sold = dispatch(reopened, sellFacility(dam.id));
    check(sold);
    expect(sold.retiredRegionalDams).toEqual([
      { tileId: tile.id, siteId: tile.hydroSiteId },
    ]);
    expect(
      getBuildFacilityQuote(sold, facility, undefined, tile.id),
    ).toMatchObject(facility);
  }
});

it("rejects impossible hydro ages, storage and turbine wear and resumes the same pool", () => {
  const game = cloneDeep(createGame({ scenarioId: 114, seed: 4242 }));
  tickState(game);
  const saved = JSON.parse(JSON.stringify(serializeSave(game)));
  const index = game.facilities.findIndex((f) => f.fuel === "Hydro");
  const resumed = parseSave(saved)!.game;
  expect(resumed.facilities[index].minuteOperational).toBeLessThan(0);
  for (const change of [
    { minuteOperational: { toString: null } },
    { minuteOperational: game.date.minute + TICK_MINUTES },
    { annualOutputDegradation: 0 },
    { reservoirWh: game.facilities[index].reservoirCapacityWh },
  ]) {
    const bad = cloneDeep(saved);
    Object.assign(bad.game.facilities[index], change);
    expect({ change, rejected: parseSave(bad) === null }).toEqual({
      change,
      rejected: true,
    });
  }
  tickState(game);
  tickState(resumed);
  expect(resumed.facilities[index]).toEqual(game.facilities[index]);
  expect(currentTick(resumed)!.hydroReservoirWh).toBe(
    currentTick(game)!.hydroReservoirWh,
  );
});
