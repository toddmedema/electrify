import { LOCATIONS } from "../Constants";
import { getBuildFacilityQuote } from "../data/Facilities";
import { LEGACY_SCENARIOS } from "../data/LegacyCampaign";
import { SCENARIOS } from "../data/Scenarios";
import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import gameReducer, { buildFacility } from "../reducers/Game";
import { COOP_TEST_SPEC, coopSeats } from "../testing/MultiplayerFixtures";
import { createGame } from "../testing/Simulator";
import { loadSimData } from "../testing/SimData";
import { createWorld } from "../multiplayer/World";
import type { FacilityShoppingType, GameType, TerrainType } from "../Types";
import { currentTick } from "./GameSelectors";
import {
  createMultiplayerTerritory,
  multiplayerTerritoryTiles,
} from "./MultiplayerTerritory";
import { projectMapSites, selectProject } from "./ProjectBuild";
import {
  regionalMapViews,
  regionalOffMapHydroSites,
  regionalProjectSites,
  validRegionalPlacements,
} from "./RegionalMap";
import {
  requiredTerrain,
  terrainSuitsTechnology,
  type SitedTechnology,
} from "./TechnologySiting";
import { territoryBuildAvailability } from "./Territories";
import {
  getTerritoryTiles,
  hasTerritoryNetwork,
  tileFitsFacility,
  tileSupportsFacilityTechnology,
} from "./TerritoryTiles";

/** Technologies whose physical resource is a kind of terrain, with what each needs. */
const BOUND = [
  { name: "Hydro", fuel: "Hydro", needs: ["river", "lake"] },
  { name: "Pumped Hydro", peakWh: 100e6, needs: ["hills", "mountain"] },
  { name: "Geothermal", fuel: "Geothermal", needs: ["hills", "mountain"] },
  { name: "Offshore Wind", fuel: "Offshore Wind", needs: ["ocean"] },
] as const;
type Bound = (typeof BOUND)[number];
const UNBOUND: readonly SitedTechnology[] = [
  { name: "Solar", fuel: "Sun" },
  { name: "Wind", fuel: "Wind" },
  { name: "Coal", fuel: "Coal" },
  { name: "Enhanced Geothermal", fuel: "Geothermal" },
  { name: "Battery", peakWh: 4e6 },
  { name: "Iron-Air Battery", peakWh: 4e6 },
];
const TERRAINS: readonly TerrainType[] = [
  "plains",
  "forest",
  "hills",
  "mountain",
  "river",
  "lake",
  "ocean",
];
const SITE_KINDS = [
  "general",
  "open-land",
  "industrial",
  "wind",
  "hydro",
  "geothermal",
] as const;

const peakW = (tech: Bound) => ("peakWh" in tech ? 10e6 : 20e6);
const siting = (tech: Bound): SitedTechnology & { name: string } =>
  "peakWh" in tech
    ? { name: tech.name, fuel: undefined, peakWh: tech.peakWh }
    : { name: tech.name, fuel: tech.fuel };
const asFacility = (tech: Bound) =>
  ({ ...siting(tech), peakW: peakW(tech) }) as unknown as FacilityShoppingType;
const selection = (tech: Bound) =>
  selectProject(asFacility(tech) as FacilityShoppingType);

const allScenarioIds = [
  ...new Set([...SCENARIOS, ...LEGACY_SCENARIOS].map(({ id }) => id as number)),
];

function expectOnlyNeededTerrain(
  tiles: readonly Pick<TerritoryTileDefinition, "id" | "terrain">[],
  tech: Bound,
  where: string,
) {
  for (const tile of tiles)
    if (!(tech.needs as readonly TerrainType[]).includes(tile.terrain))
      throw new Error(
        `${where}: ${tech.name} is accepted on ${tile.terrain} tile ${tile.id}`,
      );
}

describe("terrain-bound technology siting rule", () => {
  it.each(BOUND)("$name needs exactly its terrain", (tech) => {
    for (const terrain of TERRAINS)
      expect(terrainSuitsTechnology(terrain, siting(tech))).toBe(
        (tech.needs as readonly TerrainType[]).includes(terrain),
      );
    expect(requiredTerrain(siting(tech))).toEqual(tech.needs);
  });

  it("leaves ordinary and enhanced technologies on ordinary land", () => {
    for (const technology of UNBOUND)
      expect(requiredTerrain(technology)).toBeUndefined();
  });
});

