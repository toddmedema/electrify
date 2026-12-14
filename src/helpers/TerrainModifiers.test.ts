import cloneDeep from "lodash.clonedeep";
import { GENERATORS, getBuildFacilityQuote, STORAGE } from "../data/Facilities";
import { createGame } from "../testing/Simulator";
import { coopBoardGame } from "../testing/CoopBoardFixtures";
import reducer, {
  buildFacility,
  generateForecastTimeline,
  generateNewTimeline,
  previewFacilityBuild,
  tickState,
} from "../reducers/Game";
import { modScenario } from "../mods/ModScenario";
import type { FrontierTerritoryId, FuelNameType, GameType } from "../Types";
import { isStorage } from "../Types";
import { getWindOutputFactor } from "./Energy";
import { currentTick } from "./GameSelectors";
import { LCWH, purchaseTerms } from "./Financials";
import { withResilienceOptions } from "./Hazards";
import { multiplayerBuildAvailability } from "./MultiplayerTerritory";
import { regionalMapViews } from "./RegionalMap";
import {
  getTerrainModifiers,
  getTerrainWindOutputFactor,
  terrainModifiers,
} from "./TerrainModifiers";

// Terrain sets siting on the co-op board only; the solo regional board leaves it neutral.
const TERRAINS = ["plains", "forest", "hills", "mountain"] as const;
let LOCAL: FrontierTerritoryId;
let FLAT: FrontierTerritoryId;

function fixture(terrain: (typeof TERRAINS)[number] = "mountain") {
  const { game, tiles } = coopBoardGame(TERRAINS);
  LOCAL = tiles[terrain];
  FLAT = tiles.plains;
  game.storyEffectsDisabled = true;
  game.weatherHazardsDisabled = true;
  return game;
}
function quote(
  game: GameType,
  tileId: FrontierTerritoryId,
  name = "Wind",
  wind = [20],
) {
  return GENERATORS(game, 50e6, wind, [500], [], [], undefined, tileId).find(
    (candidate) => candidate.name === name,
  )!;
}

it.each([
  ["plains", 1, 1, 1],
  ["forest", 0.95, 1.05, 1],
  ["hills", 1.1, 1.1, 1],
  ["mountain", 1.15, 1.2, 1.5],
  ["river", 1, 1, 1],
  ["lake", 1, 1, 1],
] as const)(
  "applies %s siting costs to all technologies and residual speed to fixed onshore wind",
  (terrain, speed, cost, time) => {
    const neutral = { onshoreWindSpeed: 1, buildCost: 1, buildTime: 1 };
    const expected = (fuel?: FuelNameType) => ({
      onshoreWindSpeed: fuel === "Wind" ? speed : 1,
      buildCost: cost,
      buildTime: time,
    });
    for (const fuel of [
      "Wind",
      "Sun",
      "Coal",
      "Hydro",
      "Geothermal",
      "Offshore Wind",
      "Airborne Wind",
      undefined,
    ] as const)
      expect(terrainModifiers(terrain, fuel)).toEqual(expected(fuel));
    if (terrain === "river" || terrain === "lake") return;
    // The co-op board resolves the same rule from the tile a project stands on.
    const game = fixture(terrain);
    expect(getTerrainModifiers(game, "Wind", LOCAL)).toEqual(expected("Wind"));
    expect(getTerrainModifiers(game, "Wind")).toEqual(neutral);
  },
);

it("applies speed before cut-in, rated output and storm cut-out rather than multiplying final watts", () => {
  const game = fixture("hills");
  const hills = { fuel: "Wind" as const, tileId: LOCAL };
  // Baseline is below cut-in; the exposed ridge starts producing.
  expect(getWindOutputFactor(6)).toBe(0);
  expect(getTerrainWindOutputFactor(game, hills, 6)).toBeGreaterThan(0);
  expect(getTerrainWindOutputFactor(game, hills, 20)).toBeCloseTo(0.6994949495);
  expect(getTerrainWindOutputFactor(game, hills, 40)).toBe(1);
  // Baseline is still at rated power, while the ridge has reached storm cut-out.
  expect(getWindOutputFactor(49)).toBe(1);
  expect(getTerrainWindOutputFactor(game, hills, 49)).toBe(0);
  for (const speed of [6, 20, 40, 49]) {
    expect(getTerrainWindOutputFactor(game, hills, speed)).toBe(
      getWindOutputFactor(speed * 1.1),
    );
  }
});

