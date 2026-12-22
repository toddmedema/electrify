import { createGame } from "../testing/Simulator";
import { regionalMapViews } from "./RegionalMap";

it("shows independent municipalities across Delhi's opening board", () => {
  const game = createGame({ scenarioId: 115, seed: 931 });
  const towns = regionalMapViews(game).filter((view) => view.acquisitionId);
  expect(towns.map(({ tile }) => tile.city?.name)).toEqual(
    expect.arrayContaining([
      "Gurugram",
      "Noida",
      "Ghaziabad",
      "Faridabad",
      "Meerut",
      "Rohtak",
    ]),
  );
  for (const { owned, tile, utilityId, acquisitionId } of towns) {
    expect(owned).toBe(false);
    expect(tile.terrain).toBe("city");
    expect(utilityId).toBe(acquisitionId);
  }
});
