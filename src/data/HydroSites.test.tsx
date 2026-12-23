import * as connections from "../helpers/TerritoryConnections";
import {
  buildFacilityWithDuration,
  occupyHydroSites,
} from "../testing/BuildFacilityWithDuration";
import cloneDeep from "lodash.clonedeep";
import { LOCATIONS } from "../Constants";
import {
  bestFitHydroSite,
  getHydroAvailability,
  resolveStartingHydroSites,
  validHydroClaims,
  HYDRO_INVENTORIES,
  HYDRO_SITES,
  MAX_HYDRO_SITES_PER_LOCATION,
} from "./HydroSites";
import { getViableLocationCount } from "./FacilitySites";
import { createGame } from "../testing/Simulator";
import { GENERATORS, getBuildFacilityQuote } from "./Facilities";
import { regionalMapViews } from "../helpers/RegionalMap";
import gameReducer, {
  buildFacility,
  sellFacility,
  generateNewTimeline,
  tickState,
} from "../reducers/Game";
import { FacilityShoppingType, GameType, isStorage } from "../Types";
const MW = 1000000;
const sites = [10, 25, 80].map((n) => ({
  id: String(n),
  name: String(n),
  maxPeakW: n * MW,
  lat: 0,
  lon: 0,
}));
function state(): GameType {
  const s = createGame({ scenarioId: 103 });
  s.location = { ...LOCATIONS.PIT };
  s.facilities = [];
  s.commissionedHydroSiteIds = [];
  s.timeline.forEach((t) => (t.cash = 1e12));
  return s;
}
function quote(s: GameType, watts: number) {
  return GENERATORS(s, watts, [], []).find((g) => g.name === "Hydro")!;
}
it("chooses smallest fitting site, exact fit, lexical ties, no pooling and rejects invalid watts", () => {
  expect(bestFitHydroSite(sites, 20 * MW)?.id).toBe("25");
  expect(bestFitHydroSite(sites, 80 * MW)?.id).toBe("80");
  expect(bestFitHydroSite(sites, 100 * MW)).toBeUndefined();
  expect(
    bestFitHydroSite(
      [...sites, { ...sites[1], id: "a" }, { ...sites[1], id: "0" }],
      20 * MW,
    )?.id,
  ).toBe("0");
  [0, -1, NaN, Infinity, 1.5].forEach((w) =>
    expect(bestFitHydroSite(sites, w)).toBeUndefined(),
  );
  expect(bestFitHydroSite([], MW)).toBeUndefined();
});
it("distinguishes permission, missing research, custom coordinates and exhausted inventory", () => {
  const s = state();
  expect(getHydroAvailability(s, MW).status).toBe("available");
  s.location.resources = { hydro: false };
  expect(getHydroAvailability(s, MW).status).toBe("prohibited");
  s.location = { ...LOCATIONS.PIT, lat: 0, resources: { hydro: true } };
  expect(getHydroAvailability(s, MW).status).toBe("unavailable");
  s.location = { ...LOCATIONS.PIT };
  occupyHydroSites(
    s,
    getHydroAvailability(s, MW).remaining.map(({ id }) => id),
  );
  expect(getHydroAvailability(s, MW).status).toBe("exhausted");
});
it("offers researched Cauvery basin projects for Bengaluru", () => {
  const { cities } = require("../../public/data/weather/index.json");
  const s = state();
  s.location = cities.Bengaluru;
  const { status, remaining } = getHydroAvailability(s, MW);
  expect(status).toBe("available");
  expect(remaining).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "shimsapura-ind", maxPeakW: 20 * MW }),
      expect.objectContaining({ id: "sivasamundrum-ind", maxPeakW: 40 * MW }),
    ]),
  );
});