it.each(["forest", "hills", "mountain"] as const)(
  "uses %s local resource and price in expected output and LCOE",
  (terrain) => {
    const game = fixture(terrain);
    const wind = [6, 20, 40, 49];
    const local = quote(game, LOCAL, "Wind", wind);
    const baseline = quote(game, FLAT, "Wind", wind);
    const modifiers = getTerrainModifiers(game, "Wind", LOCAL);
    expect(local.landCost).toBeGreaterThan(0);
    expect(local.landCost).toBe(baseline.landCost);
    expect(local.buildCost).toBe(
      (baseline.buildCost - baseline.landCost!) * modifiers.buildCost +
        local.landCost!,
    );
    expect(local.capacityFactor).toBe(
      wind.reduce(
        (total, speed) =>
          total +
          getTerrainWindOutputFactor(
            game,
            { fuel: "Wind", tileId: LOCAL },
            speed,
          ),
        0,
      ) / wind.length,
    );
    expect(local.lcWh).toBe(
      LCWH(
        local,
        game.date,
        game.feePerKgCO2e,
        game.seed,
        game.location,
        undefined,
        game.interestRate,
      ),
    );
    const solar = quote(game, LOCAL, "Solar");
    const flatSolar = quote(game, FLAT, "Solar");
    expect(solar.landCost).toBe(flatSolar.landCost);
    expect(solar.buildCost).toBe(
      (flatSolar.buildCost - flatSolar.landCost!) * modifiers.buildCost +
        solar.landCost!,
    );
    expect(solar.capacityFactor).toBe(flatSolar.capacityFactor);
    expect(solar.annualOperatingCost).toBe(flatSolar.annualOperatingCost);
    const localGas = quote(game, LOCAL, "Natural Gas Peaker");
    const flatGas = quote(game, FLAT, "Natural Gas Peaker");
    expect(localGas.landCost).toBe(flatGas.landCost);
    expect(localGas.buildCost).toBe(
      (flatGas.buildCost - flatGas.landCost!) * modifiers.buildCost +
        localGas.landCost!,
    );
  },
);

it.each([false, true])(
  "charges the canonical selected-site price exactly once (financed=%s), including edited quotes",
  (financed) => {
    const game = fixture("mountain");
    const tileId = LOCAL;
    const canonical = getBuildFacilityQuote(
      game,
      { name: "Wind", peakW: 50e6 },
      undefined,
      tileId,
    )!;
    const cash = currentTick(game)!.cash;
    const result = reducer(
      game,
      buildFacility({
        facility: { ...canonical, buildCost: 1, yearsToBuild: 0 },
        financed,
        tileId,
      }),
    );
    const built = result.facilities.find(
      (facility) => facility.tileId === tileId,
    )!;
    const terms = purchaseTerms(
      canonical.buildCost,
      financed,
      game.interestRate,
    );
    expect(built.buildCost).toBe(canonical.buildCost);
    expect(built.yearsToBuildLeft).toBe(canonical.yearsToBuild);
    expect(built.loanAmountTotal).toBe(terms.loanAmount);
    expect(currentTick(result)!.cash).toBe(cash - terms.amountDue);
    expect(
      result.facilities.filter((facility) => facility.tileId === tileId),
    ).toHaveLength(1);
  },
);

it("prices solar terrain before the independently toggleable tracker add-on", () => {
  const game = fixture("forest");
  game.date.year = 2020;
  const tileId = LOCAL;
  const raw = quote(game, LOCAL, "Solar");
  const tracked = withResilienceOptions(raw, game, { solarTrackers: true });
  expect(tracked.resilienceExtraBuildCost).toBeGreaterThan(0);
  const canonical = getBuildFacilityQuote(game, tracked, undefined, tileId)!;
  expect(canonical.buildCost).toBe(tracked.buildCost);
  const result = reducer(
    game,
    buildFacility({
      facility: tracked,
      financed: false,
      tileId,
    }),
  );
  const built = result.facilities.find(
    (facility) => facility.tileId === tileId,
  )!;
  expect(built.buildCost).toBe(tracked.buildCost);
  expect(built.resilience?.solarTrackers).toBe(true);
  expect(currentTick(result)!.cash).toBe(
    currentTick(game)!.cash - tracked.buildCost,
  );
  const battery = STORAGE(game, 100e6).find(
    (candidate) => candidate.name === "Battery",
  )!;
  const forestBattery = getBuildFacilityQuote(
    game,
    battery,
    undefined,
    tileId,
  )!;
  const flatBattery = getBuildFacilityQuote(game, battery, undefined, FLAT)!;
  expect(forestBattery.landCost).toBeGreaterThan(0);
  expect(forestBattery.landCost).toBe(flatBattery.landCost);
  expect(forestBattery.buildCost).toBeCloseTo(
    (flatBattery.buildCost - flatBattery.landCost!) * 1.05 +
      forestBattery.landCost!,
  );
});

