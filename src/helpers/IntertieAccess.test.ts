import {
  corridorById,
  adjacentMarketForCorridor,
  intertiesEnabledForScenario,
} from "../data/AdjacentMarkets";
import {
  accessContextForGame,
  corridorsForGame,
  effectiveCorridor,
  effectiveMarket,
  SCENARIO_INTERTIE_ACCESS,
} from "../data/IntertieAccess";
import { SCENARIOS } from "../data/Scenarios";
import { MINUTES_PER_MONTH } from "./DateTime";
import { getScenarioLocation } from "./Locations";
import {
  allocateIntertieFlows,
  IntertieContext,
  IntertieOffer,
  intertieImportLimitW,
  neighborImportSupplyW,
  intertieOfferLimits,
  intertieDirectionalCapacities,
} from "./Transmission";

const mild = { temperatureC: 20, solarIrradianceWM2: 0 };
const scenario = (id: number) => SCENARIOS.find((item) => item.id === id)!;
const game = (id: number) => ({
  scenarioId: id,
  location: getScenarioLocation(scenario(id))!,
  customScenario: undefined,
  date: { year: scenario(id).startingYear },
});
const context = (id: number): IntertieContext => ({
  ...accessContextForGame(game(id)),
  seed: 12345,
  southernHemisphere: false,
  peakSharingImportLoss: 0.5,
  expectedLuck: true,
});