describe("tile-level eligibility, for every terrain and site label", () => {
  const tileOf = (
    terrain: TerrainType,
    siteKind: (typeof SITE_KINDS)[number],
  ): TerritoryTileDefinition => ({
    id: `parcel-1:site-0`,
    territoryId: "parcel-1",
    q: 0,
    r: 0,
    terrain,
    siteKind,
    maxPeakW: 1e9,
    ...(siteKind === "hydro" ? { hydroSiteId: "any" } : {}),
  });

  it("never accepts a bound technology on terrain that lacks its resource", () => {
    const wrong: string[] = [];
    let accepted = 0;
    for (const tech of BOUND)
      for (const terrain of TERRAINS)
        for (const siteKind of SITE_KINDS) {
          const tile = tileOf(terrain, siteKind);
          const supported = tileSupportsFacilityTechnology(tile, siting(tech));
          const fits = tileFitsFacility(tile, asFacility(tech));
          if (supported) accepted++;
          if (
            (supported || fits) &&
            !(tech.needs as readonly TerrainType[]).includes(terrain)
          )
            wrong.push(`${tech.name} on ${terrain} labelled ${siteKind}`);
        }
    expect(wrong).toEqual([]);
    // Guards against a vacuous pass: the matching terrain still accepts each technology.
    expect(accepted).toBeGreaterThanOrEqual(BOUND.length);
  });

  it("rejects plains and forest for every bound technology under every label", () => {
    for (const tech of BOUND)
      for (const terrain of ["plains", "forest"] as const)
        for (const siteKind of SITE_KINDS)
          expect(
            tileSupportsFacilityTechnology(
              tileOf(terrain, siteKind),
              siting(tech),
            ),
          ).toBe(false);
  });

  it("still lets unbound technologies use ordinary land", () => {
    for (const technology of UNBOUND)
      for (const terrain of ["plains", "forest", "hills", "mountain"] as const)
        expect(
          tileSupportsFacilityTechnology(
            tileOf(terrain, "general"),
            technology,
          ),
        ).toBe(true);
  });
});

describe.each(allScenarioIds)("scenario %i", (scenarioId) => {
  const game = createGame({ scenarioId, seed: 20261201 });
  currentTick(game)!.cash = 5e10;
  const network = hasTerritoryNetwork(game);

  it("offers bound technologies only on tiles with their resource", () => {
    const tiles = network
      ? getTerritoryTiles(game)
      : regionalMapViews(game).map(({ tile }) => tile);
    expect(tiles.length).toBeGreaterThan(0);
    for (const tech of BOUND) {
      expectOnlyNeededTerrain(
        tiles.filter((tile) =>
          tileSupportsFacilityTechnology(tile, siting(tech)),
        ),
        tech,
        `scenario ${scenarioId} supports`,
      );
      if (network) {
        for (const tile of tiles) {
          const availability = territoryBuildAvailability(
            game,
            asFacility(tech),
            tile.territoryId,
            tile.id,
          );
          if (availability.buildable)
            expectOnlyNeededTerrain(
              [tile],
              tech,
              `scenario ${scenarioId} build`,
            );
        }
        continue;
      }
      const views = regionalMapViews(game);
      expectOnlyNeededTerrain(
        regionalProjectSites(views, siting(tech)),
        tech,
        `scenario ${scenarioId} regional picker`,
      );
      expectOnlyNeededTerrain(
        [...projectMapSites(game, selection(tech), views).values()].map(
          ({ tile }) => tile,
        ),
        tech,
        `scenario ${scenarioId} project map`,
      );
    }
  });

  if (!network)
    it("has the reducer refuse a bound technology on a tile without its resource", () => {
      const views = regionalMapViews(game);
      for (const tech of BOUND) {
        const quote = getBuildFacilityQuote(game, selection(tech));
        if (!quote) continue;
        // One vacant tile of each terrain the technology cannot use.
        const wrong = TERRAINS.flatMap((terrain) => {
          const view = views.find(
            ({ tile, reserved }) =>
              tile.terrain === terrain &&
              !reserved &&
              !tile.city &&
              !(tech.needs as readonly TerrainType[]).includes(terrain),
          );
          return view ? [view.tile] : [];
        });
        expect(wrong.length).toBeGreaterThan(0);
        for (const tile of wrong) {
          const result = gameReducer(
            game,
            buildFacility({
              facility: quote,
              financed: false,
              tileId: tile.id,
            }),
          );
          expect([tech.name, tile.terrain, result.facilities.length]).toEqual([
            tech.name,
            tile.terrain,
            game.facilities.length,
          ]);
        }
      }
    });
});

