import { isStorage } from "../Types";
import { preparePeerPlan } from "../engine/DispatchPlan";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { retrofitCost } from "../helpers/Retrofit";
import "../Store";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { LocalCoopSaveStore } from "../../electron/local-coop-storage.cjs";
import * as nativeCodec from "../../electron/coop-codec.cjs";
import cloneDeep from "lodash.clonedeep";
import { getSimLocation, loadSimData } from "../testing/SimData";
import { utilityLogoName } from "../data/UtilityLogos";
import { getHydroAvailability } from "../data/HydroSites";
import { getBuildFacilityQuote } from "../data/Facilities";
import { facilityConstructionReview } from "../helpers/FacilityConstructionReview";
import { currentTick } from "../helpers/GameSelectors";
import { selectProjection } from "../helpers/Projection";
import { regionalMapViews } from "../helpers/RegionalMap";
import { projectMapSites, projectSiteQuote } from "../helpers/ProjectBuild";
import {
  applyCommand,
  checkpointWorld,
  hydrateWorld,
  matchScenario,
  createWorld,
  pauseWorld,
  restoreWorld,
  savedMatchSpec,
  roomView,
  stepWorld,
  setWorldBlockers,
  worldBlockers,
} from "./World";
import type { Command, World } from "./Types";
import { corridorsForGame } from "../data/IntertieAccess";
import { parseSave, serializeSave } from "../SaveGame";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import {
  DIFFICULTY_IDS,
  TICKS_PER_MONTH,
  TICKS_PER_HOUR,
  GAME_TO_REAL_YEARS,
} from "../Constants";
import { validBrowseState } from "./Browse";
import { SAVE_SCHEMA_VERSION } from "../SaveSchema";

beforeAll(() => {
  loadSimData("SF");
});
function create(count = 4) {
  return createWorld(COOP_TEST_SPEC, coopSeats(count), "match", "epoch");
}
function command(world: World, player: number, action: Command) {
  return applyCommand(world, String(player), {
    matchId: world.matchId,
    epoch: world.epoch,
    sequence: (world.sequences[String(player)] || 0) + 1,
    command: action,
  });
}

test("reopens a shared dam built on an illustrative regional reservoir", () => {
  loadSimData("LA");
  const world = createWorld(
    { scenarioId: 111, difficulty: "Employee" },
    coopSeats(2),
    "hydro-resume",
    "first",
  );
  const tileId = "frontier:0:-4";
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility: { name: "Hydro", fuel: "Hydro", peakW: 1e6 },
        financed: true,
        tileId,
      },
    }),
  ).toBeUndefined();
  const dam = world.grids[0].facilities.find(
    (facility) => facility.tileId === tileId,
  );
  expect(dam).toMatchObject({ hydroSiteId: "isabella-hydro-project-us" });
  const reopened = hydrateWorld(checkpointWorld(world));
  expect(
    reopened.grids[0].facilities.find((facility) => facility.tileId === tileId),
  ).toEqual(dam);
});

test("selling a Hydro plant during legacy starting-grid setup leaves a resumable match", () => {
  loadSimData("LA");
  const seats = coopSeats(2);
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      buildStartingGrid: true,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        locationId: "LA",
        cash: 10e9,
      },
    },
    seats,
    "hydro-setup-sale",
    "first",
  );
  const [grid] = world.grids;
  const tileId = "frontier:0:-4";
  const facility = { name: "Hydro", fuel: "Hydro", peakW: 1e6 } as const;
  expect(grid.multiplayer?.buildingStartingGrid).toBe(true);
  const quote = getBuildFacilityQuote(grid, facility, undefined, tileId)!;
  expect(quote).toBeDefined();
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility,
        tileId,
        financed: false,
        reviewKey: facilityConstructionReview(grid, quote, false, tileId).key,
      },
    }),
  ).toBeUndefined();
  const dam = world.grids[0].facilities.find(
    (plant) => plant.tileId === tileId,
  )!;
  expect(dam).toMatchObject({
    yearsToBuildLeft: 0,
    hydroSiteId: expect.any(String),
  });
  expect(world.grids[0].commissionedHydroSiteIds).toContain(dam.hydroSiteId);
  expect(
    command(world, 0, {
      kind: "action",
      name: "sellFacility",
      payload: dam.id,
    }),
  ).toBeUndefined();
  for (const [index] of seats.entries())
    expect(command(world, index, { kind: "ready" })).toBeUndefined();
  const saved = hydrateWorld(checkpointWorld(world));
  expect(saved.grids[0].commissionedHydroSiteIds).not.toContain(
    dam.hydroSiteId,
  );
  expect(saved.grids[0].retiredRegionalDams).toBeUndefined();
});

function soldSharedDam(locationId: "SF" | "Detroit") {
  loadSimData(locationId);
  const project = { name: "Hydro", fuel: "Hydro", peakW: 1e6 } as const;
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        locationId,
        location: getSimLocation(locationId),
        facilities: [project],
      },
    },
    coopSeats(2),
    "legacy-resale",
    "first",
  );
  const [dam] = world.grids[0].facilities;
  expect(dam.hydroSiteId).toBe(
    locationId === "SF" ? "beardsley-us" : "hardy-us",
  );
  expect(
    command(world, 0, {
      kind: "action",
      name: "sellFacility",
      payload: dam.id,
    }),
  ).toBeUndefined();
  const grid = world.grids[0];
  const [receipt] = grid.retiredRegionalDams!;
  const offers = projectMapSites(grid, project, regionalMapViews(grid));
  expect(offers.get(receipt.tileId)?.facility.hydroSiteId).toBe(
    dam.hydroSiteId,
  );
  const fresh = { ...grid, retiredRegionalDams: undefined };
  const anonymous = [
    ...projectMapSites(fresh, project, regionalMapViews(fresh)).values(),
  ].find(({ tile, owned }) => owned && !tile.hydroSiteId)!;
  expect(
    getHydroAvailability(fresh, project.peakW, undefined, anonymous.tile.id)
      .selected?.id,
  ).toBe(dam.hydroSiteId);
  return { project, world, dam, grid, receipt, offers };
}

test("anonymous shared reservoirs in Detroit exclude a dam sold on another tile", () => {
  // Detroit's only dam is pinned, so only the original reservoir is usable.
  const { offers, receipt } = soldSharedDam("Detroit");
  expect([...offers.keys()]).toEqual([receipt.tileId]);
});

test("anonymous shared reservoirs in SF exclude a dam sold on another tile", () => {
  const { project, world, dam, grid, receipt, offers } = soldSharedDam("SF");
  const { tile, facility } = [...offers.values()].find(
    ({ tile, owned }) => owned && !tile.hydroSiteId,
  )!;
  expect(getHydroAvailability(grid, project.peakW).selected?.id).toBe(
    dam.hydroSiteId,
  );
  expect(projectSiteQuote(grid, project, tile.id).facility).toEqual(facility);
  const site = getHydroAvailability(
    grid,
    project.peakW,
    undefined,
    tile.id,
  ).selected!;
  expect(site.id).not.toBe(dam.hydroSiteId);
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility: project,
        financed: true,
        tileId: tile.id,
        reviewKey: facilityConstructionReview(grid, facility, true, tile.id)
          .key,
      },
    }),
  ).toBeUndefined();
  const restored = hydrateWorld(checkpointWorld(world)).grids[0];
  expect(restored.facilities).toContainEqual(
    expect.objectContaining({
      tileId: tile.id,
      hydroSiteId: site.id,
    }),
  );
  expect(restored.retiredRegionalDams).toEqual([receipt]);
});

test("the Hydro catalogue still offers the only reservoir large enough after sale", () => {
  const peakW = 400e6;
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        facilities: [{ name: "Hydro", fuel: "Hydro", peakW }],
      },
    },
    coopSeats(2),
    "legacy-catalogue",
    "first",
  );
  const [dam] = world.grids[0].facilities;
  expect(
    command(world, 0, {
      kind: "action",
      name: "sellFacility",
      payload: dam.id,
    }),
  ).toBeUndefined();
  const grid = world.grids[0];
  const [{ tileId }] = grid.retiredRegionalDams!;
  expect(
    getHydroAvailability(grid, peakW, undefined, tileId).selected?.id,
  ).toBe("edward-c-hyatt-us");
  expect(getHydroAvailability(grid, peakW).selected?.id).toBe(
    "edward-c-hyatt-us",
  );
});

