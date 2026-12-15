import { createGame } from "../testing/Simulator";
import { currentTick } from "./GameSelectors";
import { DEMAND_TYPES, demandByTypeAt } from "../data/DemandProfiles";
import { areaBaselineDemand } from "./AreaDemand";
import { cityProfile } from "./CityProfiles";
import { customerMarketSizeAt } from "./Customers";
import { getDateFromMinute } from "./DateTime";
import { acquisitionQuote, transferUtility } from "./Expansion";
import { borderingGame } from "../testing/AcquisitionFixtures";
import { cityDemandByType, cityGrowthAt } from "./CityDemand";

it("adds different blocks as sustained sector growth takes hold in Valley towns", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const openingYear = game.startingYear;
  for (const id of ["champlain", "ridge-electric"] as const) {
    expect(cityGrowthAt(game, openingYear, id)).toEqual([]);
    expect(cityGrowthAt(game, openingYear + 4, id)).toEqual([]);
  }
  const later = openingYear + 11;
  expect(cityGrowthAt(game, later, "champlain")).toContain("Commercial");
  expect(cityGrowthAt(game, later, "champlain")).not.toContain("Industrial");
  expect(cityGrowthAt(game, later, "ridge-electric")).toContain("Industrial");
  expect(cityGrowthAt(game, openingYear + 19, "champlain")).toEqual(
    expect.arrayContaining(["Residential", "Commercial"]),
  );
});

it("keeps the public growth profile when ownership or short-term demand changes", () => {
  const game = borderingGame(["ridge-electric"], { seed: 188 });
  const year = game.startingYear + 11;
  const before = cityGrowthAt(game, year, "ridge-electric");
  const tick = currentTick(game)!;
  const quote = acquisitionQuote(game, "ridge-electric")!;
  expect(
    transferUtility(game, {
      targetId: "ridge-electric",
      financed: false,
      quoteKey: quote.quoteKey,
    }),
  ).toBe(true);
  tick.temperatureC = -30;
  tick.demandByType.Residential *= 10;
  expect(cityGrowthAt(game, year, "ridge-electric")).toEqual(before);
});

it("retains actual sector allocation for owned cities", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const tick = currentTick(game)!;
  const owned = cityDemandByType(game, tick, "champlain", true);
  // The home city is the whole company until it buys another one.
  for (const sector of DEMAND_TYPES)
    expect(owned[sector]).toBeCloseTo(tick.demandByType[sector], 6);
});

it("shows unowned utilities and neutral cities without changing company demand or finances", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const before = JSON.stringify(game);
  const tick = currentTick(game)!;
  for (const id of [
    "valley-electric",
    "ridge-electric",
    "vergennes-electric",
    "waterbury-light-power",
  ] as const) {
    const profile = cityDemandByType(game, tick, id, false);
    expect(
      Object.values(profile).every(
        (watts) => Number.isFinite(watts) && watts >= 0,
      ),
    ).toBe(true);
    expect(
      Object.values(profile).reduce((sum, watts) => sum + watts, 0),
    ).toBeGreaterThan(0);
  }
  for (const id of ["vergennes-electric", "waterbury-light-power"] as const) {
    const demand = cityDemandByType(game, tick, id, false);
    expect(demand.Residential).toBeGreaterThan(0);
    expect(demand.Commercial).toBeGreaterThan(0);
    expect(demand.Industrial).toBeGreaterThan(0);
  }
  expect(JSON.stringify(game)).toBe(before);
});

it("uses the regional daily demand model for a neighbouring city", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const totals = game.timeline.map((tick) =>
    Object.values(
      cityDemandByType(game, tick, "valley-electric", false),
    ).reduce((sum, watts) => sum + watts, 0),
  );
  expect(Math.max(...totals)).toBeGreaterThan(Math.min(...totals));
});

it.each([
  "vergennes-electric",
  "waterbury-light-power",
  "valley-electric",
] as const)(
  "uses the central mixed profile to render public demand for %s",
  (id) => {
    const game = createGame({ scenarioId: 116, seed: 188 });
    const tick = currentTick(game)!;
    const profile = cityProfile(game, id)!;
    const date = getDateFromMinute(tick.minute, game.startingYear);
    const { baselineW } = areaBaselineDemand(
      date,
      game.location,
      tick.temperatureC,
      customerMarketSizeAt(profile.customers, tick.minute),
      profile.demandScale,
      profile.demandShapeExponent,
    );
    expect(cityDemandByType(game, tick, id, false)).toEqual(
      demandByTypeAt(
        baselineW,
        date,
        game.startingYear,
        game.location,
        [],
        profile.energyShares,
      ),
    );
  },
);
it("allocates every actual company end use exactly once among the owned mixed cities", () => {
  const game = borderingGame(["valley-electric", "ridge-electric"], {
    seed: 188,
  });
  for (const targetId of ["valley-electric", "ridge-electric"] as const) {
    const quote = acquisitionQuote(game, targetId)!;
    expect(
      transferUtility(game, {
        targetId,
        financed: false,
        quoteKey: quote.quoteKey,
      }),
    ).toBe(true);
  }
  const tick = currentTick(game)!;
  const ids = ["champlain", "valley-electric", "ridge-electric"] as const;
  const allocation = ids.map((id) => cityDemandByType(game, tick, id, true));
  for (const sector of DEMAND_TYPES) {
    expect(allocation.reduce((sum, area) => sum + area[sector], 0)).toBeCloseTo(
      tick.demandByType[sector],
      6,
    );
  }
});

it("retains utility sector demand weights while using a single company demand total", () => {
  const game = borderingGame(["ridge-electric"], { seed: 61 });
  const quote = acquisitionQuote(game, "ridge-electric")!;
  expect(
    transferUtility(game, {
      targetId: "ridge-electric",
      financed: false,
      quoteKey: quote.quoteKey,
    }),
  ).toBe(true);
  const tick = currentTick(game)!;
  const areas = [
    cityProfile(game, "champlain")!,
    cityProfile(game, "ridge-electric")!,
  ] as const;
  for (const sector of ["Residential", "Industrial"] as const) {
    const sectorOnly = Object.fromEntries(
      Object.keys(tick.demandByType).map((name) => [
        name,
        name === sector ? tick.demandW : 0,
      ]),
    ) as typeof tick.demandByType;
    const weights = areas.map(
      (area) => area.customers * area.demandScale * area.energyShares[sector],
    );
    const shares = (["champlain", "ridge-electric"] as const).map(
      (id) =>
        cityDemandByType(game, { ...tick, demandByType: sectorOnly }, id, true)[
          sector
        ],
    );
    expect(shares[1]).toBeCloseTo(
      (tick.demandW * weights[1]) / (weights[0] + weights[1]),
      5,
    );
    expect(shares[0] + shares[1]).toBeCloseTo(tick.demandW, 5);
  }
});