it("reserves explicit starts first and preserves authored fleet order and exact capacity", () => {
  const s = state();
  const available = getHydroAvailability(s, MW).remaining;
  const large = available[available.length - 1];
  const fleet = [
    { name: "Hydro", peakW: MW },
    { name: "Hydro", peakW: large.maxPeakW, hydroSiteId: large.id },
  ];
  const assigned = resolveStartingHydroSites(s.location, fleet);
  expect(assigned[1]).toBe(large.id);
  expect(assigned[0]).not.toBe(large.id);
  expect(() =>
    resolveStartingHydroSites(s.location, [fleet[1], fleet[1]]),
  ).toThrow("no fitting site");
  expect(() =>
    resolveStartingHydroSites(s.location, [
      { name: "Hydro", peakW: large.maxPeakW + 1 },
    ]),
  ).toThrow();
  s.location.resources = { hydro: false };
  expect(resolveStartingHydroSites(s.location, [fleet[1]])).toEqual([large.id]);
});
it("reserves exactly the requested dam and rejects invalid orders", () => {
  const s = state();
  const largest = getHydroAvailability(s, MW).largest!;
  const tileId = regionalMapViews(s).find(
    (view) => view.tile.hydroSiteId === largest.id,
  )!.tile.id;
  const q = getBuildFacilityQuote(
    s,
    {
      name: "Hydro",
      fuel: "Hydro",
      hydroSiteId: largest.id,
      peakW: largest.maxPeakW,
    },
    undefined,
    tileId,
  );
  if (!q || isStorage(q)) throw new Error("Expected a Hydro quote");
  expect(q.hydroSiteId).toBe(largest.id);
  const first = gameReducer(
    s,
    buildFacility({ facility: q, financed: false, tileId }),
  );
  expect(first.facilities[0].hydroSiteId).toBe(largest.id);
  expect(first.facilities[0].peakW).toBe(largest.maxPeakW);
  expect(
    gameReducer(first, buildFacility({ facility: q, financed: false, tileId })),
  ).toEqual(first);
  for (const facility of [
    { ...q, hydroSiteId: "forged" },
    { ...q, peakW: largest.maxPeakW + 1, maxPeakW: 1e15 },
    { ...q, name: "Wind" },
    { ...q, fuel: "Wind" as const },
    // Deliberately both a generator and storage, which the type system otherwise forbids
    {
      ...q,
      peakWh: 1,
      maxPeakWh: 1,
      roundTripEfficiency: 1,
      hourlyLoss: 0,
    } as unknown as FacilityShoppingType,
  ])
    expect(
      gameReducer(s, buildFacility({ facility, financed: false, tileId })),
    ).toEqual(s);
});
afterEach(() => {
  jest.restoreAllMocks();
});
it("releases both canceled and sold sites while forecasts preserve commissioning history", () => {
  jest.spyOn(connections, "tileConnectionDuration").mockReturnValue(0);
  const s = state();
  const largest = getHydroAvailability(s, MW).largest!;
  // Rounding creates equal ceilings; leave one largest site for these exhaustion checks.
  occupyHydroSites(
    s,
    getHydroAvailability(s, MW)
      .remaining.filter(
        (site) => site.maxPeakW === largest.maxPeakW && site.id !== largest.id,
      )
      .map(({ id }) => id),
  );
  const built = gameReducer(
    s,
    buildFacility({ facility: quote(s, largest.maxPeakW), financed: false }),
  );
  let copy = cloneDeep(built);
  const plant = copy.facilities.find(
    ({ hydroSiteId }) => hydroSiteId === largest.id,
  )!;
  plant.yearsToBuildLeft = 0.00000001;
  generateNewTimeline(copy, 1e12, 100);
  expect(copy.commissionedHydroSiteIds).toEqual(s.commissionedHydroSiteIds);
  const cancelled = gameReducer(copy, sellFacility(plant.id));
  expect(getHydroAvailability(cancelled, largest.maxPeakW).selected?.id).toBe(
    largest.id,
  );
  copy = cloneDeep(copy);
  tickState(copy);
  expect(copy.commissionedHydroSiteIds).toContain(largest.id);
  expect(validHydroClaims(copy)).toBe(true);
  const sold = gameReducer(copy, sellFacility(plant.id));
  expect(sold.commissionedHydroSiteIds).toContain(largest.id);
  expect(getHydroAvailability(sold, largest.maxPeakW).selected?.id).toBe(
    largest.id,
  );
  expect(validHydroClaims(sold)).toBe(true);
  const immediate = buildFacilityWithDuration(s, quote(s, largest.maxPeakW), 0);
  expect(immediate.commissionedHydroSiteIds).toEqual([
    ...s.commissionedHydroSiteIds,
    largest.id,
  ]);
});
it("validates historical claims, labeled facilities, reservation collisions and prohibition separately", () => {
  const s = state();
  const site = getHydroAvailability(s, MW).selected!;
  const built = cloneDeep(
    buildFacilityWithDuration(s, quote(s, site.maxPeakW), 0),
  );
  built.facilities[0].name = "My dam";
  built.location.resources = { hydro: false };
  expect(validHydroClaims(built)).toBe(true);
  built.commissionedHydroSiteIds.push(site.id);
  expect(validHydroClaims(built)).toBe(false);
  built.commissionedHydroSiteIds = [site.id];
  built.facilities[0].yearsToBuildLeft = 1;
  expect(validHydroClaims(built)).toBe(true);
  built.facilities.push({ ...built.facilities[0], id: 90 });
  expect(validHydroClaims(built)).toBe(false);
  built.facilities.pop();
  built.commissionedHydroSiteIds = [];
  expect(validHydroClaims(built)).toBe(true);
  built.facilities[0].peakW = HYDRO_SITES[site.id].maxPeakW + 1;
  expect(validHydroClaims(built)).toBe(false);
});