test("rebuilds a sold dam at its original legacy co-op reservoir", () => {
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        facilities: [
          { name: "Hydro", fuel: "Hydro", peakW: 45e6 },
          { name: "Hydro", fuel: "Hydro", peakW: 75e6 },
        ],
      },
    },
    coopSeats(2),
    "legacy-resale",
    "first",
  );
  const before = world.grids[0];
  const [small, dam] = before.facilities;
  const views = regionalMapViews(before);
  const tileFor = (id: number) =>
    views.find(({ operatingFacility }) => operatingFacility?.id === id)!.tile;
  const site = tileFor(dam.id);
  expect(dam.tileId).toBeUndefined();
  for (const { id } of [small, dam])
    expect(
      command(world, 0, {
        kind: "action",
        name: "sellFacility",
        payload: id,
      }),
    ).toBeUndefined();
  const replacement = {
    name: "Hydro",
    fuel: "Hydro",
    peakW: dam.peakW,
  } as const;
  const grid = world.grids[0];
  const offers = projectMapSites(grid, replacement, regionalMapViews(grid));
  expect(offers.has(tileFor(small.id).id)).toBe(false);
  const other = Array.from(offers.values()).find(
    ({ tile }) => !tile.hydroSiteId,
  )!;
  const alternateSite = getHydroAvailability(
    grid,
    dam.peakW,
    undefined,
    other.tile.id,
  ).selected!.id;
  expect([dam.hydroSiteId, small.hydroSiteId]).not.toContain(alternateSite);
  const alternate = hydrateWorld(checkpointWorld(world));
  expect(
    command(alternate, 0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility: replacement,
        financed: true,
        tileId: other.tile.id,
        reviewKey: facilityConstructionReview(
          grid,
          other.facility,
          true,
          other.tile.id,
        ).key,
      },
    }),
  ).toBeUndefined();
  expect(
    hydrateWorld(checkpointWorld(alternate)).grids[0].facilities[0].hydroSiteId,
  ).toBe(alternateSite);
  const quote = offers.get(site.id)!.facility;
  expect(quote).toMatchObject({
    hydroSiteId: dam.hydroSiteId,
    peakW: dam.peakW,
  });
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility: { ...replacement, hydroSiteId: quote.hydroSiteId },
        financed: true,
        tileId: site.id,
        reviewKey: facilityConstructionReview(grid, quote, true, site.id).key,
      },
    }),
  ).toBeUndefined();
  expect(
    hydrateWorld(checkpointWorld(world)).grids[0].facilities,
  ).toContainEqual(
    expect.objectContaining({
      hydroSiteId: dam.hydroSiteId,
      peakW: dam.peakW,
      tileId: site.id,
    }),
  );
});

test.each(["new", "restored"])(
  "%s campaigns start with every player's speed paused",
  (state) => {
    let world = create(2);
    if (state === "restored") {
      command(world, 0, { kind: "speed", speed: "ULTRA" });
      command(world, 1, { kind: "speed", speed: "SLOW" });
      world = restoreWorld(checkpointWorld(world), "resumed");
    }
    expect(world.selectedSpeeds).toEqual({ 0: "PAUSED", 1: "PAUSED" });
    expect(roomView(world, "0").game!.multiplayer!.clock!.selectedSpeed).toBe(
      "PAUSED",
    );
    expect(world.speed).toBe("PAUSED");
    command(world, 0, { kind: "speed", speed: "NORMAL" });
    expect(world.speed).toBe("PAUSED");
    command(world, 1, { kind: "speed", speed: "SLOW" });
    expect(world.speed).toBe("SLOW");
  },
);

test("co-op logos are unique across viewpoints and follow saved companies to new players", () => {
  const seats = coopSeats(3);
  seats[1].utilityLogo = "sunburst";
  seats[1].utilityColor = "Blue";
  const world = createWorld(COOP_TEST_SPEC, seats, "logo-match", "epoch");
  const logos = roomView(world, "0").game!.multiplayer!.utilityLogos!;
  expect(roomView(world, "0").game!.multiplayer!.utilityColors).toEqual({
    "0": "Teal",
    "1": "Blue",
    "2": "Rose",
  });
  expect(logos["1"]).toBe("sunburst");
  expect(roomView(world, "0").game!.multiplayer!.peers).toContainEqual(
    expect.objectContaining({
      id: "1",
      name: "Sunburst",
      corridor: expect.objectContaining({ name: "Sunburst" }),
    }),
  );
  expect(roomView(world, "0").game!.multiplayer!.clock?.players).toContainEqual(
    expect.objectContaining({ id: "1", name: "Sunburst" }),
  );
  expect(new Set(Object.values(logos)).size).toBe(3);
  expect(checkpointWorld(world).seats).toEqual(seats);
  expect(roomView(world, "0").grids.map(({ seat }) => seat.name)).toEqual(
    Object.values(logos).map(utilityLogoName),
  );
  expect(roomView(world, "1").game!.multiplayer!.utilityLogos).toEqual(logos);
  const restored = restoreWorld(checkpointWorld(world), "claimed", [
    { id: "4", name: "First" },
    { id: "5", name: "Second" },
    { id: "6", name: "Third" },
  ]);
  expect(checkpointWorld(restored).seats.map(({ name }) => name)).toEqual([
    "First",
    "Second",
    "Third",
  ]);
  expect(roomView(restored, "5").game!.multiplayer!.utilityColors).toEqual({
    "4": "Teal",
    "5": "Blue",
    "6": "Rose",
  });
  expect(roomView(restored, "5").game!.multiplayer!.utilityLogos).toEqual({
    4: logos["0"],
    5: logos["1"],
    6: logos["2"],
  });
  expect(roomView(restored, "4").game!.multiplayer!.peers).toContainEqual(
    expect.objectContaining({ id: "5", name: "Sunburst" }),
  );
  seats[2].utilityLogo = "sunburst";
  expect(() =>
    createWorld(COOP_TEST_SPEC, seats, "duplicate", "epoch"),
  ).toThrow("Each company needs a different logo");
});

