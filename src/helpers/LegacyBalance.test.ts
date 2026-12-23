import { createGame } from "../testing/Simulator";
import { regionalMapViews } from "./RegionalMap";
import { regionalConnectionQuotes } from "./RegionalConnections";
import { goldenGateCrossing } from "../components/base/MapLandmarks";
import { terrainLabel } from "../data/TerrainLabels";
import { LEGACY_SCENARIOS } from "../data/LegacyCampaign";
import {
  EMPTY_HISTORY,
  getDateFromMinute,
  MINUTES_PER_MONTH,
} from "./DateTime";
import { computeScoreBreakdown } from "./Scoring";

const opening = () =>
  createGame({ scenarioId: 117, seed: 611, difficulty: "Manager" });
test("First Light can afford a line from its opening budget", () => {
  const game = opening();
  const prices = [...regionalConnectionQuotes(game).values()].map(
    (q) => q.price,
  );
  expect(Math.min(...prices)).toBeLessThan(game.campaign!.openingCash / 2);
});
test("San Francisco starts small and grows by one or two city tiles per CEO", () => {
  const game = opening();
  let count = 0;
  for (const scenario of LEGACY_SCENARIOS) {
    const current = regionalMapViews({
      ...game,
      scenarioId: scenario.id,
    }).filter(({ tile }) => tile.terrain === "city").length;
    expect(current - count).toBeGreaterThanOrEqual(1);
    expect(current - count).toBeLessThanOrEqual(2);
    count = current;
  }
});
test("the crossing stays reserved and unnamed until 1937", () => {
  const game = opening();
  for (const year of [1936, 1937]) {
    const views = regionalMapViews({
      ...game,
      scenarioId: 119,
      date: getDateFromMinute((year - 1882) * 12 * MINUTES_PER_MONTH, 1882),
    });
    const gate = views.find(({ tile }) => tile.q === 0 && tile.r === -1)!;
    expect(gate.reserved).toBe(true);
    expect(Boolean(goldenGateCrossing(views.map((v) => v.tile)))).toBe(
      year >= 1937,
    );
    expect(terrainLabel(gate.tile)).toBe(
      year >= 1937 ? "Golden Gate Bridge" : "Ocean",
    );
  }
});
test("supplying the first GWh counts toward service and missed demand hurts", () => {
  const score = (demandWh: number) =>
    computeScoreBreakdown(
      LEGACY_SCENARIOS[0],
      { ...EMPTY_HISTORY, supplyWh: 1e9, demandWh },
      0,
    ).service!;
  expect(score(1e9)).toBeGreaterThan(0);
  expect(score(1.5e9)).toBeLessThan(0);
});
test("the inherited steam unit covers opening load but needs help for the first growth wave", () => {
  const game = opening();
  const peakW = game.campaign!.peakMW * 1e6;
  expect(game.facilities[0].peakW).toBeGreaterThan(peakW);
  expect(game.facilities[0].peakW).toBeLessThan(peakW * 1.35);
});
