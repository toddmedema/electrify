import { regionalMapViews } from "../../helpers/RegionalMap";
import { createGame } from "../../testing/Simulator";
import { citySizeLabel } from "./TerritoryTileFacts";
import {
  territoryTileLabel,
  compactTownLabels,
  tilePurchaseBenefitLabel,
  territoryPeerColors,
} from "./TerritoryMapLayout";

it("gives all other companies distinct borders even when seat hashes collide", () => {
  const colors = territoryPeerColors(["1", "4", "7"]);
  expect(new Set(Object.values(colors)).size).toBe(3);
  expect(territoryPeerColors(["7", "1", "4", "1"])).toEqual(colors);
});

it("labels each city by size and connects mixed service accounts with one customer label", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const cities = regionalMapViews(game)
    .map(({ tile }) => tile)
    .filter((tile) => tile.city);
  expect(cities.length).toBeGreaterThan(1);
  for (const tile of cities) {
    expect(territoryTileLabel(tile)).toContain(
      tile.city!.name ?? citySizeLabel(tile.city!.size),
    );
    expect(territoryTileLabel(tile)).not.toMatch(/residential|industrial/i);
  }
  expect(
    tilePurchaseBenefitLabel({ benefit: "residential", customers: 16000 }),
  ).toBe("16k customers");
  expect(
    tilePurchaseBenefitLabel({ benefit: "industrial", customers: 400 }),
  ).toBe("400 customers");
});

it("keeps crowded towns selectable and reveals their names on selection or zoom", () => {
  const city = regionalMapViews(
    createGame({ scenarioId: 116, seed: 188 }),
  ).find(({ tile }) => tile.city)!.tile;
  const towns = [0, 1, 2].map((q) => ({
    tile: { ...city, id: `frontier:${q}:0` as const, q, r: 0 },
    utilityId: q ? `mun-${q}` : "home",
  }));
  const labels = (scale: number, selected?: typeof city.id) =>
    compactTownLabels(towns, scale, selected);
  expect(labels(0.25)).toContain(towns[1].tile.id);
  expect(labels(0.25, towns[1].tile.id)).not.toContain(towns[1].tile.id);
  expect(labels(2).size).toBe(0);
  expect(labels(0.25)).not.toContain(towns[0].tile.id);
});