test("native couch storage reopens a world with chosen and random company marks", async () => {
  const directory = mkdtempSync(join(tmpdir(), "electrify-couch-"));
  try {
    const seats = [
      { id: "local-p1", name: "First", utilityLogo: "sunburst" as const },
      { id: "local-p2", name: "Second" },
    ];
    const world = createWorld(COOP_TEST_SPEC, seats, "logo-match", "epoch");
    const open = () =>
      new LocalCoopSaveStore(directory, "offline", nativeCodec);
    const saved = await open().save(checkpointWorld(world));
    const restored = restoreWorld(await open().select(saved.id), "resumed");
    expect(restored.seats).toEqual(seats);
    const names = (match: World) =>
      roomView(match, seats[0].id).grids.map(({ seat }) => seat.name);
    expect(names(restored)[0]).toBe("Sunburst");
    expect(names(restored)).toEqual(names(world));
    expect(restored.grids.map((grid) => grid.date)).toEqual(
      world.grids.map((grid) => grid.date),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("resuming hands saved companies to the players who claimed them", () => {
  const world = create(3);
  world.outcomes["2"] = {
    outcome: "bankrupt",
    title: "Bankrupt",
    month: 3,
  };
  const restored = restoreWorld(checkpointWorld(world), "claimed", [
    { id: "1", name: "Grace" },
    { id: "9", name: "Hedy" },
    { id: "0", name: "Player 2" },
  ]);
  expect(restored.seats.map((s) => s.id)).toEqual(["1", "9", "0"]);
  expect(restored.grids.map((g) => g.multiplayer!.seat)).toEqual([
    "1",
    "9",
    "0",
  ]);
  expect(Object.keys(restored.outcomes)).toEqual(["0"]);
  expect(restored.edges[0]).toMatchObject({ a: "1", b: "9" });
  const [first, second] = roomView(world, "0").grids.map(
    ({ seat }) => seat.name,
  );
  const peers = restored.grids[0].multiplayer!.peers!;
  expect(peers.map((p) => [p.id, p.name, p.corridor.adjacentMarketId])).toEqual(
    [
      ["9", "Hedy", "9"],
      ["0", "Player 2", "0"],
    ],
  );
  expect(restored.grids[0].transmission!.lines.map((l) => l.name)).toEqual([
    "Hedy",
    "Player 2",
  ]);
  expect(roomView(restored, "9").game!.multiplayer!.clock!.players).toEqual([
    expect.objectContaining({ id: "1", name: first }),
    expect.objectContaining({ id: "9", name: second }),
  ]);
  // The handed-over roster is a valid save of its own.
  expect(
    restoreWorld(checkpointWorld(restored), "again").seats.map((s) => s.name),
  ).toEqual(["Grace", "Hedy", "Player 2"]);
  expect(() =>
    restoreWorld(checkpointWorld(world), "duplicate", [
      { id: "1", name: "Grace" },
      { id: "1", name: "Grace" },
      { id: "2", name: "Player 2" },
    ]),
  ).toThrow(/one player/);
});

test("running speed choices consent to a safety resume atomically, including reselecting the same speed", () => {
  const world = create(3);
  expect(command(world, 0, { kind: "speed", speed: "NORMAL" })).toBeUndefined();
  expect(world.ready).toEqual(["0"]);
  expect(world.speed).toBe("PAUSED");
  command(world, 1, { kind: "speed", speed: "ULTRA" });
  command(world, 2, { kind: "speed", speed: "PAUSED" });
  expect(world.ready).toEqual(["0", "1"]);
  expect(world.readyRequired).toBe(true);
  command(world, 2, { kind: "speed", speed: "SLOW" });
  expect(world.readyRequired).toBe(false);
  expect(world.speed).toBe("SLOW");
  expect(world.selectedSpeeds).toEqual({ 0: "NORMAL", 1: "ULTRA", 2: "SLOW" });
  pauseWorld(world, "Player reconnected");
  command(world, 0, { kind: "speed", speed: "NORMAL" });
  command(world, 1, { kind: "speed", speed: "ULTRA" });
  command(world, 2, { kind: "activity", reason: "Reading settings" });
  command(world, 2, { kind: "speed", speed: "SLOW" });
  expect(world.readyRequired).toBe(false);
  expect(world.speed).toBe("PAUSED");
  command(world, 2, { kind: "activity", reason: null });
  expect(world.speed).toBe("SLOW");
});

test("paused readiness is a clock presentation reason, never a reported local activity", () => {
  const world = create(2);
  let view = roomView(world, "0");
  expect(
    view.game!.multiplayer!.clock!.players.map((p) => p.pauseReason),
  ).toEqual(["Paused", "Paused"]);
  expect(view.grids.map((g) => g.pauseReason)).toEqual([undefined, undefined]);
  expect(world.activities).toEqual({});
  command(world, 0, { kind: "speed", speed: "NORMAL" });
  command(world, 1, { kind: "activity", reason: "Building power plants" });
  view = roomView(world, "0");
  expect(
    view.game!.multiplayer!.clock!.players.map((p) => p.pauseReason),
  ).toEqual([undefined, "Building power plants"]);
  expect(view.grids[1].pauseReason).toBe("Building power plants");
});

test("speed readiness cannot bypass a disconnected player or the campaign end", () => {
  const world = create(2);
  const envelope = {
    matchId: world.matchId,
    epoch: world.epoch,
    sequence: 1,
    command: { kind: "speed" as const, speed: "ULTRA" as const },
  };
  expect(applyCommand(world, "0", envelope, false)).toMatch(/reconnect/);
  expect(world.ready).toEqual([]);
  expect(world.selectedSpeeds["0"]).toBe("PAUSED");
  expect(world.speed).toBe("PAUSED");
  world.seats.forEach((seat) => {
    world.outcomes[seat.id] = {
      outcome: "completed",
      title: "Done",
      month: 60,
    };
  });
  expect(applyCommand(world, "0", { ...envelope, sequence: 2 }, true)).toMatch(
    /complete/,
  );
  expect(world.readyRequired).toBe(true);
  expect(world.ready).toEqual([]);
});
test.each([2, 3, 4])(
  "%i real grids share a clock and always have a complete graph including islands",
  (count) => {
    const world = create(count);
    expect(world.edges).toHaveLength((count * (count - 1)) / 2);
    world.grids.forEach((game, index) => {
      const others = world.seats.filter((_seat, i) => i !== index);
      expect(
        corridorsForGame(game)
          .map((c) => c.name)
          .sort(),
      ).toEqual(others.map((s) => s.name).sort());
      expect(game.transmission!.lines).toHaveLength(count - 1);
      expect(
        game.transmission!.lines.every(
          (line) =>
            line.corridorId.startsWith("peer:") &&
            line.yearsToBuildLeft === 0 &&
            line.loanAmountLeft === 0,
        ),
      ).toBe(true);
      expect(game.transmission!.lines.map((line) => line.name).sort()).toEqual(
        others.map((s) => s.name).sort(),
      );
      expect(parseSave(serializeSave(game))).toBeNull();
    });
    world.grids.forEach((g) =>
      expect(g.facilities.map((f) => f.name)).toContain("Natural Gas CC"),
    );
    for (let i = 0; i < count; i++)
      expect(command(world, i, { kind: "ready" })).toBeUndefined();
    for (let tick = 0; tick < 200; tick++) stepWorld(world);
    expect(new Set(world.grids.map((g) => g.date.minute)).size).toBe(1);
    expect(world.grids[0].date.monthsElapsed).toBeGreaterThan(0);
    world.grids.forEach((g) =>
      expect(Number.isFinite(currentTick(g)!.cash)).toBe(true),
    );
    const minute = world.grids[0].date.minute;
    command(world, 1, { kind: "pause" });
    stepWorld(world);
    expect(world.grids.every((g) => g.date.minute === minute)).toBe(true);
    const view = roomView(world, "1");
    expect(view.game?.transmission?.lines).toHaveLength(count - 1);
    view.game?.multiplayer?.peers?.forEach((peer) => {
      expect(peer.ratingW).toBe(
        world.edges.find((edge) => `peer:${edge.id}` === peer.corridor.id)!
          .ratingW,
      );
    });
  },
);
test("paused commands apply immediately and duplicate financed purchases never charge twice", () => {
  const world = create(2),
    before = currentTick(world.grids[0])!.cash;
  const envelope = {
    matchId: "match",
    epoch: "epoch",
    sequence: 1,
    command: {
      kind: "action" as const,
      name: "buildFacility",
      payload: { facility: { name: "Wind", peakW: 50e6 }, financed: true },
    },
  };
  expect(applyCommand(world, "0", envelope)).toBeUndefined();
  const after = currentTick(world.grids[0])!.cash;
  expect(after).toBeLessThan(before);
  expect(world.grids[0].date.minute).toBe(0);
  expect(applyCommand(world, "0", envelope)).toBeUndefined();
  expect(currentTick(world.grids[0])!.cash).toBe(after);
  expect(
    world.grids[0].facilities.filter((f) => f.name === "Wind"),
  ).toHaveLength(2);
  expect(
    applyCommand(world, "0", { ...envelope, epoch: "old", sequence: 2 }),
  ).toMatch(/another session/);
  expect(applyCommand(world, "outsider", envelope)).toMatch(/another session/);
});
test("commands leave no reducer-frozen objects in the grid the clock mutates", () => {
  const world = create(2);
  command(world, 0, {
    kind: "action" as const,
    name: "buildFacility",
    payload: { facility: { name: "Wind", peakW: 50e6 }, financed: true },
  });
  command(world, 0, { kind: "rate", value: 0.1 });
  const frozen: string[] = [];
  const visit = (value: unknown, path: string) => {
    if (!value || typeof value !== "object") return;
    if (Object.isFrozen(value)) frozen.push(path);
    else Object.entries(value).forEach(([k, v]) => visit(v, `${path}.${k}`));
  };
  visit(world.grids[0], "grid");
  expect(frozen).toEqual([]);
});
function tradingWorld() {
  const world = create(2);
  const receiver = world.grids[1];
  for (const plant of [...receiver.facilities])
    command(world, 1, {
      kind: "action",
      name: "togglePauseFacility",
      payload: plant.id,
    });
  command(world, 0, { kind: "ready" });
  command(world, 1, { kind: "ready" });
  return world;
}

test("live and durable checkpoints settle the same peer trades across month close", () => {
  const world = tradingWorld();
  for (let i = 0; i < TICKS_PER_MONTH - 2; i++) stepWorld(world);
  const saved = nativeCodec.parse(
    nativeCodec.stringify(checkpointWorld(world)),
  );
  const live = hydrateWorld(saved);
  const resumed = restoreWorld(saved, "new-epoch");
  resumed.seats.forEach((_seat, i) => command(resumed, i, { kind: "ready" }));

  const historyLength = world.grids[0].monthlyHistory.length;
  const advance = () => {
    stepWorld(world);
    for (const copy of [live, resumed]) {
      stepWorld(copy);
      expect(copy.edges).toEqual(world.edges);
      expect(copy.grids.map(currentTick)).toEqual(world.grids.map(currentTick));
    }
  };
  advance();
  // The final frame is replaced at close. Only the earlier settlements carry over.
  const before = world.grids.map((g) =>
    g.timeline
      .slice(0, -1)
      .reduce((sum, t) => sum + t.expensesImports + t.revenueExports, 0),
  );
  advance();
  const payment =
    (world.edges[0].flowW / 1e6 / TICKS_PER_HOUR) *
    GAME_TO_REAL_YEARS *
    world.pricePerMWh;
  expect(payment).toBeGreaterThan(0);
  expect(
    world.grids[0].monthlyHistory[0].revenueExports! - before[0],
  ).toBeCloseTo(payment, 3);
  expect(
    world.grids[1].monthlyHistory[0].expensesImports! - before[1],
  ).toBeCloseTo(payment, 3);
  advance();
  advance();
  expect(world.grids[0].monthlyHistory).toHaveLength(historyLength + 1);
  expect(currentTick(world.grids[1])!.expensesImports).toBeGreaterThan(0);
  for (const copy of [live, resumed]) {
    expect(copy.grids.map((g) => g.monthlyHistory)).toEqual(
      world.grids.map((g) => g.monthlyHistory),
    );
  }
});

test("running gas supplies a neighbor's shortage and settles both energy and money once", () => {
  const world = tradingWorld();
  stepWorld(world);
  const sent = world.edges[0].flowW;
  expect(sent).toBeGreaterThan(0);
  expect(currentTick(world.grids[0])!.exportedW).toBeCloseTo(sent, 3);
  expect(currentTick(world.grids[1])!.importedW).toBeCloseTo(sent, 3);
  expect(currentTick(world.grids[0])!.revenueExports).toBeCloseTo(
    currentTick(world.grids[1])!.expensesImports,
    3,
  );
  expect(currentTick(world.grids[1])!.importedKgco2e).toBeGreaterThan(0);
  command(world, 0, { kind: "pause" });
  const recorded = { ...currentTick(world.grids[1])! };
  command(world, 1, {
    kind: "action" as const,
    name: "buildFacility",
    payload: { facility: { name: "Wind", peakW: 50e6 }, financed: true },
  });
  expect(currentTick(world.grids[1])!.supplyW).toBe(recorded.supplyW);
  expect(currentTick(world.grids[1])!.expensesImports).toBe(
    recorded.expensesImports,
  );
  const receiver = world.grids[1];
  const projection = selectProjection(receiver, currentTick(receiver)!);
  expect(projection.financeProjected[0].expensesImports).toBeCloseTo(
    recorded.expensesImports,
    3,
  );
});
test("the host rejects stale tile-less loan terms and settles a freshly reviewed order", () => {
  const world = create(2);
  const game = world.grids[0];
  const facility = { name: "Wind", peakW: 20e6 };
  const quote = getBuildFacilityQuote(game, facility)!;
  const order = (reviewKey: string) =>
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: { facility, financed: true, reviewKey },
    });
  const old = facilityConstructionReview(game, quote, true);
  game.interestRate += 0.01;
  const current = facilityConstructionReview(game, quote, true);
  const cash = currentTick(game)!.cash;
  expect(order(old.key)).toMatch(/terms changed/i);
  expect(currentTick(world.grids[0])!.cash).toBe(cash);
  expect(world.grids[0].facilities).toHaveLength(game.facilities.length);
  expect(order(current.key)).toBeUndefined();
  expect(currentTick(world.grids[0])!.cash).toBe(
    cash - current.terms.amountDue,
  );
  const built = world.grids[0].facilities.find(
    (f) => !game.facilities.some((previous) => previous.id === f.id),
  );
  expect(built).toMatchObject({
    buildCost: quote.buildCost,
    interestRate: current.interestRate,
    loanMonthlyPayment: current.terms.monthlyPayment,
  });
});

test("the normal catalog supports storage and host prices override forged client quotes", () => {
  const world = create(2);
  const before = currentTick(world.grids[0])!.cash;
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility: {
          name: "Wind",
          peakW: 50e6,
          buildCost: 0,
          annualOperatingCost: 0,
        },
        financed: false,
      },
    }),
  ).toBeUndefined();
  expect(currentTick(world.grids[0])!.cash).toBeLessThan(before);
  expect(world.grids[0].facilities.at(-1)!.buildCost).toBeGreaterThan(0);
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: { facility: { name: "Battery", peakWh: 50e6 }, financed: true },
    }),
  ).toBeUndefined();
  expect(world.grids[0].facilities.at(-1)!.peakWh).toBe(50e6);
  expect(
    command(world, 0, {
      kind: "action",
      name: "setBuyingRule",
      payload: "NONE",
    }),
  ).toBeUndefined();
  expect(world.grids[0].transmission!.buyingRule).toBe("NONE");
  expect(
    command(world, 0, {
      kind: "action",
      name: "delta",
      payload: { cash: 1e12 },
    }),
  ).toMatch(/unavailable/);
  expect(
    command(world, 0, { kind: "action", name: "buildFacility", payload: null }),
  ).toMatch(/unavailable/);
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility: {
          name: "Wind",
          peakW: 50e6,
          resilience: { designMinTempC: -1e9 },
        },
        financed: true,
      },
    }),
  ).toMatch(/valid facility options/);
});