describe("authored utility transmission access", () => {
  it("covers every enabled scenario corridor with valid fixed allocations", () => {
    const keys = SCENARIO_INTERTIE_ACCESS.map(
      (row) => `${row.scenarioId}:${row.corridorId}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of SCENARIO_INTERTIE_ACCESS) {
      expect(game(row.scenarioId).location.id).toBe(row.locationId);
      expect(corridorById(row.corridorId)).toBeDefined();
      expect(row.capacityW).toBeGreaterThan(0);
      expect(row.availableSupplyW).toBeGreaterThan(0);
      expect(row.availableDemandW).toBeGreaterThan(0);
      expect(row.availableSupplyW).toBeLessThanOrEqual(
        adjacentMarketForCorridor(row.corridorId)!.availableSupplyW,
      );
      // Valley retains supplier pricing profiles without purchasable wire projects.
      const reachable = corridorsForGame(game(row.scenarioId)).map(
        ({ id }) => id,
      );
      expect(
        row.scenarioId === 116
          ? reachable.length === 0
          : reachable.includes(row.corridorId),
      ).toBe(true);
    }
    for (const authored of SCENARIOS) {
      const state = game(authored.id);
      if (!intertiesEnabledForScenario(authored, state.location)) continue;
      for (const corridor of corridorsForGame(state)) {
        expect(keys).toContain(`${authored.id}:${corridor.id}`);
      }
    }
  });

  it.each(["vt-champlain-valley", "vt-champlain-ridge"])(
    "keeps %s purchased access at 60 MW independently of its regional pool",
    (corridorId) => {
      const ctx = context(116);
      expect(adjacentMarketForCorridor(corridorId)!.availableSupplyW).toBe(
        600e6,
      );
      expect(effectiveMarket(corridorId, ctx)!.availableSupplyW).toBe(60e6);
      expect(intertieDirectionalCapacities(corridorId, ctx, 150e6)).toEqual({
        importCapacityW: 60e6,
        exportCapacityW: 80e6,
      });
    },
  );

  it("quotes the player's share without modifying the regional corridor", () => {
    const access = effectiveCorridor("california-north", context(111))!;
    expect(access.capacityW).toBe(60e6);
    expect(access.buildCost).toBe(18e6);
    expect(access.annualOperatingCost).toBeCloseTo(325251.917, 2);
    expect(access.yearsToBuild).toBe(1.45);
    expect(corridorById(access.id)!.capacityW).toBe(500e6);
    const growingGame = { ...game(111), customers: 1e9 };
    expect(corridorsForGame(growingGame)).toEqual(corridorsForGame(game(111)));
  });

  it("does not inherit scenario access into custom games or another location", () => {
    const custom = {
      ...game(111),
      customScenario: { ...scenario(111), id: -1 },
    };
    expect(
      effectiveCorridor("california-north", accessContextForGame(custom))!
        .capacityW,
    ).toBe(750e6);
    expect(
      effectiveCorridor("california-north", {
        scenarioId: 111,
        locationId: "SF",
      })!.capacityW,
    ).toBe(750e6);
    expect(effectiveCorridor("missing", context(111))).toBeUndefined();
    expect(effectiveMarket("missing", context(111))).toBeUndefined();
    for (const id of [104, 105]) {
      expect(corridorsForGame(game(id))).toEqual([]);
      expect(intertiesEnabledForScenario(scenario(id), game(id).location)).toBe(
        false,
      );
    }
  });

  it("limits import to purchased access even when the line can carry more", () => {
    const ctx = context(100);
    const minute = 4 * MINUTES_PER_MONTH;
    const line = { corridorId: "california-north", capacityW: 225e6 };
    expect(neighborImportSupplyW(line.corridorId, ctx, minute, mild)).toBe(
      210e6,
    );
    expect(intertieImportLimitW(line, ctx, minute, mild)).toBe(210e6);
  });

  it("keeps tutorial scarcity binding", () => {
    const ctx = { ...context(112), tutorialSupplyLimitW: 150e6 };
    const limits = intertieOfferLimits(
      { corridorId: "california-north", capacityW: 750e6 },
      ctx,
      0,
      mild,
    );
    expect(limits.importLimitW).toBeCloseTo(120e6);
    expect(limits.marketImportLimitW).toBeCloseTo(120e6);
  });

  it("does not duplicate purchased rights across multiple paths to the same corridor", () => {
    const ctx = context(106);
    const offer = {
      ...intertieOfferLimits(
        { corridorId: "pjm-nyiso-new", capacityW: 30e6 },
        ctx,
        0,
        mild,
      ),
      pricePerMWh: 40,
    };
    const flows = allocateIntertieFlows([offer, offer], Infinity, 0).importedW;
    expect(flows[0] + flows[1]).toBeCloseTo(offer.accessImportLimitW!);
    expect(
      allocateIntertieFlows([offer, offer], 0, Infinity).exportedW.reduce(
        (a, b) => a + b,
        0,
      ),
    ).toBe(20e6);
  });
});

describe("shared neighbor supply and export demand", () => {
  it("adds separate access allocations without duplicating the regional pool", () => {
    const offers: IntertieOffer[] = [40, 80].map((accessImportLimitW, i) => ({
      marketId: "shared",
      marketImportLimitW: 100,
      accessId: `corridor-${i}`,
      accessImportLimitW,
      importLimitW: accessImportLimitW,
      exportLimitW: 0,
      pricePerMWh: 50,
    }));
    for (const ordered of [offers, [...offers].reverse()]) {
      const flows = allocateIntertieFlows(ordered, Infinity, 0).importedW;
      expect(flows.reduce((a, b) => a + b, 0)).toBe(100);
      flows.forEach((flow, i) =>
        expect(flow).toBeLessThanOrEqual(ordered[i].accessImportLimitW!),
      );
    }
  });
  const offers: IntertieOffer[] = [
    {
      marketId: "A",
      importLimitW: 70,
      exportLimitW: 70,
      marketImportLimitW: 100,
      marketExportLimitW: 90,
      pricePerMWh: 60,
    },
    {
      marketId: "A",
      importLimitW: 70,
      exportLimitW: 70,
      marketImportLimitW: 100,
      marketExportLimitW: 90,
      pricePerMWh: 40,
    },
    {
      marketId: "B",
      importLimitW: 80,
      exportLimitW: 80,
      marketImportLimitW: 40,
      marketExportLimitW: 30,
      pricePerMWh: 50,
    },
  ];
  it("exhausts each market only once, in stable line order", () => {
    expect(allocateIntertieFlows(offers, Infinity, 0).importedW).toEqual([
      70, 30, 40,
    ]);
    expect(allocateIntertieFlows(offers, 0, Infinity).exportedW).toEqual([
      70, 20, 30,
    ]);
    expect(allocateIntertieFlows(offers, 90, 0).importedW).toEqual([70, 20, 0]);
  });
  it("breaks equal-price ties in stable line order without duplicating the budget", () => {
    const tied = offers
      .slice(0, 2)
      .map((offer) => ({ ...offer, pricePerMWh: 50 }));
    expect(allocateIntertieFlows(tied, 150, 0).importedW).toEqual([70, 30]);
    expect(allocateIntertieFlows(tied, 0, 150).exportedW).toEqual([70, 20]);
  });
});
