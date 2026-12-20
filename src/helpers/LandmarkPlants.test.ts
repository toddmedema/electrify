import { DEFAULT_CUSTOM_SCENARIO } from "../data/Scenarios";
import { createGame } from "../testing/Simulator";
import { getSimLocation } from "../testing/SimData";
import reducer, { sellFacility, togglePauseFacility } from "../reducers/Game";
import { regionalMapViews, regionalProjectSites } from "./RegionalMap";

it("keeps the Golden Gate out of offshore offers", () => {
  const views = regionalMapViews(createGame({ scenarioId: 101, seed: 12345 }));
  const gate = views.find(({ tile }) => tile.q === 0 && tile.r === -1)!;
  expect(gate.reserved).toBe(true);
  expect(
    regionalProjectSites(
      views,
      { name: "Offshore Wind", fuel: "Offshore Wind" },
      true,
    ),
  ).not.toContain(gate.tile);
});

it.each([112, 116])(
  "owns McNeil within the original 178 MW budget in %i",
  (scenarioId) => {
    const game = createGame({ scenarioId, seed: 12345 });
    const plant = game.facilities.find((f) => f.name === "McNeil");
    expect(plant).toMatchObject({
      fuel: "Biomass",
      peakW: 50e6,
      yearsToBuildLeft: 0,
    });
    expect(game.facilities.reduce((sum, f) => sum + f.peakW, 0)).toBe(178e6);
    expect(
      regionalMapViews(game).find((v) => v.operatingFacility === plant)?.tile,
    ).toMatchObject({ q: 0, r: 1 });
    const paused = reducer(game, togglePauseFacility(plant!.id));
    expect(paused.facilities.find((f) => f.id === plant!.id)?.paused).toBe(
      true,
    );
    const sold = reducer(paused, sellFacility(plant!.id));
    expect(sold.facilities.some((f) => f.id === plant!.id)).toBe(false);
    expect(
      regionalMapViews(sold).find(({ tile }) => tile.q === 0 && tile.r === 1)
        ?.operatingFacility,
    ).toBeUndefined();
  },
);

it.each([
  ["Anchorage", 2020, "Fire Island", 17.6e6],
  ["Cleveland", 2010, "Great Lakes Science Center", 225000],
  ["Manama", 2020, "Bahrain World Trade Center", 675000],
  ["Vienna", 2020, "Spittelau", 16e6],
  ["Copenhagen", 2020, "CopenHill", 55e6],
  ["CAMountains", 2020, "Loon Lake", 70e6],
  ["Dublin", 2000, "Poolbeg", 510e6],
  ["London", 1980, "Battersea B", 146e6],
] as const)(
  "places %s's operating landmark in %i",
  (locationId, startingYear, label, peakW) => {
    const scenario = {
      ...DEFAULT_CUSTOM_SCENARIO,
      locationId,
      location: getSimLocation(locationId)!,
      startingYear,
      facilities: [{ name: "Oil", fuel: "Oil" as const, peakW: 1e9 }],
    };
    const game = createGame({ scenarioId: scenario.id, scenario, seed: 12345 });
    const plant = game.facilities.find((f) => f.name === label);
    expect(plant).toMatchObject({ peakW, yearsToBuildLeft: 0 });
    expect(
      regionalMapViews(game).filter((v) => v.operatingFacility === plant),
    ).toHaveLength(1);
    expect(game.facilities.reduce((sum, f) => sum + f.peakW, 0)).toBe(1e9);
  },
);