test("multiplayer saves reject changed peer routes and duplicate connections", () => {
  const world = create(3);
  const badRoute = checkpointWorld(world);
  badRoute.grids[0].multiplayer!.peers![0].corridor.buildCost = 0;
  expect(() => restoreWorld(badRoute, "bad")).toThrow(
    /invalid grids or connections/,
  );
  const duplicate = checkpointWorld(world);
  duplicate.grids[0].transmission!.lines[1] = {
    ...duplicate.grids[0].transmission!.lines[0],
  };
  expect(() => restoreWorld(duplicate, "bad")).toThrow(
    /invalid grids or connections/,
  );
  const badEdge = checkpointWorld(create(3));
  badEdge.edges[0].id = "unrelated-route";
  expect(() => restoreWorld(badEdge, "bad")).toThrow(
    /invalid grids or connections/,
  );
});
test("resume restores the entire match and drops prior-session purchase IDs", () => {
  const world = create(3);
  command(world, 0, {
    kind: "action" as const,
    name: "buildFacility",
    payload: { facility: { name: "Wind", peakW: 50e6 }, financed: true },
  });
  const { stringify, parse } = require("../../electron/steam-multiplayer.cjs");
  const restored = restoreWorld(
    parse(stringify(checkpointWorld(world))),
    "new-epoch",
  );
  expect(restored.paused).toBe(true);
  expect(restored.sequences).toEqual({});
  expect(restored.grids.map((g) => g.facilities)).toEqual(
    world.grids.map((g) => g.facilities),
  );
  expect(
    applyCommand(restored, "0", {
      matchId: "match",
      epoch: "epoch",
      sequence: 2,
      command: {
        kind: "action" as const,
        name: "buildFacility",
        payload: { facility: { name: "Wind", peakW: 50e6 }, financed: true },
      },
    }),
  ).toMatch(/another session/);
  expect(() =>
    restoreWorld({ ...world, grids: world.grids.slice(1) }, "new"),
  ).toThrow(/incomplete/);
  expect(() =>
    restoreWorld({ ...checkpointWorld(world), rules: "other-build" }, "new"),
  ).toThrow(/unsupported format/);
  const before = world.grids[0].date.minute;
  world.seats.forEach((_seat, i) => {
    command(world, i, { kind: "ready" });
    command(restored, i, { kind: "ready" });
  });
  for (let i = 0; i < 100; i++) {
    stepWorld(world);
    stepWorld(restored);
  }
  expect(restored.grids[0].date.minute).toBeGreaterThan(before);
  expect(restored.grids.map((g) => currentTick(g)?.cash)).toEqual(
    world.grids.map((g) => currentTick(g)?.cash),
  );
});