it("resolves an unloaded catalogue city only at its canonical coordinates", () => {
  const game = state();
  game.location = { id: "Madrid", name: "Madrid", lat: 40.4168, long: -3.7038 };
  expect(LOCATIONS.Madrid).toBeUndefined();
  expect(getHydroAvailability(game, 1000000).status).toBe("available");
  game.location.long += 1;
  expect(getHydroAvailability(game, 1000000).status).toBe("unavailable");
});

it("offers only a location's largest sites, while claims on smaller ones stay valid", () => {
  const game = state();
  game.location = { ...LOCATIONS.CAMountains };
  const researched = HYDRO_INVENTORIES.CAMountains.siteIds.map(
    (id) => HYDRO_SITES[id],
  );
  expect(researched.length).toBeGreaterThan(MAX_HYDRO_SITES_PER_LOCATION);
  const { remaining, largest } = getHydroAvailability(game, MW);
  expect(remaining).toHaveLength(MAX_HYDRO_SITES_PER_LOCATION);
  expect(getViableLocationCount(game.location, "Hydro")).toBe(
    MAX_HYDRO_SITES_PER_LOCATION,
  );
  expect(largest!.maxPeakW).toBe(
    Math.max(...researched.map((site) => site.maxPeakW)),
  );
  // Every site left out is no larger than the smallest one kept
  const offered = new Set(remaining.map((site) => site.id));
  const smallestKept = Math.min(...remaining.map((site) => site.maxPeakW));
  const dropped = researched.filter((site) => !offered.has(site.id));
  expect(dropped.length).toBe(researched.length - remaining.length);
  dropped.forEach((site) =>
    expect(site.maxPeakW).toBeLessThanOrEqual(smallestKept),
  );
  // A game saved before the cap may already hold one of the smaller sites
  game.commissionedHydroSiteIds = [dropped[0].id];
  expect(validHydroClaims(game)).toBe(true);
  // A location under the cap is untouched
  game.location = { ...LOCATIONS.PIT };
  game.commissionedHydroSiteIds = [];
  expect(getHydroAvailability(game, MW).remaining).toHaveLength(
    HYDRO_INVENTORIES.PIT.siteIds.length,
  );
});
