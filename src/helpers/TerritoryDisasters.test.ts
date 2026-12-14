import { createGame } from "../testing/Simulator";
import type { GameType } from "../Types";
import { getDateFromMinute } from "./DateTime";
import { COLD_DEFINITION_ID, HAIL_DEFINITION_ID } from "./Hazards";
import { readTerritoryDisasters } from "./TerritoryDisasters";
import { regionalMapViews } from "./RegionalMap";

it("shows hail impacts only on damaged tiles and distinguishes strikes, repair works and frost", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const [hailed, frozen] = game.facilities;
  const views = regionalMapViews(game);
  const siteOf = (id: number) =>
    views.find(({ operatingFacility }) => operatingFacility?.id === id)!.tile;
  const hailSite = siteOf(hailed.id);
  const coldSite = siteOf(frozen.id);
  const forest = views.find(
    ({ tile, operatingFacility }) =>
      !tile.city && !operatingFacility && tile.terrain === "forest",
  )!.tile;
  const state: GameType = {
    ...game,
    territoryWeather: { dryness: 0.78, fires: [] },
    worldEvents: {
      ...game.worldEvents,
      active: [
        {
          key: "hail",
          definitionId: HAIL_DEFINITION_ID,
          startsMinute: 0,
          endsMinute: 180,
          effects: { facilityOutputMultipliersById: { [hailed.id]: 0.75 } },
          attributes: { hazard: "HAIL", facilityId: hailed.id },
        },
        {
          key: "cold",
          definitionId: COLD_DEFINITION_ID,
          startsMinute: 0,
          endsMinute: 120,
          effects: { facilityOutputMultipliersById: { [frozen.id]: 0.7 } },
          attributes: { hazard: "EXTREME_COLD", regional: true },
        },
      ],
    },
  };

  let condition = readTerritoryDisasters(state);
  expect(condition(hailSite, hailed)).toMatchObject({
    hail: "impact",
    condition: expect.stringContaining("Hail strike"),
  });
  expect(condition(coldSite, frozen)).toMatchObject({
    frost: "derate",
    facilityImpact: expect.stringContaining("70% available"),
  });
  expect(condition(forest)).toMatchObject({
    ground: "parched",
    frost: "regional",
    condition: "Extreme cold",
  });
  expect(condition(forest)?.condition).not.toMatch(/parched/i);
  expect(condition(forest)?.hail).toBeUndefined();

  const cold = state.worldEvents.active[1];
  const overlap = readTerritoryDisasters({
    ...state,
    worldEvents: {
      ...state.worldEvents,
      active: [
        ...state.worldEvents.active,
        {
          ...cold,
          effects: { facilityOutputMultipliersById: { [hailed.id]: 0.8 } },
        },
      ],
    },
  });
  expect(overlap(hailSite, hailed)).toMatchObject({
    condition: "Hail strike · Extreme cold",
    facilityImpact:
      "Combined weather impact · 60% available · 4 days to repair",
  });

  state.date = getDateFromMinute(90, game.startingYear);
  condition = readTerritoryDisasters(state);
  expect(condition(hailSite, hailed)).toMatchObject({
    hail: "damage",
    condition: expect.stringContaining("Hail repairs in progress"),
  });
  state.date = getDateFromMinute(180, game.startingYear);
  expect(readTerritoryDisasters(state)(hailSite, hailed)).toBeUndefined();
});

it("names dry forest and leaves parched forest unlabeled", () => {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const forest = regionalMapViews(game).find(
    ({ tile }) => !tile.city && tile.terrain === "forest",
  )!.tile;
  const described = (dryness: number) =>
    readTerritoryDisasters({
      ...game,
      territoryWeather: { dryness, fires: [] },
    })(forest);
  expect(described(0.78)).toMatchObject({ ground: "parched" });
  expect(described(0.78)?.condition).toBeUndefined();
  expect(described(0.4)?.condition).toBe("Dry forest");
});