test("live hydration preserves session state and dispatch plans without resume resets", () => {
  const world = create(2);
  command(world, 0, { kind: "speed", speed: "ULTRA" });
  command(world, 1, { kind: "speed", speed: "FAST" });
  for (let i = 0; i < 10; i++) stepWorld(world);
  command(world, 0, { kind: "activity", reason: "Reading settings" });
  pauseWorld(world, "Synchronizing Player 1");
  command(world, 0, { kind: "ready" });
  const { stringify, parse } = require("../../electron/coop-codec.cjs");
  const saved = parse(stringify(checkpointWorld(world)));
  const before = stringify(saved);
  const hydrated = hydrateWorld(saved);
  expect(hydrated).not.toBe(saved);
  expect(stringify(checkpointWorld(hydrated))).toBe(before);
  expect(hydrated).toMatchObject({
    epoch: "epoch",
    activities: { 0: "Reading settings" },
    selectedSpeeds: { 0: "ULTRA", 1: "FAST" },
    ready: ["0"],
    readyRequired: true,
    sequences: world.sequences,
    receipts: saved.receipts,
  });
  expect(stringify(saved)).toBe(before);
  hydrated.grids[0].dollarsPerkWh += 0.01;
  expect(saved.grids[0].dollarsPerkWh).toBe(world.grids[0].dollarsPerkWh);
  expect(() =>
    hydrateWorld({ ...saved, receipts: { outsider: { sequence: 1 } } }),
  ).toThrow(/invalid command receipts/);
  const noCommitments = { ...saved };
  delete noCommitments.commitments;
  expect(() => hydrateWorld(noCommitments)).toThrow(/dispatch plans/);
  expect(stringify(saved)).toBe(before);
});

test("world blockers are detached live state and resume still discards them", () => {
  const world = create(2);
  command(world, 0, { kind: "speed", speed: "NORMAL" });
  command(world, 1, { kind: "speed", speed: "NORMAL" });
  const reasons = ["Waiting for Player 1 to catch up"];
  setWorldBlockers(world, reasons);
  reasons.push("Unrelated");
  expect(worldBlockers(world)).toEqual(["Waiting for Player 1 to catch up"]);
  expect(world.paused).toBe(true);
  const exposed = worldBlockers(world);
  exposed.length = 0;
  expect(worldBlockers(world)).toHaveLength(1);
  const restored = restoreWorld(checkpointWorld(world), "new");
  expect(worldBlockers(restored)).toEqual([]);
  expect(restored.readyRequired).toBe(true);
});

test("future and unsupported shared schemas are rejected without mutating the checkpoint", () => {
  const saved = checkpointWorld(create(2));
  for (const bad of [
    {
      ...saved,
      gameSchema: 30,
      rules:
        "coop-2-39f519a24b392d1e5797644a6590744f142e054e3ddd2c63b12fb9b0e1fbe3b7",
    },
    { ...saved, schema: 99 },
    { ...saved, gameSchema: 99 },
    { ...saved, schema: 1 },
    { ...saved, schema: 2 },
    { ...saved, gameSchema: SAVE_SCHEMA_VERSION - 1 },
    { ...saved, gameSchema: undefined },
    { ...saved, rules: "previous-release" },
  ]) {
    const original = JSON.stringify(bad);
    expect(() => savedMatchSpec(bad)).toThrow(/unsupported format/);
    expect(() => restoreWorld(bad, "new")).toThrow(/preserved/);
    expect(JSON.stringify(bad)).toBe(original);
  }
});
test("rejected commands retain their receipt when the same ID is retried", () => {
  const world = create(2);
  const envelope = {
    matchId: "match",
    epoch: "epoch",
    sequence: 1,
    command: {
      kind: "action" as const,
      name: "buildFacility",
      payload: {
        facility: { name: "Invented plant", peakW: 50e6 },
        financed: true,
      },
    },
  };
  const error = applyCommand(world, "0", envelope);
  expect(error).toMatch(/unavailable/);
  expect(applyCommand(world, "0", envelope)).toBe(error);
  expect(roomView(world, "0").receipt).toEqual({ sequence: 1, error });
});
test("a readiness command arriving during a disconnect is rejected and acknowledged", () => {
  const world = create(2);
  expect(
    applyCommand(
      world,
      "0",
      {
        matchId: "match",
        epoch: "epoch",
        sequence: 1,
        command: { kind: "ready" },
      },
      false,
    ),
  ).toMatch(/reconnect/);
  expect(world.ready).toEqual([]);
  expect(roomView(world, "0").receipt?.sequence).toBe(1);
  expect(command(world, 0, { kind: "ready" })).toBeUndefined();
});

test("identical companies trade once one of them runs short", () => {
  const world = create(4);
  const gas = world.grids[0].facilities.find((f) => f.fuel === "Natural Gas")!;
  expect(
    command(world, 0, {
      kind: "action",
      name: "togglePauseFacility",
      payload: gas.id,
    }),
  ).toBeUndefined();
  world.seats.forEach((_seat, i) => command(world, i, { kind: "ready" }));
  let traded = false;
  for (let tick = 0; tick < 1152; tick++) {
    stepWorld(world);
    traded ||= world.edges.some((e) => Math.abs(e.flowW) > 1);
  }
  expect(traded).toBe(true);
});

test("the slowest player's selection sets the shared speed without changing anyone else's controls", () => {
  const world = create(3);
  world.seats.forEach((_s, i) => command(world, i, { kind: "ready" }));
  command(world, 0, { kind: "speed", speed: "ULTRA" });
  command(world, 1, { kind: "speed", speed: "NORMAL" });
  command(world, 2, { kind: "speed", speed: "SLOW" });
  expect(world.speed).toBe("SLOW");
  expect(roomView(world, "0").grids.map((g) => g.selectedSpeed)).toEqual([
    "ULTRA",
    "NORMAL",
    "SLOW",
  ]);
  command(world, 2, { kind: "speed", speed: "FAST" });
  expect(world.speed).toBe("NORMAL");
  command(world, 1, { kind: "speed", speed: "ULTRA" });
  expect(world.speed).toBe("FAST");
  command(world, 2, { kind: "speed", speed: "ULTRA" });
  expect(world.speed).toBe("ULTRA");
  command(world, 1, { kind: "speed", speed: "PAUSED" });
  const minute = world.grids[0].date.minute;
  stepWorld(world);
  expect(world.grids.every((g) => g.date.minute === minute)).toBe(true);
  expect(world.readyRequired).toBe(false);
  command(world, 0, { kind: "ready" });
  command(world, 2, { kind: "speed", speed: "SLOW" });
  expect(world.speed).toBe("PAUSED");
  command(world, 1, { kind: "speed", speed: "ULTRA" });
  expect(world.speed).toBe("SLOW");
});

test("menus and notifications pause every grid and only resume when every player is unblocked", () => {
  const world = create(3);
  world.seats.forEach((_s, i) => command(world, i, { kind: "ready" }));
  command(world, 0, { kind: "speed", speed: "ULTRA" });
  command(world, 1, { kind: "activity", reason: "Building power plants" });
  command(world, 2, { kind: "activity", reason: "Reading notification" });
  expect(world.speed).toBe("PAUSED");
  expect(roomView(world, "0").grids[1]).toMatchObject({
    selectedSpeed: "NORMAL",
    pauseReason: "Building power plants",
  });
  const minute = world.grids[0].date.minute;
  stepWorld(world);
  expect(world.grids.every((g) => g.date.minute === minute)).toBe(true);
  command(world, 1, { kind: "activity", reason: null });
  expect(world.speed).toBe("PAUSED");
  expect(world.reason).toContain("Reading notification");
  command(world, 2, { kind: "activity", reason: null });
  expect(world.speed).toBe("NORMAL");
  expect(world.selectedSpeeds["0"]).toBe("ULTRA");
  stepWorld(world);
  expect(world.grids.every((g) => g.date.minute > minute)).toBe(true);
  command(world, 1, { kind: "pause" });
  command(world, 1, { kind: "activity", reason: "Building power plants" });
  command(world, 1, { kind: "activity", reason: null });
  expect(world.speed).toBe("PAUSED");
});

test("safety stops require every player's running-speed consent and menu changes cannot consent", () => {
  const world = create(2);
  command(world, 0, { kind: "speed", speed: "ULTRA" });
  command(world, 1, { kind: "speed", speed: "ULTRA" });
  expect(world.speed).toBe("ULTRA");
  pauseWorld(world, "Player disconnected");
  command(world, 0, { kind: "speed", speed: "SLOW" });
  command(world, 1, { kind: "activity", reason: null });
  expect(world.speed).toBe("PAUSED");
  expect(world.reason).toBe("Player disconnected");
  command(world, 0, { kind: "ready" });
  expect(world.speed).toBe("PAUSED");
  command(world, 1, { kind: "ready" });
  expect(world.speed).toBe("SLOW");
});

