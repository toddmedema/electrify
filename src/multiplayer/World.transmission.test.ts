import "../Store";
import cloneDeep from "lodash.clonedeep";
import { DEMAND_TYPES } from "../data/DemandProfiles";
import { UTILITY_AREAS } from "../data/UtilityExpansion";
import { TICK_MINUTES, TICKS_PER_HOUR, GAME_TO_REAL_YEARS } from "../Constants";
import {
  agreementYearMinute,
  connectionAgreements,
  powerAgreementQuote,
} from "../helpers/PowerAgreements";
import { getDateFromMinute } from "../helpers/DateTime";
import { currentTick } from "../helpers/GameSelectors";
import { entitlementSources } from "../helpers/Expansion";
import * as Transmission from "../helpers/Transmission";
import {
  intertieContextForGame,
  intertieOfferLimits,
  physicalNeighborImportSupplyW,
  type IntertieReservation,
} from "../helpers/Transmission";
import { customerMarketSizeAt } from "../helpers/Customers";
import { loadSimData } from "../testing/SimData";
import { coopSeats } from "../testing/MultiplayerFixtures";
import {
  applyCommand,
  checkpointWorld,
  createWorld,
  restoreWorld,
  stepWorld,
} from "./World";
import { ViewPublication } from "./ViewPublication";