describe("Los Angeles wildfire (scenario 111)", () => {
  const base = () => {
    const game = createGame({ scenarioId: 111, seed: 20261201 });
    currentTick(game)!.cash = 5e10;
    return game;
  };

  it("offers conventional Hydro off-map and keeps Pumped Hydro on suitable land", () => {
    const game = base();
    const views = regionalMapViews(game);
    const [hydro, pumped] = BOUND;
    expect(regionalProjectSites(views, siting(hydro))).toEqual([]);
    expect(regionalOffMapHydroSites(game).length).toBeGreaterThan(0);
    const pumpedSites = regionalProjectSites(views, siting(pumped));
    expect(pumpedSites.length).toBeGreaterThan(0);
    expectOnlyNeededTerrain(pumpedSites, pumped, "LA");
  });

  it("buys a named off-map Hydro project and refuses to put it on plains", () => {
    const game = base();
    const hydro = BOUND[0];
    const site = regionalOffMapHydroSites(game).find(
      ({ maxPeakW }) => maxPeakW >= peakW(hydro),
    )!;
    const facility = { ...selection(hydro), hydroSiteId: site.id };
    const plains = regionalMapViews(game).find(
      ({ tile, buildSite }) => tile.terrain === "plains" && buildSite,
    )!.tile;
    expect(
      gameReducer(
        game,
        buildFacility({ facility, financed: false, tileId: plains.id }),
      ),
    ).toBe(game);
    const built = gameReducer(
      game,
      buildFacility({ facility, financed: false }),
    );
    expect(built.facilities).toHaveLength(game.facilities.length + 1);
    const plant = built.facilities.find(
      ({ hydroSiteId }) => hydroSiteId === site.id,
    );
    expect(plant).toBeDefined();
    expect(plant?.tileId).toBeUndefined();
  });

  it.each(["Pumped Hydro", "Geothermal"] as const)(
    "builds %s on a suited tile and refuses a plains tile",
    (name) => {
      const game = base();
      const tech = BOUND.find((candidate) => candidate.name === name)!;
      const quote = getBuildFacilityQuote(game, selection(tech))!;
      expect(quote).toBeDefined();
      const views = regionalMapViews(game);
      const plains = views.find(
        ({ tile, reserved, buildSite }) =>
          tile.terrain === "plains" && !reserved && buildSite,
      )!.tile;
      const refused = gameReducer(
        game,
        buildFacility({ facility: quote, financed: false, tileId: plains.id }),
      );
      expect(refused.facilities).toHaveLength(game.facilities.length);
      const [site] = regionalProjectSites(views, siting(tech));
      const built = gameReducer(
        game,
        buildFacility({ facility: quote, financed: false, tileId: site.id }),
      );
      expect(built.facilities).toHaveLength(game.facilities.length + 1);
      expect(
        built.facilities.find(({ tileId }) => tileId === site.id),
      ).toMatchObject({ name });
      expect(
        (tech.needs as readonly TerrainType[]).includes(site.terrain),
      ).toBe(true);
    },
  );
});

describe("plants an earlier version placed on ordinary land", () => {
  it("keep their regional tile", () => {
    const game = createGame({ scenarioId: 111, seed: 20261201 });
    delete game.regionalHydroSitingVersion;
    currentTick(game)!.cash = 5e10;
    const views = regionalMapViews(game);
    const plains = views.find(
      ({ tile, reserved, buildSite }) =>
        tile.terrain === "plains" && !reserved && buildSite,
    )!.tile;
    for (const tech of BOUND.filter(({ name }) => name.includes("Hydro"))) {
      const quote = getBuildFacilityQuote(game, selection(tech))!;
      const [site] = regionalProjectSites(views, siting(tech));
      const built = gameReducer(
        game,
        buildFacility({
          facility: quote,
          financed: false,
          tileId: site.id,
        }),
      );
      const plant = built.facilities.find(({ tileId }) => tileId === site.id)!;
      const legacy = {
        ...built,
        facilities: built.facilities.map((facility) =>
          facility.id === plant.id
            ? { ...facility, tileId: plains.id }
            : facility,
        ),
      };
      expect(validRegionalPlacements(legacy)).toBe(true);
      expect(
        regionalMapViews(legacy).find(({ tile }) => tile.id === plains.id)
          ?.operatingFacility?.id,
      ).toBe(plant.id);
    }
  });
});

describe("multiplayer boards", () => {
  let initial: GameType;
  beforeAll(() => {
    loadSimData("SF");
    initial = createWorld(COOP_TEST_SPEC, coopSeats(2), "board", "epoch")
      .grids[0];
  });

  it("accept bound technologies only on tiles with their resource, at every location", () => {
    let checked = 0;
    for (const location of Object.values(LOCATIONS)) {
      const grid = createMultiplayerTerritory(
        { ...initial, location },
        0,
        2,
        2,
      );
      const tiles = multiplayerTerritoryTiles(grid);
      for (const tech of BOUND) {
        const accepting = tiles.filter((tile) =>
          tileSupportsFacilityTechnology(tile, siting(tech)),
        );
        expectOnlyNeededTerrain(accepting, tech, `multiplayer ${location.id}`);
        checked += accepting.length;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