test("invalid speeds and activity payloads cannot corrupt the shared clock", () => {
  const world = create(2);
  for (const action of [
    { kind: "speed", speed: "INVALID" },
    { kind: "speed", speed: "toString" },
    { kind: "activity", reason: 123 },
    { kind: "activity", reason: " " },
    { kind: "activity", reason: "x".repeat(121) },
  ])
    expect(command(world, 0, action as Command)).toMatch(/valid/i);
  expect(world.selectedSpeeds["0"]).toBe("PAUSED");
  expect(world.activities).toEqual({});
});

test("saved matches reset individual speeds and clear stale menus on restore", () => {
  const world = create(2);
  command(world, 0, { kind: "speed", speed: "ULTRA" });
  command(world, 1, { kind: "speed", speed: "SLOW" });
  command(world, 0, { kind: "activity", reason: "Leaving match" });
  const saved = checkpointWorld(world);
  const restored = restoreWorld(saved, "new-epoch");
  expect(restored.selectedSpeeds).toEqual({ 0: "PAUSED", 1: "PAUSED" });
  expect(saved.selectedSpeeds).toEqual({ 0: "ULTRA", 1: "SLOW" });
  expect(restored.activities).toEqual({});
  expect(restored.readyRequired).toBe(true);
  expect(restored.speed).toBe("PAUSED");
  restored.seats.forEach((_s, i) => command(restored, i, { kind: "ready" }));
  expect(restored.speed).toBe("NORMAL");
  expect(() =>
    restoreWorld(
      { ...saved, selectedSpeeds: { 0: "INVALID", 1: "SLOW" } },
      "new",
    ),
  ).toThrow(/invalid player speeds/);
  expect(() =>
    restoreWorld({ ...saved, activities: { outsider: "Building" } }, "new"),
  ).toThrow(/invalid player speeds/);
});

test("co-op forecasts charge storage from surplus like any grid", () => {
  const world = create(2);
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: { facility: { name: "Battery", peakWh: 50e6 }, financed: false },
    }),
  ).toBeUndefined();
  const battery = world.grids[0].facilities.at(-1)!;
  battery.yearsToBuildLeft = 0;
  battery.minuteOperational = world.grids[0].date.minute;
  battery.currentWh = 0;
  // A trading rule change reforecasts the rest of the month as a simulated pass.
  for (const rule of ["SURPLUS", "PROFITABLE"])
    expect(
      command(world, 0, {
        kind: "action",
        name: "setSellingRule",
        payload: rule,
      }),
    ).toBeUndefined();
  const grid = world.grids[0];
  const forecast = grid.timeline.filter((t) => t.minute > grid.date.minute);
  expect(forecast.some((t) => (t.storageChargeW || 0) > 0)).toBe(true);
  expect(forecast.at(-1)!.storedWh).toBeGreaterThan(0);
});

test("native co-op charging adds reachable reserve beyond the same paused store", () => {
  const world = create(2);
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: { facility: { name: "Battery", peakWh: 50e6 }, financed: false },
    }),
  ).toBeUndefined();
  world.seats.forEach((_seat, i) => {
    expect(
      command(world, i, {
        kind: "action",
        name: "setSellingRule",
        payload: "NONE",
      }),
    ).toBeUndefined();
    command(world, i, { kind: "ready" });
  });
  const owner = world.grids[0];
  const generator = owner.facilities.find(
    (facility) => facility.fuel === "Natural Gas",
  )!;
  const battery = owner.facilities.find(
    (facility) => facility.name === "Battery",
  )!;
  generator.currentW = generator.peakW;
  generator.spinMinutes = 60;
  generator.minimumStableOutput = 0;
  battery.yearsToBuildLeft = 0;
  battery.currentW = 0;
  battery.currentWh = 0;
  owner.facilities = [generator, battery];
  const paused = cloneDeep(world);
  paused.grids[0].facilities[1].paused = true;
  stepWorld(paused);
  stepWorld(world);
  const charged = currentTick(world.grids[0])!;
  const uncharged = currentTick(paused.grids[0])!;
  expect(charged.storageChargeW).toBeGreaterThan(0);
  expect(charged.importedW).toBe(0);
  expect(charged.exportedW).toBe(0);
  expect(charged.supplyByFuel).toEqual(uncharged.supplyByFuel);
  expect(charged.storedWh).toBeGreaterThan(uncharged.storedWh);
  expect(charged.reserveW).toBeGreaterThan(uncharged.reserveW || 0);
});

test("co-op commands preserve all independent rules through shared saves", () => {
  const world = create(2);
  expect(world.grids[0].transmission).toMatchObject({
    buyingRule: "SHORTAGES",
    sellingRule: "PROFITABLE",
  });
  for (const buyingRule of ["NONE", "SHORTAGES", "SHORTAGES_AND_STORAGE"]) {
    for (const sellingRule of ["NONE", "SURPLUS", "PROFITABLE"]) {
      expect(
        command(world, 0, {
          kind: "action",
          name: "setBuyingRule",
          payload: buyingRule,
        }),
      ).toBeUndefined();
      expect(
        command(world, 0, {
          kind: "action",
          name: "setSellingRule",
          payload: sellingRule,
        }),
      ).toBeUndefined();
      expect(world.grids[0].transmission).toMatchObject({
        buyingRule,
        sellingRule,
      });
    }
  }
  for (const name of ["setBuyingRule", "setSellingRule"] as const) {
    expect(
      command(world, 0, { kind: "action", name, payload: "INVALID" }),
    ).toMatch(/valid/);
  }
  const restored = restoreWorld(checkpointWorld(world), "restored");
  expect(restored.grids[0].transmission).toMatchObject({
    buyingRule: "SHORTAGES_AND_STORAGE",
    sellingRule: "PROFITABLE",
  });
});

test("a shared tick imports paid charging energy after customer service and resumes deterministically", () => {
  const world = create(2);
  expect(
    command(world, 1, {
      kind: "action",
      name: "buildFacility",
      payload: { facility: { name: "Battery", peakWh: 50e6 }, financed: false },
    }),
  ).toBeUndefined();
  const buyer = world.grids[1];
  const customerGenerator = buyer.facilities.find(
    (facility) => facility.fuel === "Natural Gas",
  )!;
  customerGenerator.peakW = 30e6;
  customerGenerator.currentW = 30e6;
  customerGenerator.spinMinutes = 1;
  customerGenerator.minimumStableOutput = 0;
  const battery = buyer.facilities.at(-1)!;
  battery.yearsToBuildLeft = 0;
  battery.minuteOperational = buyer.date.minute;
  battery.currentWh = 0;
  buyer.facilities = [customerGenerator, battery];
  const seller = world.grids[0];
  const generator = seller.facilities.find(
    (facility) => facility.fuel === "Natural Gas",
  )!;
  generator.peakW = 1e9;
  generator.currentW = 1e9;
  generator.spinMinutes = 1;
  generator.btuPerWh = 1;
  generator.variableOperatingCostPerMWh = 0;
  seller.facilities = [generator];
  expect(
    command(world, 1, {
      kind: "action",
      name: "setBuyingRule",
      payload: "SHORTAGES_AND_STORAGE",
    }),
  ).toBeUndefined();
  world.seats.forEach((_seat, i) => command(world, i, { kind: "ready" }));
  const baseline = cloneDeep(world);
  baseline.grids[1].transmission!.buyingRule = "SHORTAGES";
  stepWorld(baseline);
  stepWorld(world);
  // Commands replace their grid with a detached reducer result; inspect the active grid.
  const now = currentTick(world.grids[1])!;
  const chargedBattery = world.grids[1].facilities.find(
    (facility) => facility.name === "Battery",
  )!;
  expect(now.demandW).toBe(currentTick(baseline.grids[1])!.demandW);
  expect(now.supplyW).toBe(now.demandW);
  expect(now.storageImportedW).toBeGreaterThan(0);
  expect(chargedBattery.currentWh).toBeCloseTo(
    ((now.storageImportedW || 0) * (chargedBattery.roundTripEfficiency || 0)) /
      4,
    5,
  );
  expect(now.importedW).toBeCloseTo(
    now.demandW -
      (now.supplyByFuel["Natural Gas"] || 0) +
      (now.storageImportedW || 0),
    3,
  );
  expect(now.expensesImports).toBeGreaterThan(0);
  expect(now.importedKgco2e).toBeGreaterThan(0);
  expect(now.exportedW).toBe(0);
  const restored = restoreWorld(checkpointWorld(world), "continued");
  restored.seats.forEach((_seat, i) => command(restored, i, { kind: "ready" }));
  stepWorld(world);
  stepWorld(restored);
  expect(currentTick(restored.grids[1])!.cash).toBe(
    currentTick(world.grids[1])!.cash,
  );
  expect(
    restored.grids[1].facilities.find(
      (facility) => facility.name === "Battery",
    )!.currentWh,
  ).toBe(
    world.grids[1].facilities.find((facility) => facility.name === "Battery")!
      .currentWh,
  );
});

