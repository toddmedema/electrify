import { acquisitionMarketFor } from "./UtilityMarket";
import catalog from "../../public/data/neighbor-cities-v1.json";
import { getSimLocation, simCities } from "../testing/SimData";
import { acquisitionQuote, includesWaterLink } from "./Expansion";
import { neighborCities } from "./NeighborCities";
import { isCityTerrain } from "./CityTerrain";
import { createGame } from "../testing/Simulator";
import { openingMunicipalities, regionalMapViews } from "./RegionalMap";

it("shows independent municipalities across Delhi's opening board", () => {
  const game = createGame({ scenarioId: 115, seed: 931 });
  const towns = regionalMapViews(game).filter((view) => view.acquisitionId);
  expect(towns.map(({ tile }) => tile.city?.name)).toEqual(
    expect.arrayContaining(["Meerut", "Rohtak"]),
  );
  for (const { owned, tile, utilityId, acquisitionId } of towns) {
    expect(owned).toBe(false);
    expect(tile.terrain).toBe("city");
    expect(utilityId).toBe(acquisitionId);
  }
});

it("offers a cable with a visible island purchase and keeps the seller off the grid until closing", () => {
  const game = {
    ...createGame({ scenarioId: 115, seed: 931 }),
    location: getSimLocation("Singapore")!,
    facilities: [],
  };
  const views = regionalMapViews(game);
  const seller = views.find((view) => view.tile.city?.name === "Johor Bahru")!;
  expect(seller.owned).toBe(false);
  expect(includesWaterLink(game, seller.acquisitionId!)).toBe(true);
  expect(
    acquisitionQuote(game, seller.acquisitionId!)?.customers,
  ).toBeGreaterThan(0);
  const beyond = neighborCities(game.location).find(
    (city) =>
      city.acrossWater && !views.some((view) => view.acquisitionId === city.id),
  )!;
  expect(acquisitionQuote(game, beyond.id)).toBeUndefined();
});

const locations = simCities();
it("covers the shipped weather catalog, including empty remote regions", () => {
  expect(Object.keys(catalog).sort()).toEqual(
    locations.map((city) => city.id).sort(),
  );
  expect(
    locations
      .filter((city) => !neighborCities(city).length)
      .map((city) => city.id),
  ).toEqual(["Iqaluit"]);
});

it.each(
  Array.from({ length: Math.ceil(locations.length / 10) }, (_, batch) => batch),
)(
  "keeps named seats and independent ownership through ring 18, group %i",
  (batch) => {
    const opening = createGame({ scenarioId: 115, seed: 931 });
    for (const location of locations.slice(batch * 10, batch * 10 + 10)) {
      const original = {
        ...opening,
        location,
        facilities: [],
        municipalUtilities: undefined,
      };
      const owned = new Set(
        regionalMapViews(original)
          .filter((view) => view.owned)
          .map((view) => view.tile.id as string),
      );
      const cities = neighborCities(location).filter(
        (city) => !owned.has(`frontier:${city.q}:${city.r}`),
      );
      // Exercise the full board without buying any municipality.
      const game = {
        ...original,
        municipalUtilities: openingMunicipalities(original),
        regionalConnections: [
          {
            tileId: "frontier:18:0" as const,
            connectionDistance: 18,
            minute: 0,
            price: 1,
            connectionMinute: 0,
          },
        ],
      };
      const views = regionalMapViews(game);
      const sellers = new Map(
        views
          .filter((view) => view.acquisitionId)
          .map((view) => [view.acquisitionId, view]),
      );
      expect([location.id, sellers.size]).toEqual([location.id, cities.length]);
      expect(new Set(cities.map((city) => city.town)).size).toBe(cities.length);
      for (const city of cities) {
        const view = sellers.get(city.id)!;
        if (
          view.owned ||
          view.buildSite ||
          view.tile.city?.name !== city.town ||
          view.tile.q !== city.q ||
          view.tile.r !== city.r ||
          !isCityTerrain(view.tile) ||
          view.tile.landmark ||
          city.population <= 0
        )
          throw new Error(`${location.id}: invalid seat for ${city.town}`);
      }
    }
  },
);

it("keeps Delhi's opening territory intact when adding neighboring utilities", () => {
  const game = createGame({ scenarioId: 115, seed: 931 });
  const baseline = regionalMapViews({ ...game, municipalUtilities: undefined });
  const owned = new Set(
    baseline.filter((view) => view.owned).map((view) => view.tile.id),
  );
  const views = regionalMapViews(game);
  const competitors = acquisitionMarketFor(game)!.competitors;
  for (const name of ["Gurugram", "Faridabad", "Loni", "Noida", "Ghaziabad"]) {
    const seat = neighborCities(game.location).find(
      (city) => city.town === name,
    )!;
    const view = views.find(
      ({ tile }) => tile.q === seat.q && tile.r === seat.r,
    )!;
    expect(view.owned).toBe(true);
    expect(view.tile.city).toBeUndefined();
    expect(isCityTerrain(view.tile)).toBe(true);
    expect(competitors.some((city) => city.town === name)).toBe(false);
  }
  expect(
    views
      .filter((view) => owned.has(view.tile.id) && view.acquisitionId)
      .map((view) => view.tile.city?.name),
  ).toEqual([]);
});