function ready(keepNative = false, physical = false) {
  loadSimData(physical ? "LA" : UTILITY_AREAS.champlain.location);
  const world = createWorld(
    { scenarioId: physical ? 111 : 116, difficulty: "Employee" },
    coopSeats(4),
    "regional-budget",
    "epoch",
  );
  world.grids.forEach((grid) => {
    grid.transmission!.inheritedAgreementTerms = 2;
    if (!keepNative) grid.facilities = [];
  });
  for (const seat of world.seats)
    expect(
      applyCommand(world, seat.id, {
        matchId: world.matchId,
        epoch: world.epoch,
        sequence: 1,
        command: { kind: "ready" },
      }),
    ).toBeUndefined();
  return world;
}
function setNextDemand(world: ReturnType<typeof ready>, watts: number) {
  for (const grid of world.grids) {
    const tick =
      grid.timeline.find((t) => t.minute === grid.date.minute + TICK_MINUTES) ??
      grid.timeline.at(-1)!;
    tick.demandW = watts;
    DEMAND_TYPES.forEach((type) => {
      tick.demandByType[type] = type === "Residential" ? watts : 0;
    });
  }
}
function regionalBudget(world: ReturnType<typeof ready>) {
  const grid = world.grids[0],
    tick = currentTick(grid)!;
  return physicalNeighborImportSupplyW(
    "vt-champlain-regional",
    intertieContextForGame(grid),
    tick.minute,
    tick,
  );
}
function assertFeasible(world: ReturnType<typeof ready>) {
  let totalImportsW = 0,
    totalReserveW = 0,
    totalAvailableW = 0;
  const reserved: IntertieReservation[] = [];
  for (const grid of world.grids) {
    const tick = currentTick(grid)!;
    // The refreshed month-opening frame has supply readiness, but no elapsed delivery yet.
    const opening = tick.minute === grid.timeline[0].minute;
    const sources = entitlementSources(grid, tick, reserved, true);
    reserved.push(
      ...sources.map((source) => ({
        offer: source.offer,
        watts: source.capacityW,
      })),
    );
    const capacityW = sources.reduce(
      (sum, source) => sum + source.capacityW,
      0,
    );
    expect(tick.entitlementImportCapacityW).toBeCloseTo(capacityW, 5);
    expect(tick.entitlementImportedW).toBe(tick.importedW);
    expect(tick.importedW).toBeGreaterThanOrEqual(0);
    expect(tick.importedW).toBeLessThanOrEqual(tick.demandW);
    expect(tick.supplyW).toBeCloseTo(tick.importedW!, 5);
    expect(tick.exportedW).toBe(0);
    expect(
      grid.transmission!.lines.every((line) =>
        line.corridorId.startsWith("peer:"),
      ),
    ).toBe(true);
    expect(tick.importedW! + Math.max(0, tick.reserveW!)).toBeLessThanOrEqual(
      capacityW + 1e-5,
    );
    expect(tick.availableSupplyW).toBeLessThanOrEqual(capacityW + 1e-5);
    expect(tick.availableSupplyW).toBeGreaterThanOrEqual(tick.supplyW);
    for (const source of sources) {
      const available = tick.agreementAvailableMWh?.[source.id] ?? 0;
      const useful = tick.agreementUsefulMWh?.[source.id] ?? 0;
      expect(available).toBeCloseTo(
        opening
          ? 0
          : ((source.capacityW / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS) / 1e6,
        6,
      );
      expect(useful).toBeGreaterThanOrEqual(0);
      expect(useful).toBeLessThanOrEqual(available);
    }
    const unusedCost = Object.entries(tick.agreementAvailableMWh ?? {}).reduce(
      (sum, [id, available]) => {
        const source = connectionAgreements(grid, "champlain").find(
          (entry) => entry.id === id,
        )!;
        return (
          sum +
          (available - (tick.agreementUsefulMWh?.[id] ?? 0)) * source.priceToday
        );
      },
      0,
    );
    if (!opening)
      expect(tick.agreementUnusedExpenses).toBeCloseTo(unusedCost, 5);
    expect(
      tick.expensesImports - (tick.agreementUnusedExpenses ?? 0),
    ).toBeCloseTo(
      (((tick.importedW! / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS) / 1e6) *
        tick.marketPricePerMWh!,
      5,
    );
    expect(tick.importedKgco2e).toBeCloseTo(
      (((tick.importedW! / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS) / 1e6) *
        tick.importKgco2ePerMWh!,
      5,
    );
    totalImportsW += tick.importedW!;
    totalReserveW += Math.max(0, tick.reserveW!);
    totalAvailableW += tick.availableSupplyW!;
  }
  expect(totalImportsW).toBeLessThanOrEqual(regionalBudget(world) + 1e-5);
  expect(totalImportsW + totalReserveW).toBeLessThanOrEqual(
    regionalBudget(world) + 1e-5,
  );
  expect(totalAvailableW).toBeLessThanOrEqual(regionalBudget(world) + 1e-5);
}

it.each(["NONE", "SHORTAGES", "SHORTAGES_AND_STORAGE"] as const)(
  "allocates finite supplier commitments once across four companies buying %s",
  (buyingRule) => {
    const world = ready();
    world.grids.forEach((grid) => {
      grid.transmission!.buyingRule = buyingRule;
    });
    setNextDemand(world, 100e6);
    stepWorld(world);
    for (const grid of world.grids)
      expect(currentTick(grid)!.importedW).toBe(
        Math.min(100e6, currentTick(grid)!.entitlementImportCapacityW!),
      );
    expect(currentTick(world.grids[0])!.importedW).toBe(100e6);
    expect(currentTick(world.grids.at(-1)!)!.supplyW).toBeLessThan(100e6);
    assertFeasible(world);
    const available = world.grids.reduce(
      (sum, grid) => sum + currentTick(grid)!.availableSupplyW!,
      0,
    );
    expect(available).toBeLessThanOrEqual(regionalBudget(world) + 1e-5);
    expect(available).toBeGreaterThan(0);
  },
);

it.each(["paused", "unbuilt"] as const)(
  "gives a %s physical connection no imports or reserve in an intertie scenario",
  (status) => {
    const world = ready(false, true);
    for (const grid of world.grids)
      for (const line of grid.transmission!.lines)
        if (line.corridorId.startsWith("peer:")) line.paused = true;
    const line = world.grids[0].transmission!.lines.find(
      (entry) => entry.corridorId === "california-north",
    )!;
    line.currentFlowW = 0;
    if (status === "paused") line.paused = true;
    else line.yearsToBuildLeft = 1;
    setNextDemand(world, 100e6);
    stepWorld(world);
    expect(currentTick(world.grids[0])!.importedW).toBe(0);
    expect(currentTick(world.grids[0])!.availableSupplyW).toBe(0);
    expect(currentTick(world.grids[0])!.reserveW).toBe(-100e6);
    expect(currentTick(world.grids[1])!.importedW).toBeGreaterThan(0);
    for (const grid of world.grids) {
      const tick = currentTick(grid)!;
      const limitsW = grid.transmission!.lines.reduce((sum, connection) => {
        const limits = intertieOfferLimits(
          connection,
          intertieContextForGame(grid),
          tick.minute,
          tick,
        );
        expect(Math.abs(connection.currentFlowW)).toBeLessThanOrEqual(
          connection.yearsToBuildLeft > 0 ? 0 : limits.importLimitW + 1e-5,
        );
        return (
          sum + (connection.yearsToBuildLeft > 0 ? 0 : limits.importLimitW)
        );
      }, 0);
      expect(tick.importedW).toBeGreaterThanOrEqual(0);
      expect(tick.importedW! + Math.max(0, tick.reserveW!)).toBeLessThanOrEqual(
        limitsW + 1e-5,
      );
      expect(tick.availableSupplyW).toBeLessThanOrEqual(limitsW + 1e-5);
    }
  },
);

it("rejects valley wire commands without changing supplier deliveries or cash", () => {
  const world = ready();
  const comparison = cloneDeep(world);
  const line = world.grids[0].transmission!.lines[0];
  for (const [index, action] of [
    {
      name: "buildTransmissionLine",
      payload: { corridorId: "vt-champlain-regional", financed: true },
    },
    {
      name: "upgradeTransmissionLine",
      payload: { corridorId: line.corridorId, financed: true },
    },
    { name: "togglePauseTransmissionLine", payload: line.id },
  ].entries()) {
    expect(
      applyCommand(world, "0", {
        matchId: world.matchId,
        epoch: world.epoch,
        sequence: index + 2,
        command: { kind: "action", ...action },
      }),
    ).toBeDefined();
  }
  expect(JSON.stringify(world.grids)).toBe(JSON.stringify(comparison.grids));
  setNextDemand(world, 100e6);
  setNextDemand(comparison, 100e6);
  stepWorld(world);
  stepWorld(comparison);
  expect(JSON.stringify(world.grids.map(currentTick))).toBe(
    JSON.stringify(comparison.grids.map(currentTick)),
  );
  assertFeasible(world);
});

it("preserves native generator reserves when physical connections have no headroom", () => {
  const world = ready(true, true);
  for (const grid of world.grids)
    for (const line of grid.transmission!.lines) line.paused = true;
  setNextDemand(world, 1e6);
  const native = cloneDeep(world);
  native.grids.forEach((grid) => {
    delete grid.transmission;
  });
  stepWorld(world);
  stepWorld(native);
  world.grids.forEach((grid, i) => {
    const tick = currentTick(grid)!,
      comparison = currentTick(native.grids[i])!;
    expect(tick.importedW).toBe(0);
    expect(tick.reserveW).toBeGreaterThan(0);
    expect(tick.availableSupplyW).toBeGreaterThan(tick.supplyW);
    expect(tick.reserveW).toBe(comparison.reserveW);
    expect(tick.availableSupplyW).toBe(comparison.availableSupplyW);
  });
});

it("keeps the refreshed month-opening imports within the shared regional budget", () => {
  const world = ready();
  for (let tick = 0; tick < 95; tick++) stepWorld(world);
  expect(world.grids[0].date.minute).toBe(1425);
  for (const grid of world.grids) {
    expect(180000).toBeLessThanOrEqual(
      customerMarketSizeAt(grid.customerMarketSize, grid.date.minute),
    );
    currentTick(grid)!.customers = 180000;
  }
  const replay = cloneDeep(world);
  stepWorld(world);
  stepWorld(replay);
  expect(world.grids.map((g) => g.date.minute)).toEqual([
    1440, 1440, 1440, 1440,
  ]);
  assertFeasible(world);
  world.grids.forEach((grid, i) => {
    expect(currentTick(grid)).toEqual(currentTick(replay.grids[i]));
    expect(grid.transmission!.lines).toEqual(
      replay.grids[i].transmission!.lines,
    );
    expect(currentTick(grid)!.customers).toBeLessThanOrEqual(
      customerMarketSizeAt(grid.customerMarketSize, grid.date.minute),
    );
  });
});

it("assigns finite supplier-ready commitments once independently from consumption", () => {
  const world = ready();
  setNextDemand(world, 0);
  const consuming = cloneDeep(world);
  setNextDemand(consuming, 100e6);
  stepWorld(world);
  stepWorld(consuming);
  const available = (grid: (typeof world.grids)[number]) =>
    Object.values(currentTick(grid)!.agreementAvailableMWh ?? {}).reduce(
      (sum, value) => sum + value,
      0,
    );
  expect(consuming.grids.map(available)).toEqual(world.grids.map(available));
  const totalMWh = world.grids.reduce((sum, grid) => sum + available(grid), 0);
  expect(totalMWh).toBeCloseTo(
    ((regionalBudget(world) / TICKS_PER_HOUR) * GAME_TO_REAL_YEARS) / 1e6,
    5,
  );
  world.grids.forEach((grid) => {
    expect(currentTick(grid)!.importedW).toBe(0);
    expect(currentTick(grid)!.exportedW).toBe(0);
  });
  expect(currentTick(consuming.grids[0])!.importedW).toBeGreaterThan(0);
  assertFeasible(world);
  assertFeasible(consuming);
});

function mixedAgreementWorld(termsVersion: 1 | 2) {
  const world = ready();
  for (const grid of world.grids) {
    const signingMinute = agreementYearMinute(2018);
    grid.date = getDateFromMinute(signingMinute, grid.startingYear);
    grid.timeline.forEach((frame) => (frame.minute += signingMinute));
    const quote = powerAgreementQuote(grid, "champlain-nuclear", 3, 10)!;
    expect(quote).toBeDefined();
    grid.transmission!.acceptedAgreements = [quote.receipt];
    grid.transmission!.inheritedAgreementTerms = termsVersion;
    grid.transmission!.buyingRule = "NONE";
    const start = agreementYearMinute(2020);
    grid.date = getDateFromMinute(start + 16 * 60 + 45, grid.startingYear);
    grid.monthlyHistory = Array.from(
      { length: 180 },
      () => ({ year: 2019, month: 12 }) as (typeof grid.monthlyHistory)[number],
    );
    grid.timeline.forEach((frame) => (frame.minute += start - signingMinute));
    grid.objectiveProgress = undefined;
  }

  return world;
}

function stepMixedAgreementWorld(
  world: ReturnType<typeof ready>,
  firstDemandW: number,
  otherDemandW: number,
) {
  world.grids.forEach((grid, i) => {
    const next =
      grid.timeline.find(
        (frame) => frame.minute === grid.date.minute + TICK_MINUTES,
      ) ?? grid.timeline.at(-1)!;
    next.temperatureC = -30;
    const demandW = i === 0 ? firstDemandW : otherDemandW;
    next.demandW = demandW;
    next.demandByType = { ...next.demandByType };
    DEMAND_TYPES.forEach((type) => {
      next.demandByType[type] = type === "Residential" ? demandW : 0;
    });
  });
  stepWorld(world);
}

it("keeps the partially supplied co-op company's firm invoices independent of Fleet order at zero demand", () => {
  const base = mixedAgreementWorld(2);
  const moved = cloneDeep(base);
  stepMixedAgreementWorld(base, 0, 0);
  const v2 = "champlain-quebec",
    v3 = "champlain-nuclear:0";
  const hours = GAME_TO_REAL_YEARS / TICKS_PER_HOUR;
  const partial = base.grids.findIndex((grid) => {
    const available = currentTick(grid)!.agreementAvailableMWh!;
    return (
      available[v2] > 0 && available[v2] + available[v3] < 152 * hours - 1e-6
    );
  });
  expect(partial).toBeGreaterThanOrEqual(0);
  expect(
    applyCommand(moved, moved.seats[partial].id, {
      matchId: moved.matchId,
      epoch: moved.epoch,
      sequence: 2,
      command: {
        kind: "action",
        name: "reprioritizePowerAgreement",
        payload: { id: v3, targetId: v2, place: "before" },
      },
    }),
  ).toBeUndefined();
  stepMixedAgreementWorld(moved, 0, 0);
  let availableMWh = 0;
  for (const [i, grid] of moved.grids.entries()) {
    const now = currentTick(grid)!;
    const original = currentTick(base.grids[i])!;
    expect(now.importedW).toBe(0);
    expect(now.agreementImportedW).toMatchObject({ [v2]: 0, [v3]: 0 });
    expect(now.agreementAvailableMWh).toEqual(original.agreementAvailableMWh);
    expect(now.agreementPayments).toEqual(original.agreementPayments);
    availableMWh +=
      now.agreementAvailableMWh![v2] + now.agreementAvailableMWh![v3];
  }
  expect(availableMWh).toBeCloseTo((regionalBudget(base) / 1e6) * hours, 6);
  const v2Rate = connectionAgreements(base.grids[partial], "champlain").find(
    (offer) => offer.id === v2,
  )!.priceToday;
  for (let i = 0; i < 7 * TICKS_PER_HOUR; i++) {
    stepMixedAgreementWorld(base, 0, 0);
    stepMixedAgreementWorld(moved, 0, 0);
  }
  expect(moved.grids[partial].date.minute).toBe(
    agreementYearMinute(2020) + 1440,
  );
  const baseBills = base.grids[partial].transmission!.agreementAccounts!;
  const movedBills = moved.grids[partial].transmission!.agreementAccounts!;
  for (const account of baseBills) {
    const bill = movedBills.find(
      (other) => other.agreementId === account.agreementId,
    )!.months[0];
    expect(bill).toEqual(account.months[0]);
    expect(bill.usefulMWh).toBe(0);
    expect(bill.payment).toBeCloseTo(
      account.termsVersion === 2
        ? bill.availableMWh * v2Rate
        : bill.availableValue! * 0.7,
      6,
    );
  }
});

it.each([
  [2, 0, 1e9],
  [1, 4, 1e9],
  [1, 1, 1e9],
  [1, 1, 0],
] as const)(
  "protects firm supply with v%i, %i seats ranking legacy first and %i W of first-seat demand",
  (termsVersion, reorderedSeats, firstDemandW) => {
    const price = jest
      .spyOn(Transmission, "adjacentMarketPricePerMWh")
      .mockReturnValue(20);
    try {
      const world = mixedAgreementWorld(termsVersion);
      for (const seat of world.seats.slice(0, reorderedSeats)) {
        expect(
          applyCommand(world, seat.id, {
            matchId: world.matchId,
            epoch: world.epoch,
            sequence: 2,
            command: {
              kind: "action",
              name: "reprioritizePowerAgreement",
              payload: {
                id: "champlain-quebec",
                targetId: "champlain-nuclear:0",
                place: "before",
              },
            },
          }),
        ).toBeUndefined();
      }
      stepMixedAgreementWorld(world, firstDemandW, 1e9);
      let remainingW = regionalBudget(world);
      const originalPoolW = remainingW;
      const energyPerW = GAME_TO_REAL_YEARS / TICKS_PER_HOUR / 1e6;
      expect(originalPoolW).toBeLessThan(4 * (57e6 + 95e6));
      // With legacy terms, each firm block is promised before any pay-as-delivered purchase.
      expect(originalPoolW).toBeLessThan(4 * 95e6);
      for (const [i, grid] of world.grids.entries()) {
        const now = currentTick(grid)!;
        expect(now.minute).toBe(agreementYearMinute(2020) + 17 * 60);
        const sources = connectionAgreements(grid, "champlain");
        const first = sources.find(
          (source) => source.termsVersion === termsVersion && source.active,
        )!;
        const v3 = sources.find(
          (source) => source.termsVersion === 3 && source.active,
        )!;
        expect(v3.priceToday).toBeLessThan(first.priceToday);
        const fixedW = termsVersion === 2 ? Math.min(57e6, remainingW) : 0;
        remainingW -= fixedW;
        const minimumW = Math.min(95e6, remainingW);
        remainingW -= minimumW;
        const legacyFirst = i < reorderedSeats;
        const firstW =
          termsVersion === 2
            ? fixedW
            : legacyFirst
              ? Math.min(57e6, minimumW)
              : 0;
        const firmDeliveryW =
          termsVersion === 1 && legacyFirst ? minimumW - firstW : minimumW;
        const consuming = i !== 0 || firstDemandW > 0;
        const usedFirstW = consuming ? firstW : 0;
        const usedFirmW = consuming ? firmDeliveryW : 0;
        expect(now.agreementAvailableMWh?.[first.id] ?? 0).toBeCloseTo(
          firstW * energyPerW,
          6,
        );
        expect(now.agreementUsefulMWh?.[first.id] ?? 0).toBeCloseTo(
          usedFirstW * energyPerW,
          6,
        );
        expect(now.agreementAvailableMWh?.[v3.id] ?? 0).toBeCloseTo(
          minimumW * energyPerW,
          6,
        );
        expect(now.agreementUsefulMWh?.[v3.id] ?? 0).toBeCloseTo(
          usedFirmW * energyPerW,
          6,
        );
        expect(now.importedW).toBeCloseTo(usedFirstW + usedFirmW, 5);
        expect(now.importedW!).toBeLessThanOrEqual(
          UTILITY_AREAS.champlain.sourceInterfaceW,
        );
      }
      expect(
        world.grids.reduce(
          (sum, grid) => sum + currentTick(grid)!.importedW!,
          0,
        ),
      ).toBeLessThanOrEqual(originalPoolW + 1e-5);
      expect(remainingW).toBeCloseTo(0, 5);
    } finally {
      price.mockRestore();
    }
  },
);

it("publishes signed terms and current minimum-payment history to each owning renderer", () => {
  const world = ready();
  for (const grid of world.grids) {
    const minute = agreementYearMinute(2018);
    grid.date = getDateFromMinute(minute, grid.startingYear);
    grid.timeline.forEach((tick) => {
      tick.minute += minute;
    });
    grid.objectiveProgress = undefined;
  }
  const quote = powerAgreementQuote(world.grids[0], "champlain-nuclear")!;
  expect(quote).toBeDefined();
  expect(
    applyCommand(world, "0", {
      matchId: world.matchId,
      epoch: world.epoch,
      sequence: 2,
      command: {
        kind: "action",
        name: "acceptPowerAgreement",
        payload: { blockId: quote.id, quoteKey: quote.quoteKey },
      },
    }),
  ).toBeUndefined();
  setNextDemand(world, 0);
  stepWorld(world);
  const publication = new ViewPublication();
  publication.request(world, 0, { force: true });
  const views = publication.take(world, 0);
  expect(views["0"].game!.transmission!.acceptedAgreements).toEqual([
    quote.receipt,
  ]);
  expect(currentTick(views["0"].game!)!.expensesImports).toBeGreaterThan(0);
  expect(views["0"].game!.transmission!.agreementAccounts).toBeDefined();
  expect(
    views["0"].game!.transmission!.agreementAccounts!.length,
  ).toBeGreaterThan(0);
  for (const [index, grid] of world.grids.entries()) {
    const published = views[String(index)].game!;
    expect(published.transmission!.inheritedAgreementTerms).toBe(2);
    expect(published.transmission!.agreementAccounts).toEqual(
      grid.transmission!.agreementAccounts,
    );
    expect(published.transmission!.agreementAccounts ?? []).not.toBe(
      grid.transmission!.agreementAccounts,
    );
  }
  expect(views["1"].game!.transmission!.acceptedAgreements).toBeUndefined();
});

it("applies agreement priority to the owning grid and restores it from a shared checkpoint", () => {
  const world = ready(true);
  const command = {
    kind: "action",
    name: "reprioritizePowerAgreement",
    payload: {
      id: "champlain-quebec",
      targetId: "champlain-nuclear",
      place: "before",
    },
  } as const;
  const envelope = {
    matchId: world.matchId,
    epoch: world.epoch,
    sequence: 2,
  };
  expect(
    applyCommand(world, "0", {
      ...envelope,
      command: { ...command, payload: { ...command.payload, id: "missing" } },
    }),
  ).toMatch(/trade/);
  expect(
    applyCommand(world, "0", { ...envelope, sequence: 3, command }),
  ).toBeUndefined();
  const order = ["champlain-quebec", "champlain-nuclear"];
  expect(world.grids[0].transmission!.agreementDispatchOrder).toEqual(order);
  expect(world.grids[1].transmission!.agreementDispatchOrder).toBeUndefined();
  const restored = restoreWorld(
    checkpointWorld(world),
    "agreement-order-resume",
  );
  expect(restored?.grids[0].transmission!.agreementDispatchOrder).toEqual(
    order,
  );
});

it("reserves a later company's useful agreement delivery before an earlier company's spot demand", () => {
  const world = ready();
  setNextDemand(world, 100e6);
  world.grids[0].timeline[1].demandW = 300e6;
  stepWorld(world);
  expect(currentTick(world.grids[1])!.entitlementImportedW).toBe(100e6);
  assertFeasible(world);
});

it("closes shared v3 monthly minima once and restores a midmonth checkpoint identically", () => {
  const world = ready();
  for (const grid of world.grids) {
    grid.transmission!.inheritedAgreementTerms = 3;
    grid.transmission!.buyingRule = "NONE";
  }
  for (let i = 0; i < 48; i++) {
    setNextDemand(world, 0);
    stepWorld(world);
    world.grids.forEach((grid) => {
      expect(currentTick(grid)!.importedW).toBe(0);
      expect(currentTick(grid)!.importedKgco2e).toBe(0);
    });
  }
  const checkpoint = JSON.parse(JSON.stringify(checkpointWorld(world)));
  const restored = restoreWorld(checkpoint, "monthly-resume");
  for (const seat of restored.seats) {
    expect(
      applyCommand(restored, seat.id, {
        matchId: restored.matchId,
        epoch: restored.epoch,
        sequence: 1,
        command: { kind: "ready" },
      }),
    ).toBeUndefined();
  }
  for (let i = 0; i < 47; i++) {
    setNextDemand(world, 0);
    setNextDemand(restored, 0);
    stepWorld(world);
    stepWorld(restored);
    for (const match of [world, restored])
      match.grids.forEach((grid) => {
        expect(currentTick(grid)!.importedW).toBe(0);
        expect(currentTick(grid)!.importedKgco2e).toBe(0);
      });
  }
  for (const match of [world, restored]) {
    setNextDemand(match, 0);
    stepWorld(match);
  }
  expect(world.grids[0].date.minute).toBe(1440);
  for (const [index, grid] of world.grids.entries()) {
    const accounts = grid.transmission!.agreementAccounts!;
    expect(accounts.length).toBeGreaterThan(0);
    expect(restored.grids[index].transmission!.agreementAccounts).toEqual(
      accounts,
    );
    expect(currentTick(restored.grids[index])!.cash).toBe(
      currentTick(grid)!.cash,
    );
    for (const account of accounts) {
      expect(account.accountedThroughMinute).toBe(1440);
      expect(account.months[0].payment).toBeCloseTo(
        account.months[0].availableValue! * 0.7,
        6,
      );
      expect(account.months[0].usefulMWh).toBe(0);
    }
  }
  const closed = cloneDeep(
    world.grids.map((grid) =>
      grid.transmission!.agreementAccounts!.map((account) => account.months[0]),
    ),
  );
  stepWorld(world);
  expect(
    world.grids.map((grid) =>
      grid.transmission!.agreementAccounts!.map((account) => account.months[0]),
    ),
  ).toEqual(closed);
});