test("every difficulty can be chosen and mirrored for a co-op game", () => {
  for (const difficulty of DIFFICULTY_IDS) {
    expect(() =>
      matchScenario({ ...COOP_TEST_SPEC, difficulty }),
    ).not.toThrow();
    expect(
      validBrowseState({
        session: "s",
        revision: 1,
        phase: "browsing",
        card: "NEW_GAME_DETAILS",
        scenarioId: 107,
        difficulty,
      }),
    ).toBe(true);
  }
});

test("co-op keeps ordinary retrofit and renewal settlements separate across a restart", () => {
  const world = createWorld(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        startingYear: 2020,
        facilities: [
          { name: "Wind", fuel: "Wind", peakW: 60e6 },
          { name: "Natural Gas Peaker", fuel: "Natural Gas", peakW: 50e6 },
        ],
      },
    },
    coopSeats(2),
    "mixed-retrofits",
    "first",
  );
  const grid = world.grids[0];
  const wind = grid.facilities.find((f) => f.fuel === "Wind")!;
  const gas = grid.facilities.find((f) => f.fuel === "Natural Gas")!;
  wind.minuteOperational = -20 * 12 * MINUTES_PER_MONTH;
  wind.annualOutputDegradation = 0.005;
  const quotedCost = retrofitCost(wind, grid)!;
  const before = currentTick(grid)!;
  expect(
    command(world, 0, {
      kind: "action",
      name: "renewFacility",
      payload: { facilityId: wind.id, quotedCost },
    }),
  ).toBeUndefined();
  const convert = () =>
    command(world, 0, {
      kind: "action",
      name: "retrofitFacility",
      payload: { facilityId: gas.id, upgrade: "combinedCycle" },
    });
  expect(convert()).toBeUndefined();
  const conversion = world.grids[0].facilities.find((f) => f.id === gas.id)!
    .upgradeInProgress!.cost;
  expect(conversion).toBeGreaterThan(0);
  expect(
    command(world, 0, {
      kind: "action",
      name: "cancelRetrofit",
      payload: gas.id,
    }),
  ).toBeUndefined();
  expect(currentTick(world.grids[0])!.expensesOM).toBeCloseTo(
    before.expensesOM + quotedCost,
  );
  expect(convert()).toBeUndefined();
  const restored = hydrateWorld(checkpointWorld(world)).grids[0];
  const posted = currentTick(restored)!;
  expect(posted.expensesOM).toBeCloseTo(
    before.expensesOM + quotedCost + conversion,
  );
  expect(posted.cash).toBeCloseTo(before.cash - quotedCost - conversion);
});

test.each([false, true])(
  "settles a retrofit once in co-op (one tick in transit: %s)",
  (advance) => {
    const world = create(2);
    for (const player of [0, 1])
      command(world, player, { kind: "speed", speed: "NORMAL" });
    const wind = world.grids[0].facilities.find((f) => f.fuel === "Wind")!;
    wind.minuteOperational = -20 * 12 * MINUTES_PER_MONTH;
    wind.annualOutputDegradation = 0.005;
    const quotedCost = retrofitCost(wind, world.grids[0])!;
    if (advance) stepWorld(world);
    const before = currentTick(world.grids[0])!;
    expect(
      command(world, 0, {
        kind: "action",
        name: "renewFacility",
        payload: { facilityId: wind.id, quotedCost },
      }),
    ).toBeUndefined();
    const after = currentTick(world.grids[0])!;
    expect(after.cash).toBeCloseTo(before.cash - quotedCost);
    expect(after.expensesOM).toBeCloseTo(before.expensesOM + quotedCost);
    expect(after.netWorth).toBeLessThanOrEqual(before.netWorth + 0.01);
    const pending = world.grids[0].facilities.find((f) => f.id === wind.id)!;
    expect(pending.upgradeInProgress).toMatchObject({
      upgrade: "renewal",
      cost: quotedCost,
    });
    expect(pending.renewal).toBeUndefined();
    const reopened = hydrateWorld(checkpointWorld(world));
    expect(
      reopened.grids[0].facilities.find((f) => f.id === wind.id)
        ?.upgradeInProgress,
    ).toEqual(pending.upgradeInProgress);
    expect(
      command(reopened, 0, {
        kind: "action",
        name: "renewFacility",
        payload: { facilityId: wind.id, quotedCost },
      }),
    ).toBeDefined();
    expect(
      command(reopened, 0, {
        kind: "action",
        name: "cancelRetrofit",
        payload: wind.id,
      }),
    ).toBeUndefined();
    expect(currentTick(reopened.grids[0])!.cash).toBeCloseTo(before.cash);
    expect(
      reopened.grids[0].facilities.find((f) => f.id === wind.id)
        ?.upgradeInProgress,
    ).toBeUndefined();
    // The second same-tick start aggregates its purchase receipt rather than
    // creating another key. Both settled cash and O&M must reflect the delta.
    expect(
      command(reopened, 0, {
        kind: "action",
        name: "renewFacility",
        payload: { facilityId: wind.id, quotedCost },
      }),
    ).toBeUndefined();
    expect(currentTick(reopened.grids[0])!.cash).toBeCloseTo(
      before.cash - quotedCost,
    );
    expect(currentTick(reopened.grids[0])!.expensesOM).toBeCloseTo(
      before.expensesOM + quotedCost,
    );
    expect(hydrateWorld(checkpointWorld(reopened)).grids[0].facilities).toEqual(
      reopened.grids[0].facilities,
    );

    for (const player of [0, 1]) command(reopened, player, { kind: "ready" });
    for (let i = 1; i < TICKS_PER_MONTH; i++) stepWorld(reopened);
    const restored = hydrateWorld(
      nativeCodec.parse(nativeCodec.stringify(checkpointWorld(reopened))),
    );
    for (const match of [reopened, restored]) {
      stepWorld(match);
      stepWorld(match);
      const grid = match.grids[0];
      expect(grid.date.minute).toBeGreaterThan(
        pending.upgradeInProgress!.completesMinute,
      );
      expect(
        grid.facilities.find((f) => f.id === wind.id)?.renewal?.minute,
      ).toBe(pending.upgradeInProgress!.completesMinute);
    }
    expect(restored.grids.map(currentTick)).toEqual(
      reopened.grids.map(currentTick),
    );
    expect(restored.grids[0].facilities).toEqual(reopened.grids[0].facilities);
  },
);

test("selling instant Hydro leaves no retired reservoir during shared setup", () => {
  const world = createWorld(
    { ...COOP_TEST_SPEC, buildStartingGrid: true },
    coopSeats(3),
    "match",
    "epoch",
  );
  const grid = world.grids[0];
  const project = { name: "Hydro", fuel: "Hydro" as const, peakW: 1e6 };
  const [{ tile, facility }] = Array.from(
    projectMapSites(grid, project, regionalMapViews(grid)).values(),
  );
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: {
        facility: project,
        financed: false,
        tileId: tile.id,
        reviewKey: facilityConstructionReview(grid, facility, false, tile.id)
          .key,
      },
    }),
  ).toBeUndefined();
  const [dam] = world.grids[0].facilities;
  expect(dam.yearsToBuildLeft).toBe(0);
  expect(
    command(world, 0, {
      kind: "action",
      name: "sellFacility",
      payload: dam.id,
    }),
  ).toBeUndefined();
  expect(world.grids[0].retiredRegionalDams).toBeUndefined();
  expect(
    hydrateWorld(checkpointWorld(world)).grids[0].commissionedHydroSiteIds,
  ).not.toContain(dam.hydroSiteId);
});