it("retains deterministic free-tile fallback and rejects insufficient cash before any mutation", () => {
  const game = fixture();
  const canonical = getBuildFacilityQuote(game, {
    name: "Wind",
    peakW: 50e6,
  })!;
  const placement = multiplayerBuildAvailability(game, canonical);
  expect(placement.tileId).toBeDefined();
  const exact = getBuildFacilityQuote(
    game,
    canonical,
    undefined,
    placement.tileId,
  )!;
  expect(canonical).toEqual(exact);
  currentTick(game)!.cash = canonical.buildCost - 1;
  const before = JSON.stringify(game);
  expect(
    JSON.stringify(
      reducer(
        game,
        buildFacility({
          facility: { ...canonical, buildCost: 0 },
          financed: false,
        }),
      ),
    ),
  ).toBe(before);
});

it("reprices build-impact preview economics while retaining its explicit commissioning-duration override", () => {
  const game = fixture("mountain");
  const canonical = { ...quote(game, LOCAL), yearsToBuild: 0 };
  const before = JSON.stringify(game);
  const expected = previewFacilityBuild(game, canonical, undefined, LOCAL);
  const edited = previewFacilityBuild(
    game,
    { ...canonical, buildCost: 1 },
    undefined,
    LOCAL,
  );
  expect(edited).toEqual(expected);
  expect(edited.commissionedMinute).toBe(game.date.minute);
  expect(edited.after.map((tick) => tick.netWorth)).toEqual(
    expected.after.map((tick) => tick.netWorth),
  );
  expect(JSON.stringify(game)).toBe(before);
});

it("uses the same local wind owner in live ticks, simulated output and estimated-weather forecasts without changing demand", () => {
  const game = fixture("hills");
  const source = game.facilities.find((facility) => facility.fuel === "Wind")!;
  if (isStorage(source)) throw new Error("Expected an onshore wind generator");
  game.facilities = [
    {
      ...source,
      tileId: LOCAL,
      annualOutputDegradation: 0,
    },
  ];
  const before = JSON.stringify(game);
  const now = currentTick(game)!;
  for (const generate of [generateNewTimeline, generateForecastTimeline]) {
    const timeline = generate(game, now.cash, now.customers, 24, 60);
    for (const tick of timeline) {
      expect(tick.supplyByFuel.Wind).toBe(
        source.peakW *
          getTerrainWindOutputFactor(game, game.facilities[0], tick.windKph),
      );
    }
    const flat = cloneDeep(game);
    flat.facilities[0].tileId = FLAT;
    expect(
      generate(flat, now.cash, now.customers, 24, 60).map(
        (tick) => tick.demandW,
      ),
    ).toEqual(timeline.map((tick) => tick.demandW));
  }
  expect(JSON.stringify(game)).toBe(before);
  tickState(game);
  const processed = game.timeline.find(
    (tick) => tick.supplyByFuel.Wind === game.facilities[0].currentW,
  )!;
  expect(processed).toBeDefined();
  expect(game.facilities[0].currentW).toBe(
    source.peakW *
      getTerrainWindOutputFactor(game, game.facilities[0], processed.windKph),
  );
});

it("does not manufacture named hydro or geothermal sites from visual terrain", () => {
  const game = fixture("mountain");
  expect(quote(game, LOCAL, "Hydro").hydroSiteId).toBeUndefined();
  for (const name of ["Hydro", "Geothermal"])
    expect(
      multiplayerBuildAvailability(game, quote(game, LOCAL, name), LOCAL)
        .buildable,
    ).toBe(false);
});

it.each([116, 106])(
  "leaves the regional board's terrain neutral in scenario %i and its mods",
  (baseScenarioId) => {
    const scenario = modScenario({
      schemaVersion: 1,
      gameApi: 1,
      id: "terrain-test",
      title: "Terrain",
      creator: "Test",
      version: "1",
      description: "Terrain contract",
      baseScenarioId,
      seed: 12345,
    });
    for (const game of [
      createGame({ scenarioId: baseScenarioId, seed: 12345 }),
      createGame({ scenarioId: 999, scenario }),
    ]) {
      const { tile } = regionalMapViews(game).find(
        ({ tile }) => tile.terrain === "mountain" || tile.terrain === "hills",
      )!;
      expect(getTerrainModifiers(game, "Wind", tile.id)).toEqual({
        onshoreWindSpeed: 1,
        buildCost: 1,
        buildTime: 1,
      });
      const onTile = GENERATORS(
        game,
        50e6,
        [20],
        [500],
        [],
        [],
        undefined,
        tile.id,
      );
      const anywhere = GENERATORS(game, 50e6, [20], [500]);
      // A dam needs its named site, so only Hydro's offer depends on the tile.
      expect(
        onTile.find(({ name }) => name === "Hydro")?.available,
      ).toBeFalsy();
      expect(
        onTile.map((option, i) =>
          option.name === "Hydro"
            ? {
                ...option,
                available: anywhere[i].available,
                maxPeakW: anywhere[i].maxPeakW,
              }
            : option,
        ),
      ).toEqual(anywhere);
      expect(
        getTerrainWindOutputFactor(game, { fuel: "Wind", tileId: tile.id }, 20),
      ).toBe(getWindOutputFactor(20));
    }
  },
);
