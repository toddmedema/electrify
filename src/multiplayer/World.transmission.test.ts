import "../Store";
import cloneDeep from "lodash.clonedeep";
import { DEMAND_TYPES } from "../data/DemandProfiles";
import { TICK_MINUTES } from "../Constants";
import { currentTick } from "../helpers/GameSelectors";
import {
  intertieContextForGame,
  intertieOfferLimits,
} from "../helpers/Transmission";
import { loadSimData } from "../testing/SimData";
import { coopSeats } from "../testing/MultiplayerFixtures";
import { applyCommand, createWorld, stepWorld } from "./World";

function ready(keepNative = false) {
  loadSimData("LA");
  const world = createWorld(
    { scenarioId: 111, difficulty: "Employee" },
    coopSeats(4),
    "regional-budget",
    "epoch",
  );
  world.grids.forEach((grid) => {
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
it.each(["paused", "unbuilt"] as const)(
  "gives a %s physical connection no imports or reserve in an intertie scenario",
  (status) => {
    const world = ready();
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

it("preserves native generator reserves when physical connections have no headroom", () => {
  const world = ready(true);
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