test("a contract settles at the agreed price even with spot trading off", () => {
  const world = tradingWorld();
  const line = world.edges[0];
  const trade = (player: number, payload: unknown) =>
    command(world, player, {
      kind: "action",
      name: "seasonalAgreement",
      payload,
    });
  expect(
    trade(1, {
      action: "offer",
      edgeId: line.id,
      seller: "a",
      mw: 1,
      usd: 65,
      start: 0,
      end: 1,
    }),
  ).toBeUndefined();
  expect(
    trade(0, { action: "accept", edgeId: line.id, id: line.season!.id }),
  ).toBeUndefined();
  world.grids[0].transmission!.sellingRule = "NONE";
  world.grids[1].transmission!.buyingRule = "NONE";
  stepWorld(world);
  const delivered = line.season!.deliveredMWh;
  expect(delivered).toBeGreaterThan(0);
  expect(currentTick(world.grids[0])!.revenueExports).toBeCloseTo(
    delivered * 65,
    4,
  );
  expect(currentTick(world.grids[1])!.expensesImports).toBeCloseTo(
    delivered * 65,
    4,
  );
});

test("a complete seasonal miss transfers twice the price even with no flow", () => {
  const world = tradingWorld();
  const line = world.edges[0];
  line.season = {
    id: 1,
    seller: "a",
    proposer: "b",
    mw: 1,
    usd: 95,
    start: 0,
    end: 1,
    accepted: true,
    promisedMWh: 0,
    deliveredMWh: 0,
  };
  world.grids[0].transmission!.lines[0].paused = true;
  const control = hydrateWorld(checkpointWorld(world));
  delete control.edges[0].season;
  stepWorld(control);
  stepWorld(world);
  const penalty = (190 * GAME_TO_REAL_YEARS) / TICKS_PER_HOUR;
  expect(line.flowW).toBe(0);
  expect(hydrateWorld(checkpointWorld(world)).edges[0]).toEqual(line);
  for (const i of [0, 1]) {
    const difference =
      currentTick(world.grids[i])!.cash - currentTick(control.grids[i])!.cash;
    expect(Math.abs(difference - (i === 0 ? -penalty : penalty))).toBeLessThan(
      1,
    );
  }
});

test("surplus-only spot sales never ramp plants, while contracts can use headroom before optional charging", () => {
  const game = create(2).grids[0];
  const now = { ...currentTick(game)!, demandW: 100e6 };
  const generator = game.facilities.find((f) => f.fuel === "Natural Gas")!;
  if (isStorage(generator)) throw new Error("Expected gas generator");
  const plan = (storageChargeW: number) =>
    preparePeerPlan(game, now, {
      peerHeadroom: [{ generator, watts: 40e6, costPerMWh: 1 }],
      storageChargeW,
      supply: 100e6,
      charge: 0,
      entitlementDeliveredW: 0,
      entitlementCapacityW: 0,
      entitlementOffers: [],
    }).plan;
  game.transmission!.sellingRule = "SURPLUS";
  expect(plan(0).offerW).toBe(0);
  expect(plan(1e6).contractOfferW).toBe(38e6);
  game.transmission!.sellingRule = "PROFITABLE";
  expect(plan(0).offerW).toBe(38e6);
});

test("priority follows signing order when an earlier proposal is accepted later", () => {
  const world = create(3);
  const offer = (buyer: number) =>
    command(world, buyer, {
      kind: "action",
      name: "seasonalAgreement",
      payload: {
        action: "offer",
        edgeId: world.edges[buyer - 1].id,
        seller: "a",
        mw: 1,
        usd: 95,
        start: 0,
        end: 1,
      },
    });
  const accept = (buyer: number) =>
    command(world, 0, {
      kind: "action",
      name: "seasonalAgreement",
      payload: {
        action: "accept",
        edgeId: world.edges[buyer - 1].id,
        id: world.edges[buyer - 1].season!.id,
      },
    });
  expect(offer(1)).toBeUndefined();
  expect(offer(2)).toBeUndefined();
  expect(accept(2)).toBeUndefined();
  expect(accept(1)).toBeUndefined();
  expect(world.edges[1].season!.id).toBeLessThan(world.edges[0].season!.id);

  const seller = world.grids[0];
  const gas = seller.facilities.find((g) => g.fuel === "Natural Gas")!;
  // The seeded opening needs 35.26 MW plus reserve. Less than 1 MW remains.
  gas.peakW = gas.currentW = 36.75e6;
  seller.facilities = [gas];
  seller.transmission!.sellingRule = "NONE";
  for (const buyer of world.grids.slice(1)) buyer.facilities = [];
  world.seats.forEach((_, i) => command(world, i, { kind: "ready" }));
  stepWorld(world);
  const [later, first] = world.edges.map((edge) => edge.season!);
  expect(later.promisedMWh).toBeGreaterThan(0);
  expect(first.deliveredMWh).toBeGreaterThan(0);
  expect(first.deliveredMWh).toBeLessThan(first.promisedMWh);
  expect(later.deliveredMWh).toBe(0);
});

test("profitable spot exports ramp supply without taking the native storage charge", () => {
  const world = create(2);
  expect(
    command(world, 0, {
      kind: "action",
      name: "buildFacility",
      payload: { facility: { name: "Battery", peakWh: 50e6 }, financed: false },
    }),
  ).toBeUndefined();
  world.seats.forEach((_, i) => command(world, i, { kind: "ready" }));
  const seller = world.grids[0];
  const gas = seller.facilities.find((g) => g.fuel === "Natural Gas")!;
  const battery = seller.facilities.find(isStorage)!;
  // Slow ramp-down leaves enough native surplus to fill the 12.5 MW charge budget.
  gas.currentW = gas.peakW = 65e6;
  gas.spinMinutes = 60;
  gas.minimumStableOutput = 0;
  battery.yearsToBuildLeft = 0;
  battery.currentWh = 0;
  seller.facilities = [gas, battery];
  seller.transmission!.buyingRule = "SHORTAGES_AND_STORAGE";
  seller.transmission!.sellingRule = "PROFITABLE";
  world.grids[1].facilities = [];
  const control = cloneDeep(world);
  control.grids[0].transmission!.sellingRule = "NONE";
  const signed = cloneDeep(control);
  signed.edges[0].season = {
    id: 1,
    proposer: "b",
    seller: "a",
    mw: 5,
    usd: 80,
    start: 0,
    end: 1,
    accepted: true,
    promisedMWh: 0,
    deliveredMWh: 0,
  };
  stepWorld(signed);
  stepWorld(control);
  stepWorld(world);
  const before = currentTick(control.grids[0])!;
  const delivery = currentTick(signed.grids[0])!;
  expect(delivery.exportedW).toBe(5e6);
  expect(delivery.storageChargeW).toBeLessThan(before.storageChargeW!);
  const after = currentTick(seller)!;
  expect(before.storageChargeW).toBeGreaterThan(0);
  expect(after.exportedW).toBeGreaterThan(1e6);
  expect(after.storageChargeW).toBeCloseTo(before.storageChargeW!, 3);
  expect(after.supplyByFuel["Natural Gas"]).toBeGreaterThan(
    before.supplyByFuel["Natural Gas"]!,
  );
});

test("spot emissions include the gas ramp when native wind is reserved for storage", () => {
  const game = create(2).grids[0];
  const generator = game.facilities.find((g) => g.fuel === "Natural Gas")!;
  if (isStorage(generator)) throw new Error("Expected gas generator");
  for (const plant of game.facilities)
    plant.currentW = plant.fuel === "Wind" ? 50e6 : 0;
  game.transmission!.sellingRule = "PROFITABLE";
  const plan = (storageChargeW: number) =>
    preparePeerPlan(
      game,
      { ...currentTick(game)!, demandW: 40e6 },
      {
        peerHeadroom: [{ generator, watts: 10e6, costPerMWh: 1 }],
        storageChargeW,
        supply: 50e6,
        charge: 0,
        entitlementDeliveredW: 0,
        entitlementCapacityW: 0,
        entitlementOffers: [],
      },
    ).plan;
  expect(plan(0).emissionsAt(5e6)).toBe(0);
  expect(plan(10e6).offerW).toBeGreaterThan(5e6);
  expect(plan(10e6).emissionsAt(5e6)).toBeGreaterThan(0);
});
