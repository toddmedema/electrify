import type { MapInstance } from "./Types";
import type { CityGrowthSector } from "../../../helpers/CityDemand";
import fs from "fs";
import { district } from "./Architecture";
import { regions } from "./regions";
import { regionsFor } from "./RegionalSites";
import EuropeModels from "./regions/EuropeModels";
import NorthAmericaModels from "./regions/NorthAmericaModels";
import SouthAmericaModels from "./regions/SouthAmericaModels";
import AfricaModels from "./regions/AfricaModels";
import EastAsiaModels from "./regions/EastAsiaModels";
import SoutheastAsiaModels from "./regions/SoutheastAsiaModels";
import MiddleEastModels from "./regions/MiddleEastModels";
import { terrainLabel, TERRAIN_LABELS } from "../../../data/TerrainLabels";
import { landmarkOffsets } from "../../../data/LandmarkOffsets";
import { mapLandmarks } from "./Landmarks";
import { CUSTOM_SCENARIO_ID, SCENARIOS } from "../../../data/Scenarios";
import { STORAGE } from "../../../data/Facilities";
import { createGame } from "../../../testing/Simulator";
import {
  COOP_TEST_SPEC,
  coopSeats,
} from "../../../testing/MultiplayerFixtures";
import {
  getSimLocation,
  loadSimData,
  simLocationIds,
} from "../../../testing/SimData";
import {
  multiplayerTerritoryProjection,
  multiplayerTerritoryViews,
} from "../../../helpers/MultiplayerTerritory";
import { newMatchSpec } from "../../../multiplayer/WorkerProtocol";
import { createWorld, roomView } from "../../../multiplayer/World";
import { regionalMapViews } from "../../../helpers/RegionalMap";
import { isStorage } from "../../../Types";
import type { StorageOperatingType } from "../../../Types";
import * as facilityStatus from "../FacilityMapStatus";
import type { TerritoryTileView } from "../../../helpers/TerritoryMapState";
import { HEX_NEIGHBORS, hexWires } from "../TerritoryHexGeometry";
import { facilityContactModel } from "./ContactShadows";
import { MeshBuilder } from "./MeshBuilder";
import { PALETTE } from "./Palette";
import * as riverWidths from "./RiverWidths";
import { SceneBuilder, structureKind } from "./SceneBuilder";
import type { MapModel } from "./Types";
import {
  CAMERA_COS,
  CAMERA_SIN,
  GROUND_HEX_CORNERS,
  tilePosition3D,
} from "./Projection";
import { surfaceClearance, surfaceHeight } from "./SurfaceHeight";
import { getTerrainModel } from "./TerrainModels";
import { getStructureModel } from "./StructureModels";
import { cityProjectBounds } from "./CityStreets";
import { isDryRiverLot } from "./CityRiverBank";
import { buildOwnershipBorder, buildSelectionBorder } from "./BorderGeometry";
import { TERRITORY_OWNER_PALETTE } from "../TerritoryMapLayout";
import { buildWildfireEmitters, isBurningTerrain } from "./WildfireFront";
import { regionalDrainage } from "./WaterwayFlow";

const model: MapModel = {
  key: "test-structure",
  parts: [
    {
      mesh: new MeshBuilder()
        .box([0, 0.2, 0], [0.2, 0.4, 0.2], [1, 1, 1])
        .build(),
    },
  ],
  terminals: [
    [-0.1, 0.3, 0],
    [0.1, 0.3, 0],
  ],
  footprint: 0.7,
  height: 0.4,
};
function view(q = 0): TerritoryTileView {
  return {
    tile: {
      id: q ? "green-uplands:site-2" : "green-uplands:site-1",
      territoryId: "green-uplands",
      q,
      r: 0,
      terrain: "plains",
      siteKind: "open-land",
      maxPeakW: Infinity,
    },
    owned: true,
    ownerKey: "you",
    ownerName: "You",
    developed: true,
    visibilityDistance: 0,
  };
}
function setup() {
  const terrain = jest.fn(() => model),
    structure = jest.fn<MapModel, Parameters<typeof getStructureModel>>(
      (_kind, _growth, _size, stage) =>
        stage === undefined
          ? model
          : {
              ...model,
              key: `${model.key}:construction:${stage}`,
              terminals: stage === 3 ? model.terminals : [],
            },
    );
  return {
    builder: new SceneBuilder({ terrain, structure }),
    terrain,
    structure,
  };
}

test("spans the ocean between San Francisco and Marin without obscuring a plant", () => {
  const views = regionalMapViews(createGame({ scenarioId: 101, seed: 12345 }));
  const tiles = views.map(({ tile }) => tile);
  const gate = views.find(({ tile }) => tile.q === 0 && tile.r === -1)!;
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const buildSite = (site: TerritoryTileView) =>
    builder.build([site], tiles, [], 0, "run");
  expect(gate.tile.terrain).toBe("ocean");
  expect(terrainLabel(gate.tile)).toBe("Golden Gate Bridge");
  const scene = buildSite(gate);
  expect(scene.map(({ model }) => model.key)).toContain("golden-gate");
  const bridge = scene.find((i) => i.model.key === "golden-gate")!.model;
  expect(bridge.parts.some((part) => part.terrainRelief)).toBe(true);
  expect(
    bridge.parts.some(
      (part) => part.castsShadow && !part.receivesShadow && !part.terrainRelief,
    ),
  ).toBe(true);
  // The crossing replaces the stock narrow channel with the open sea.
  expect(
    scene
      .find(({ id }) => id === `terrain:${gate.tile.id}`)
      ?.model.parts.some(({ material }) => material === "ocean-water"),
  ).toBe(true);
  const wind = {
    name: "Offshore Wind",
    fuel: "Offshore Wind" as const,
    peakW: 100e6,
    yearsToBuildLeft: 0,
  };
  expect(
    buildSite({ ...gate, facility: wind }).map(({ model }) => model.key),
  ).not.toContain("golden-gate");
  expect(buildSite(gate).map(({ model }) => model.key)).toContain(
    "golden-gate",
  );
  const otherCity = tiles.map((tile) =>
    tile.city ? { ...tile, city: { ...tile.city, name: "Elsewhere" } } : tile,
  );
  expect(
    builder
      .build([gate], otherCity, [], 0, "run")
      .map(({ model }) => model.key),
  ).not.toContain("golden-gate");
});

const customModels = new Map(
  Object.entries({
    EuropeModels,
    NorthAmericaModels,
    SouthAmericaModels,
    AfricaModels,
    EastAsiaModels,
    SoutheastAsiaModels,
    MiddleEastModels,
  }),
);
const entries = Object.entries(regions).flatMap(([region, cities]) => {
  const sites =
    customModels.get(region) ??
    district(
      JSON.parse(
        fs.readFileSync("public/landmarks/" + region + ".json", "utf8"),
      ),
    );
  test(region + " routes every board to its own landmark pack", () => {
    expect(sites.map(([name]) => name).sort()).toEqual([...cities].sort());
  });
  return sites;
});
const landmarkSites = new Map(entries);
test("covers the playable catalog once, plus the dedicated Golden Gate crossing", () => {
  expect(
    [...entries.map(([, entry]) => entry.locationId), "SF"].sort(),
  ).toEqual(simLocationIds().sort());
  expect(landmarkSites.size).toBe(entries.length);
  for (const [name, site] of entries)
    expect(landmarkOffsets.get(name)).toEqual([site.setting, ...site.offset]);
});
const registeredSites = [...landmarkSites.values()];
function landmarkScene(locationId: string, year = 2023) {
  const scenario = {
    ...SCENARIOS.find((s) => s.id === 101)!,
    locationId,
    location: getSimLocation(locationId)!,
    id: CUSTOM_SCENARIO_ID,
  };
  const game = createGame({
    scenarioId: CUSTOM_SCENARIO_ID,
    scenario,
    seed: 12345,
  });
  game.date.year = year;
  const views = regionalMapViews(game);
  const builder = new SceneBuilder({
    sites: landmarkSites,
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const scene = builder.build(
    views,
    views.map((v) => v.tile),
    [],
    0,
    "run",
  );
  const landmarks = scene.filter((i) => i.id.startsWith("landmark:"));
  const site = views.find((v) => `landmark:${v.tile.id}` === landmarks[0]?.id)!;
  return { scene, views, landmarks, site };
}

test.each([
  ["Toronto", 1976],
  ["Dubai", 1999],
] as const)(
  "%s reserves its site before opening and draws it from %i",
  (id, year) => {
    const before = landmarkScene(id, year - 1);
    const after = landmarkScene(id, year);
    expect(before.landmarks).toHaveLength(0);
    const parcel = before.views.find((v) => v.tile.id === after.site.tile.id)!;
    expect(parcel.reserved).toBe(true);
    expect(parcel.tile.landmarkCity).toBeUndefined();
    expect(terrainLabel(parcel.tile)).not.toBe(terrainLabel(after.site.tile));
    expect(after.landmarks.map((i) => i.model.key)).toEqual([id]);
  },
);
test.each([
  ["Anchorage", ["forest"]],
  ["Albuquerque", ["plains"]],
  ["LA", ["hills", "mountain"]],
  ["Dubai", ["ocean"]],
  ["Ushuaia", ["ocean"]],
  ["Taipei", ["city"]],
  ["Khartoum", ["city"]],
  ["Frankfurt", ["city", "river"]],
  ["Oslo", ["ocean", "lake"]],
] as const)(
  "%s preserves the landmark's geographic setting",
  (locationId, allowed) => {
    const { site } = landmarkScene(locationId);
    expect(allowed).toContain(site.tile.terrain);
  },
);

test.each([
  "RutlandVT",
  "WhiteRiverJunctionVT",
  "Frankfurt",
  "Krakow",
  "Zurich",
])("%s keeps the riverside neighborhood around the landmark", (locationId) => {
  const { site, scene } = landmarkScene(locationId);
  expect(site.tile.terrain).toBe("river");
  for (const layer of ["city-streets", "city-buildings"]) {
    expect(
      scene
        .find((part) => part.id === layer + ":" + site.tile.id)
        ?.model.parts.some((p) => p.mesh.positions.length > 0),
    ).toBe(true);
  }
});
test("identifies Delhi’s tower on the city block", () => {
  expect(terrainLabel(landmarkScene("Delhi").site.tile)).toBe("Qutb Minar");
});
test.each(registeredSites)(
  "places a single $locationId landmark on its reserved parcel",
  ({ locationId, setting }) => {
    const { landmarks, site, views } = landmarkScene(locationId);
    const pack = regionsFor(views.map((v) => v.tile));
    expect(regions[pack]).toContain(
      views.find((v) => v.tile.city)?.tile.city?.name,
    );
    expect(landmarks.map((i) => i.model.key)).toEqual([locationId]);
    const label = terrainLabel(site.tile);
    expect(label).toBeTruthy();
    expect(label).not.toBe(TERRAIN_LABELS[site.tile.terrain]);
    expect(site.reserved).toBe(true);
    expect(site.buildSite).toBeFalsy();
    expect(site.connectable).toBeFalsy();
    expect(site.facility?.name).toBe(site.tile.landmarkPlantName);
    expect(!!site.operatingFacility).toBe(site.tile.landmark === "plant");
    expect(["river", "lake", "ocean"].includes(site.tile.terrain)).toBe(
      setting === "river" ||
        setting === "lake" ||
        setting === "reservoir" ||
        setting === "offshore",
    );
    // Opaque architecture must draw after ground borders and selection rings.
    expect(
      landmarks[0].model.parts.some(
        (part) =>
          part.castsShadow && !part.receivesShadow && !part.terrainRelief,
      ),
    ).toBe(true);
    for (const part of landmarks[0].model.parts) {
      expect(part.mesh.positions.length).toBeGreaterThan(0);
      expect(part.mesh.positions.every(Number.isFinite)).toBe(true);
    }
  },
);

test.each(
  registeredSites.filter(
    ({ setting }) => setting === "river" || setting === "lake",
  ),
)(
  "$locationId fits the bank of a connected waterway",
  ({ locationId, setting }) => {
    const { views, scene, landmarks, site } = landmarkScene(locationId);
    const ground = scene.find(
      (instance) => instance.id === `terrain:${site.tile.id}`,
    )!.model;
    expect(site.tile.terrain).toBe(setting);
    // Cutting either side of every connection must disqualify this site.
    for (const closeSite of [true, false]) {
      const cut = views.map(({ tile }) =>
        (tile === site.tile) === closeSite ? { ...tile, waterMask: 0 } : tile,
      );
      expect(mapLandmarks(cut, landmarkSites).has(site.tile.id)).toBe(false);
    }
    expect(
      ground.parts.some(
        (p) => p.material === "river-water" || p.material === "watershed-water",
      ),
    ).toBe(true);
    expect(isDryRiverLot(cityProjectBounds(landmarks[0].model), ground)).toBe(
      true,
    );
  },
);

test.each(
  registeredSites.filter(
    ({ setting }) => setting === "block" || setting === "coast",
  ),
)(
  "$locationId preserves streets and buildings around the landmark",
  ({ locationId }) => {
    const { scene, site, views } = landmarkScene(locationId);
    for (const layer of ["city-streets", "city-buildings"]) {
      const part = scene.find(
        (instance) => instance.id === `${layer}:${site.tile.id}`,
      );
      expect(part?.model.parts.some((p) => p.mesh.positions.length > 0)).toBe(
        true,
      );
    }
    const isolated = views
      .filter((v) => v.tile === site.tile || v.tile.city)
      .map((v) => v.tile);
    const flattened = isolated.map((t) =>
      t === site.tile ? t : { ...t, terrain: "plains" as const },
    );
    expect(mapLandmarks(flattened, landmarkSites).has(site.tile.id)).toBe(
      false,
    );
  },
);

test("draws a narrow surveyed marine passage as a banked channel", () => {
  const { builder, terrain } = setup();
  const passage = view();
  passage.tile = {
    ...passage.tile,
    terrain: "ocean",
    passageOnly: true,
    bankedWater: true,
    waterMask: 1 << 1,
  };
  const sea = view(1);
  sea.tile = { ...sea.tile, terrain: "ocean", waterMask: 1 << 4 };
  const views = [passage, sea];
  builder.build(
    views,
    views.map(({ tile }) => tile),
    [],
    0,
    "run",
  );
  expect(terrain).toHaveBeenCalledWith(
    "river",
    expect.objectContaining({ ports: [1] }),
  );
  expect(terrain).toHaveBeenCalledWith("ocean", expect.anything());
});

test("gives standing trees contact shadows only in high graphics", () => {
  const contactParts = (
    terrain: "forest" | "plains",
    graphicsQuality: "standard" | "high",
  ) =>
    getTerrainModel(terrain, { variant: 1, graphicsQuality }).parts.filter(
      (part) => part.material === "contact-shadow",
    );
  for (const terrain of ["forest", "plains"] as const) {
    expect(contactParts(terrain, "standard")).toHaveLength(0);
    expect(contactParts(terrain, "high")).toHaveLength(1);
  }
});

test.each(["standard", "high"] as const)(
  "joins %s city streets at each reciprocal city edge",
  (graphicsQuality) => {
    const builder = new SceneBuilder({
      graphicsQuality,
      terrain: getTerrainModel,
      structure: getStructureModel,
    });
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const sites = [view(), view(1)];
      sites[0].tile = { ...sites[0].tile, terrain: "city" };
      sites[1].tile = { ...sites[1].tile, q: dq, r: dr, terrain: "city" };
      const scene = builder.build(
        sites,
        sites.map(({ tile }) => tile),
        [],
        0,
        "run",
      );
      const [acrossX, , acrossZ] = tilePosition3D(sites[1].tile);
      const signatures = sites.map(({ tile }) => {
        const roads = scene.find(({ id }) => id === `city-streets:${tile.id}`);
        expect(roads).toBeDefined();
        const [tileX, , tileZ] = roads!.position;
        const vertices = new Set<string>();
        for (const {
          mesh: { positions },
          material,
        } of roads!.model.parts) {
          for (let i = 0; i < positions.length; i += 3) {
            const x = tileX + positions[i];
            const y = positions[i + 1];
            const z = tileZ + positions[i + 2];
            if (Math.abs(x * acrossX + z * acrossZ - 0.5) > 1e-6) continue;
            const edge = Math.round((z * acrossX - x * acrossZ) * 100000);
            vertices.add(`${material ?? "street"}:${y.toFixed(5)}:${edge}`);
          }
        }
        return [...vertices].sort();
      });
      expect(signatures[0].length).toBeGreaterThan(2);
      expect(signatures[0]).toEqual(signatures[1]);
    }
  },
);

test.each(["standard", "high"] as const)(
  "brings Delhi’s %s city streets and buildings to the river banks",
  (graphicsQuality) => {
    const views = regionalMapViews(
      createGame({ scenarioId: 115, seed: 12345 }),
    );
    const site = views.find(({ tile }) => tile.id === "frontier:1:-1")!;
    expect(site.tile.terrain).toBe("river");
    const builder = new SceneBuilder({
      graphicsQuality,
      terrain: getTerrainModel,
      structure: getStructureModel,
    });
    const scene = builder.build(
      views,
      views.map(({ tile }) => tile),
      [],
      0,
      "run",
    );
    const water = scene
      .find(({ id }) => id === `terrain:${site.tile.id}`)
      ?.model.parts.find(({ material }) => material === "river-water");
    expect(water).toBeDefined();
    const pavement = scene.find(
      ({ id }) => id === `city-streets:${site.tile.id}`,
    );
    const buildings = scene.find(
      ({ id }) => id === `city-buildings:${site.tile.id}`,
    );

    const wet = water!.mesh.positions;
    function underwater(x: number, z: number) {
      for (let i = 0; i < wet.length; i += 9) {
        const cross = (a: number, b: number) =>
          (wet[i + b] - wet[i + a]) * (z - wet[i + a + 2]) -
          (wet[i + b + 2] - wet[i + a + 2]) * (x - wet[i + a]);
        const sides = [cross(0, 3), cross(3, 6), cross(6, 0)];
        if (sides.every((v) => v > 1e-6) || sides.every((v) => v < -1e-6))
          return true;
      }
      return false;
    }

    expect(pavement).toBeDefined();
    expect(buildings?.model.parts[0].mesh.positions.length).toBeGreaterThan(0);
    const bank = pavement!.model.parts[0].mesh.positions;
    expect(bank.length).toBeGreaterThan(0);
    for (const part of [pavement!, buildings!].flatMap(
      ({ model }) => model.parts,
    )) {
      const { positions } = part.mesh;
      for (let i = 0; i < positions.length; i += 9) {
        const mean = (axis: number) =>
          (positions[i + axis] +
            positions[i + axis + 3] +
            positions[i + axis + 6]) /
          3;
        expect(underwater(mean(0), mean(2))).toBe(false);
      }
    }
    const meetsBank = Array.from(wet).some(
      (x, i) =>
        i % 3 === 0 &&
        bank.some(
          (landX, j) =>
            j % 3 === 0 &&
            Math.abs(x - landX) < 1e-5 &&
            Math.abs(wet[i + 2] - bank[j + 2]) < 1e-5,
        ),
    );
    expect(meetsBank).toBe(true);

    const solar = {
      name: "Solar",
      fuel: "Sun",
      peakW: 1e6,
      yearsToBuildLeft: 0,
    } as const;
    const built = builder.build(
      [{ ...site, facility: solar }],
      views.map(({ tile }) => tile),
      [],
      0,
      "run",
    );
    const facility = built.find(
      ({ id }) => id === `structure:${site.tile.id}`,
    )!;
    expect(facility.model.terminals.length).toBeGreaterThan(0);
    for (const {
      mesh: { positions },
      position,
      motion,
    } of facility.model.parts) {
      if (motion) continue;
      const [dx, , dz] = position ?? [0, 0, 0];
      for (let i = 0; i < positions.length; i += 3)
        expect(underwater(dx + positions[i], dz + positions[i + 2])).toBe(
          false,
        );
    }
  },
);

test("updates avenue grid service without rebuilding its street mesh", () => {
  const { builder } = setup();
  const site = view();
  site.tile = { ...site.tile, terrain: "city" };
  const roads = (developed: boolean) =>
    builder
      .build([{ ...site, developed }], [site.tile], [], 0, "run")
      .find(({ id }) => id.startsWith("city-streets:"));
  const offGrid = roads(false);
  const onGrid = roads(true);
  expect(offGrid?.onPlayerGrid).toBeUndefined();
  expect(onGrid?.onPlayerGrid).toBe(true);
  expect(onGrid?.model).toBe(offGrid?.model);
  expect(roads(false)?.onPlayerGrid).toBeUndefined();
});

test("keeps other companies' streets and buildings independent of player grid service", () => {
  const { builder } = setup();
  const site = view();
  site.tile = { ...site.tile, terrain: "city" };
  const tiles = [site.tile];
  const cityArt = (tileView: TerritoryTileView) =>
    builder
      .build([tileView], tiles, [], 0, "run")
      .filter(({ id }) => id.startsWith("city-"));

  const local = cityArt(site);
  expect(local.map(({ onPlayerGrid }) => onPlayerGrid)).toEqual([true, true]);
  const otherCompany = cityArt({ ...site, owned: false, ownerKey: "peer:2" });
  expect(otherCompany.map(({ onPlayerGrid }) => onPlayerGrid)).toEqual([
    undefined,
    undefined,
  ]);
  expect(otherCompany.map(({ model }) => model)).toEqual(
    local.map(({ model }) => model),
  );
});

test.each(["standard", "high"] as const)(
  "keeps tower footings clear of %s city buildings without clearing nearby lots",
  (graphicsQuality) => {
    const builder = new SceneBuilder({
      graphicsQuality,
      terrain: getTerrainModel,
      structure: getStructureModel,
    });
    const site = view(1);
    const tile = { ...site.tile, terrain: "city" as const };
    const tiles = [
      tile,
      ...HEX_NEIGHBORS.map(([dq, dr], index) => ({
        ...tile,
        id: `green-uplands:site-${index + 3}` as const,
        q: tile.q + dq,
        r: tile.r + dr,
      })),
    ];
    const scene = builder.build([{ ...site, tile }], tiles, [], 0, "run");
    expect(
      scene.find(({ id }) => id === `structure:${tile.id}`)?.model.key,
    ).toBe(
      graphicsQuality === "high" ? "structure:tower:high" : "structure:tower",
    );
    const buildings = scene.find(
      ({ id }) => id === `city-buildings:${tile.id}`,
    )!;
    const { positions } = buildings.model.parts[0].mesh;
    expect(positions.length).toBeGreaterThan(0);

    // A triangle can cross the tower pad even when all its vertices lie outside it.
    const crossing = [];
    for (let i = 0; i < positions.length; i += 9) {
      const x = [positions[i], positions[i + 3], positions[i + 6]];
      const y = [positions[i + 1], positions[i + 4], positions[i + 7]];
      const z = [positions[i + 2], positions[i + 5], positions[i + 8]];
      if (
        Math.min(...x) < 0.057 &&
        Math.max(...x) > -0.057 &&
        Math.min(...z) < 0.037 &&
        Math.max(...z) > -0.037 &&
        Math.max(...y) > 0.01
      )
        crossing.push(i);
    }
    expect(crossing).toHaveLength(0);
  },
);

test.each(["standard", "high"] as const)(
  "builds one %s building across vacant city lots and clears both lots for a project",
  (graphicsQuality) => {
    const builder = new SceneBuilder({
      graphicsQuality,
      terrain: getTerrainModel,
      structure: getStructureModel,
    });
    const sites = [view(), view(1)];
    for (const site of sites) site.tile = { ...site.tile, terrain: "city" };
    const tiles = sites.map(({ tile }) => tile);
    const buildingModels = (views: TerritoryTileView[]) => {
      const scene = builder.build(views, tiles, [], 0, "run");
      return sites.map(
        ({ tile }) =>
          scene.find(({ id }) => id === `city-buildings:${tile.id}`)?.model,
      );
    };
    const edge = (building: MapModel | undefined, side: "west" | "east") => {
      const mesh = building!.parts[0].mesh;
      const xs = mesh.positions.filter((_, i) => i % 3 === 0);
      return side === "east" ? Math.max(...xs) : Math.min(...xs);
    };
    const open = buildingModels(sites);
    expect(edge(open[0], "east")).toBeGreaterThan(0.55);
    expect(edge(open[1], "west")).toBeGreaterThan(-0.5);
    expect(buildingModels([...sites].reverse())).toEqual(open);

    for (const occupiedIndex of [0, 1]) {
      const models = buildingModels(
        sites.map((site, index) =>
          index === occupiedIndex
            ? {
                ...site,
                facility: {
                  name: "Solar",
                  fuel: "Sun",
                  peakW: 600e6,
                  yearsToBuildLeft: 0,
                },
              }
            : site,
        ),
      );
      expect(models[1 - occupiedIndex]).not.toBe(open[1 - occupiedIndex]);
      expect(edge(models[0], "east")).toBeLessThan(0.5);
      expect(edge(models[1], "west")).toBeGreaterThan(-0.5);
      expect(buildingModels(sites)).toEqual(open);
    }

    expect(edge(buildingModels([sites[0]])[0], "east")).toBeLessThan(0.5);
  },
);

test.each(["standard", "high"] as const)(
  "puts %s city buildings around a facility and keeps the site clear",
  (graphicsQuality) => {
    const builder = new SceneBuilder({
      graphicsQuality,
      terrain: getTerrainModel,
      structure: (kind, growth, size, stage, ground) =>
        getStructureModel(kind, growth, size, stage, ground, graphicsQuality),
    });
    const site = view();
    site.tile = { ...site.tile, terrain: "city" };
    const tiles = [site.tile];
    const buildings = `city-buildings:${site.tile.id}`;
    const vacant = builder
      .build([site], tiles, [], 0, "run")
      .find(({ id }) => id === buildings);
    expect(vacant).toBeDefined();
    const constructed = {
      ...site,
      facility: {
        name: "Solar",
        fuel: "Sun",
        peakW: 600e6,
        yearsToBuildLeft: 0,
      },
    } satisfies TerritoryTileView;
    const scene = builder.build([constructed], tiles, [], 1, "run");
    const occupied = scene.find(({ id }) => id === buildings);
    const facility = scene.find(({ id }) => id === `structure:${site.tile.id}`);
    expect(facility?.model).toBe(
      getStructureModel(
        "solar",
        [],
        "large",
        undefined,
        undefined,
        graphicsQuality,
      ),
    );
    expect(facility?.position).toEqual([0, 0, 0]);
    expect(occupied?.onPlayerGrid).toBe(true);
    expect(occupied?.model.height).toBeGreaterThan(0);
    expect(occupied!.model.height).toBeLessThan(vacant!.model.height / 2);
    const vertices = occupied!.model.parts[0].mesh.positions;
    for (let i = 0; i < vertices.length; i += 3) {
      const x = Math.abs(vertices[i]);
      const z = Math.abs(vertices[i + 2]);
      expect(Math.max(x, x / 2 + (z * Math.sqrt(3)) / 2)).toBeLessThan(0.5);
      expect(Math.hypot(x, z)).toBeGreaterThan(0.4);
    }
  },
);

test("keeps renewable contact shadows under the mast and the front rack", () => {
  const bounds = (kind: "wind" | "solar") => {
    const facility = getStructureModel(
      kind,
      [],
      "small",
      undefined,
      undefined,
      "high",
    );
    const contact = facilityContactModel(facility)!;
    expect(contact.parts).toHaveLength(1);
    const { positions } = contact.parts[0].mesh;
    const x = positions.filter((_, index) => index % 3 === 0);
    const z = positions.filter((_, index) => index % 3 === 2);
    return {
      west: Math.min(...x),
      east: Math.max(...x),
      north: Math.min(...z),
      south: Math.max(...z),
    };
  };
  const wind = bounds("wind");
  expect(wind.west + wind.east).toBeCloseTo(0);
  expect(wind.north + wind.south).toBeCloseTo(0);
  expect(wind.east - wind.west).toBeLessThan(0.29);
  const solar = bounds("solar");
  expect(solar.north).toBeGreaterThan(0);
  expect(solar.east - solar.west).toBeGreaterThan(
    2.5 * (solar.south - solar.north),
  );
});

test("fits a cached facility contact shadow to the receiver grade", () => {
  const grade: MapModel = {
    ...model,
    height: 0.24,
    supportY: 0.2,
    parts: [
      {
        mesh: new MeshBuilder()
          .quad(
            [-0.4, 0.16, -0.4],
            [-0.4, 0.16, 0.4],
            [0.4, 0.24, 0.4],
            [0.4, 0.24, -0.4],
            [1, 1, 1],
          )
          .build(),
        terrainRelief: true,
      },
    ],
  };
  const contact = facilityContactModel(model, grade);
  expect(contact).toBe(facilityContactModel(model, grade));
  const { positions } = contact!.parts[0].mesh;
  expect(positions.length).toBeGreaterThan(0);
  for (let i = 0; i < positions.length; i += 3)
    expect(
      positions[i + 1] - surfaceHeight(grade, positions[i], positions[i + 2]),
    ).toBeCloseTo(0.0035, 5);
});

test("keeps a battery contact shadow in the flat build pad of a cleared hill", () => {
  const battery = getStructureModel(
    "battery",
    [],
    "small",
    undefined,
    undefined,
    "high",
  );
  const hill = getTerrainModel("hills", { footprint: battery.footprint });
  expect(surfaceHeight(hill, 0, 0)).toBeGreaterThan(0);
  const contact = facilityContactModel(battery, hill);
  expect(contact).toBeDefined();
  expect(surfaceHeight(contact!, 0, 0)).toBeCloseTo(
    surfaceHeight(hill, 0, 0) + 0.0035,
    5,
  );
});

test("repaints cached hills when a view changes ground climate", () => {
  const hill = view();
  hill.tile = { ...hill.tile, terrain: "hills" };
  const tiles = [hill.tile];
  const wires = [] as const;
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const build = (groundClimate: "arid" | "lush") =>
    builder.build([{ ...hill, groundClimate }], tiles, wires, 0, "run")[0]
      .model;
  const dry = build("arid");
  const lush = build("lush");
  expect(lush.parts[1].mesh.positions).toEqual(dry.parts[1].mesh.positions);
  expect(dry.parts[1].mesh.colors[0]).toBeGreaterThan(
    dry.parts[1].mesh.colors[1],
  );
  expect(lush.parts[1].mesh.colors[1]).toBeGreaterThan(
    lush.parts[1].mesh.colors[0],
  );
  expect(build("arid")).toBe(dry);
});

test("ground shares fog across an edge even when its neighbor is culled", () => {
  const west = view();
  const east = view(1);
  east.visibilityDistance = 1;
  const { builder } = setup();
  const tiles = [west.tile, east.tile];
  const build = (visible: TerritoryTileView[]) =>
    builder
      .build(visible, tiles, [], 0, "run", undefined, [west, east])
      .filter(({ id }) => id.startsWith("terrain:"));
  const sample = (instance: MapInstance, corner: number) =>
    ((instance.cornerFog! - 1) >> (corner * 4)) & 15;
  const [left, right] = build([west, east]);
  expect(sample(left, 1)).toBe(3);
  expect(sample(right, 5)).toBe(sample(left, 1));
  expect(sample(right, 4)).toBe(sample(left, 2));
  expect(sample(build([west])[0], 1)).toBe(3);
  const clear = builder.build(
    [west, { ...east, visibilityDistance: 0 }],
    tiles,
    [],
    0,
    "run",
  );
  expect(clear[0].cornerFog).toBeUndefined();
});

test("neighboring lake tiles share wide basin edges without adding river ports", () => {
  const west = view();
  west.tile = { ...west.tile, terrain: "lake" };
  const east = view(1);
  east.tile = { ...east.tile, terrain: "lake" };
  east.visibilityDistance = 3;
  const { builder, terrain } = setup();
  const tiles = [west.tile, east.tile];
  const instances = builder.build([west, east], tiles, [], 0, "run");
  expect(terrain).toHaveBeenNthCalledWith(
    1,
    "lake",
    expect.objectContaining({ adjacentEdges: 1 << 1, ports: [] }),
  );
  expect(terrain).toHaveBeenNthCalledWith(
    2,
    "lake",
    expect.objectContaining({ adjacentEdges: 1 << 4, ports: [] }),
  );
  const sample = (instance: MapInstance, corner: number) =>
    ((instance.cornerFog! - 1) >> (corner * 4)) & 15;
  // The two sides of the same join must read the same fog on both corners.
  expect(sample(instances[0], 1)).toBe(8);
  expect(sample(instances[0], 1)).toBe(sample(instances[1], 5));
  expect(sample(instances[0], 2)).toBe(sample(instances[1], 4));
  const revealed = builder.build(
    [west, { ...east, visibilityDistance: 1 }],
    tiles,
    [],
    0,
    "run",
  );
  expect(sample(revealed[0], 1)).toBe(3);
});

test("a wildfire follows raised terrain and joins only adjacent active fuel", () => {
  const burning = { ground: "burning", condition: "Wildfire burning" } as const;
  const slope: TerritoryTileView = {
    ...view(),
    tile: { ...view().tile, terrain: "mountain" },
    disaster: burning,
  };
  const forest: TerritoryTileView = {
    ...view(1),
    tile: { ...view(1).tile, terrain: "forest" },
    disaster: { ground: "scorched", condition: "Scorched by wildfire" },
  };
  const firebreak: TerritoryTileView = {
    ...view(2),
    tile: { ...view(2).tile, id: "green-uplands:site-3" },
    disaster: burning,
  };
  const views = [slope, forest, firebreak];
  const board = views.map(({ tile }) => tile);
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const initial = builder
    .build(views, board, [], 0, "run")
    .filter(isBurningTerrain);
  expect(initial.map(({ id }) => id)).toEqual([`terrain:${slope.tile.id}`]);
  const slopeOnly = buildWildfireEmitters(initial);
  // Emitters sit on the graded flank, which now tops out near 0.2 with the
  // lower terrace; they still ride well above ground level.
  expect(slopeOnly.some(({ origin }) => origin[1] > 0.1)).toBe(true);
  expect(slopeOnly.every(({ origin }) => Math.abs(origin[0]) < 0.5)).toBe(true);

  const neighboringFire = {
    ...forest,
    disaster: burning,
  };
  const active = builder
    .build([slope, neighboringFire, firebreak], board, [], 0, "run")
    .filter(isBurningTerrain);
  expect(active.map(({ id }) => id)).toEqual([
    `terrain:${slope.tile.id}`,
    `terrain:${forest.tile.id}`,
  ]);
  const joined = buildWildfireEmitters(active);
  const forestOnly = buildWildfireEmitters(active.slice(1));
  expect(joined).toEqual(expect.arrayContaining([...slopeOnly, ...forestOnly]));
  expect(joined.filter(({ origin }) => origin[0] === 0.5)).toHaveLength(1);
  expect(joined.every(({ origin }) => origin[0] < 1.5)).toBe(true);
  expect(buildWildfireEmitters([...active].reverse())).toEqual(joined);
});
test.each(["forest", "plains"] as const)(
  "renders a surveyed link across %s without losing the tower or its dry plot",
  (terrain) => {
    const land = view();
    land.tile = { ...land.tile, terrain };
    const banks = [-1, 1].map((q) => {
      const bank = view(q);
      bank.tile = {
        ...bank.tile,
        id: `frontier:${q}:0`,
        terrain: "river",
        waterMask: q < 0 ? 16 : 2,
      };
      return bank;
    });
    const views = [banks[0], land, banks[1]];
    const board = views.map(({ tile }) => tile);
    // Isolate the scene from the survey. A straight east-west channel
    // continues through the middle tile and out both sides of the board.
    const routes = jest
      .spyOn(riverWidths, "riverChannels")
      .mockReturnValueOnce(
        new Map(
          board.map((tile) => [
            tile.q + ",0",
            { ...tile, terrain: "river", waterMask: 18 },
          ]),
        ),
      );
    const terrainModel = jest.fn(getTerrainModel);
    const builder = new SceneBuilder({
      terrain: terrainModel,
      structure: getStructureModel,
    });
    try {
      const scene = builder.build(views, board, [], 0, "run");
      expect(
        terrainModel.mock.calls.map(([kind, options]) => [
          kind,
          options?.ports,
        ]),
      ).toEqual(Array(3).fill(["river", [1, 4]]));
      const ground = scene.find(
        ({ id }) => id === `terrain:${land.tile.id}`,
      )!.model;
      const tower = scene.find(
        ({ id }) => id === `structure:${land.tile.id}`,
      )!.model;
      expect(ground.parts.some((p) => p.material === "river-water")).toBe(true);
      expect(isDryRiverLot(cityProjectBounds(tower), ground)).toBe(true);
      expect(land.tile.terrain).toBe(terrain);
    } finally {
      routes.mockRestore();
    }
  },
);

test("open water has no pylon while developed dry land has a quiet tower", () => {
  const land = view(),
    { builder, structure } = setup();
  const water = {
    ...view(1),
    tile: { ...view(1).tile, terrain: "lake" as const },
  };
  const result = builder.build(
    [land, water],
    [land.tile, water.tile],
    [],
    0,
    "run",
  );
  expect(structure).toHaveBeenCalledTimes(1);
  expect(structure.mock.calls[0].slice(0, 3)).toEqual([
    "tower",
    undefined,
    undefined,
  ]);
  expect(result[1].active).toBe(false);
  expect(result.map((item) => item.id)).toEqual([
    "terrain:green-uplands:site-1",
    "structure:green-uplands:site-1",
    "terrain:green-uplands:site-2",
  ]);
});
test("scatters the four farm layouts across open plains consistently on scene rebuilds", () => {
  const views = Array.from({ length: 40 }, (_, i) => ({
    ...view(),
    developed: false,
    tile: {
      ...view().tile,
      id: `frontier:${i % 8}:${Math.floor(i / 8)}` as const,
      q: i % 8,
      r: Math.floor(i / 8),
    },
  }));
  const layouts = (order: typeof views) => {
    const builder = new SceneBuilder({
      terrain: getTerrainModel,
      structure: getStructureModel,
    });
    return builder
      .build(
        order,
        order.map((v) => v.tile),
        [],
        0,
        "run",
      )
      .map(({ model }) => model);
  };
  const original = layouts(views);
  expect(new Set(original).size).toBe(4);
  for (const [i, { tile }] of views.entries()) {
    const neighbors = HEX_NEIGHBORS.map(([dq, dr]) =>
      views.findIndex(
        ({ tile: neighbor }) =>
          neighbor.q === tile.q + dq && neighbor.r === tile.r + dr,
      ),
    ).filter((index) => index >= 0);
    expect(neighbors.map((index) => original[index])).not.toContain(
      original[i],
    );
  }
  expect(layouts([...views].reverse()).reverse()).toEqual(original);
  expect(layouts(views.slice(1))).toEqual(original.slice(1));
  for (const [i, site] of views.entries())
    expect(layouts([site])[0]).toBe(original[i]);
});

test("a pylon sits on the ridge and leaves the nearby slope intact", () => {
  const hill = {
    ...view(),
    tile: { ...view().tile, terrain: "hills" as const },
  };
  const tiles = [hill.tile, { ...view(1).tile, terrain: "hills" as const }];
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const [natural] = builder.build(
    [{ ...hill, developed: false }],
    tiles,
    [],
    0,
    "run",
  );
  const [graded, tower] = builder.build([hill], tiles, [], 1, "run");
  expect(tower.position[1]).toBeCloseTo(surfaceHeight(natural.model, 0, 0), 5);
  for (const x of [-0.057, 0.057])
    for (const z of [-0.037, 0.037])
      expect(surfaceHeight(graded.model, x, z)).toBeCloseTo(
        tower.position[1],
        5,
      );
  for (const x of [-0.25, 0.25])
    expect(surfaceHeight(graded.model, x, 0)).toBeCloseTo(
      surfaceHeight(natural.model, x, 0),
      5,
    );
});

test("hill slopes use neighboring terrain even outside the rendered view", () => {
  const hill: TerritoryTileView = {
    ...view(),
    tile: { ...view().tile, terrain: "hills" },
    developed: false,
  };
  const mountain = { ...view(1).tile, terrain: "mountain" } as const;
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const [isolated] = builder.build([hill], [hill.tile], [], 0, "run");
  const [foothill] = builder.build([hill], [hill.tile, mountain], [], 0, "run");
  expect(surfaceHeight(isolated.model, 0.5, 0)).toBe(0);
  expect(surfaceHeight(foothill.model, 0.5, 0)).toBeGreaterThan(0.1);
});

test("three ungraded hills share a raised shoulder through their common corner", () => {
  const hills = [
    [0, 0],
    [1, 0],
    [0, 1],
  ].map(([q, r], i): TerritoryTileView => {
    const site = view(i);
    return { ...site, tile: { ...site.tile, q, r, terrain: "hills" } };
  });
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const scene = builder.build(
    hills,
    hills.map(({ tile }) => tile),
    [],
    0,
    "run",
  );
  const heights = scene
    .filter(({ id }) => id.startsWith("terrain:"))
    .map(({ position: [x, , z], model }) =>
      surfaceHeight(model, 0.5 - x, 1 / (2 * Math.sqrt(3)) - z),
    );
  expect(heights).toHaveLength(3);
  expect(heights[0]).toBeGreaterThan(0.08);
  for (const height of heights) expect(height).toBeCloseTo(heights[0], 6);
});

test("terrain reserves the structure footprint and unknown operation stays still", () => {
  const tile = {
    ...view(),
    facility: { name: "Solar", fuel: "Sun", peakW: 1, yearsToBuildLeft: 0 },
  } satisfies TerritoryTileView;
  const { builder, terrain } = setup();
  const result = builder.build([tile], [tile.tile], [], 0, "run");
  expect(terrain).toHaveBeenCalledWith("plains", {
    footprint: 0.7,
    variant: expect.any(Number),
    ports: undefined,
  });
  expect(result[1].active).toBe(false);
  expect(result[1].producing).toBe(false);
  expect(structureKind(tile)).toBe("solar");
  expect(
    structureKind({ ...tile, facility: { ...tile.facility, fuel: "Coal" } }),
  ).toBe("coal");
  expect(
    structureKind({ ...tile, facility: { ...tile.facility, fuel: "Oil" } }),
  ).toBe("oil");
  expect(
    structureKind({
      ...tile,
      facility: { ...tile.facility, fuel: "Natural Gas" },
    }),
  ).toBe("gas");
});
test.each([50, 500])(
  "Low uses fewer conductor triangles with the same overhead route from 50 MW to %i MW wind",
  (endMW) => {
    const views = [50e6, endMW * 1e6].map((peakW, q): TerritoryTileView => ({
      ...view(q),
      facility: { name: "Wind", fuel: "Wind", peakW, yearsToBuildLeft: 0 },
    }));
    const tiles = views.map(({ tile }) => tile);
    const wires = hexWires(tiles, () => true);

    const line = (graphicsQuality: "standard" | "high") =>
      new SceneBuilder({
        terrain: getTerrainModel,
        structure: getStructureModel,
        graphicsQuality,
      })
        .build(views, tiles, wires, 0, "run")
        .find(({ id }) => id === "wires:0")!.model;
    const low = line("standard");
    const high = line("high");
    const [connection] = high.connections!;
    expect(connection.start[1] === connection.end[1]).toBe(endMW === 50);
    expect(low.connections).toEqual(high.connections);
    expect(low.parts[0].mesh.positions.length).toBeLessThan(
      high.parts[0].mesh.positions.length,
    );
  },
);

test("conductors use elevated real terminals and retain mesh identity across unrelated ticks", () => {
  const views = [view(), view(1)],
    tiles = views.map((item) => item.tile);
  const wires = hexWires(tiles, () => true);
  const { builder } = setup();
  const first = builder.build(views, tiles, wires, 0, "run");
  const wire = first.find((item) => item.id === "wires:0")!;
  const positions = wire.model.parts[0].mesh.positions;
  const heights = Array.from(positions).filter((_, index) => index % 3 === 1);
  expect(Math.min(...heights)).toBeGreaterThan(0.18);
  expect(Math.max(...heights)).toBeGreaterThan(0.29);
  expect(
    Math.min(...Array.from(positions).filter((_, index) => index % 3 === 0)) +
      wire.position[0],
  ).toBeGreaterThan(0.09);
  const second = builder.build(
    views.map((item) => ({ ...item })),
    tiles,
    wires,
    100,
    "run",
  );
  expect(second.find((item) => item.id === "wires:0")!.model).toBe(wire.model);
  expect(builder.build([], [], [], 200, "another-run")).toEqual([]);
  expect(wire.model.connections).toEqual([
    {
      from: views[0].tile.id,
      to: views[1].tile.id,
      kind: "overhead",
      start: [0.1, 0.3, 0],
      end: [0.9, 0.3, 0],
      midY: 0.195,
      lowY: 0.195,
    },
  ]);
});

test.each([
  ["small", 50e6, 1, 0, 1],
  ["medium", 150e6, 1, 0, 1],
  ["large", 500e6, 0, 1, 3],
] as const)(
  "lands the submerged wire on %s offshore switchgear through handoff",
  (size, peakW, dq, dr, terminalIndex) => {
    const ocean: TerritoryTileView = {
      ...view(),
      tile: {
        ...view().tile,
        q: 2,
        r: 1,
        terrain: "ocean",
        city: undefined,
        siteKind: "wind",
        maxPeakW: Infinity,
      },
    };
    const shore = {
      ...view(1),
      tile: { ...view(1).tile, q: 2 + dq, r: 1 + dr },
    };
    const tiles = [ocean.tile, shore.tile];
    const wires = hexWires(
      tiles,
      () => true,
      () => true,
      (tile) => tile.terrain === "ocean",
    );
    const builder = new SceneBuilder({
      terrain: getTerrainModel,
      structure: getStructureModel,
    });
    const [commissioning, operating] = ([3, undefined] as const).map(
      (stage) => {
        const scene = builder.build(
          [
            {
              ...ocean,
              facility: {
                name: "Offshore Wind",
                fuel: "Offshore Wind",
                peakW,
                yearsToBuild: 1,
                yearsToBuildLeft: stage === 3 ? 0.2 : 0,
              },
            },
            shore,
          ],
          tiles,
          wires,
          0,
          "run",
        );
        const turbine = scene.find(
          ({ id }) => id === `structure:${ocean.tile.id}`,
        )!;
        expect(turbine.model).toBe(
          getStructureModel("offshore-wind", [], size, stage),
        );
        const terminal = turbine.model.terminals[terminalIndex];
        const wire = scene.find(({ id }) => id === "wires:0")!;
        const [connection] = wire.model.connections!;
        expect(connection.from).toBe(ocean.tile.id);
        expect(connection.kind).toBe("submerged");
        expect(connection.start).toEqual(
          terminal.map((axis, i) => axis + turbine.position[i]),
        );
        return connection;
      },
    );
    expect(commissioning).toEqual(operating);
  },
);

test("extends both river banks into open sea but keeps banked passages clear", () => {
  const river = view();
  river.tile = { ...river.tile, terrain: "river", waterMask: 1 << 1 };
  const sea = view(1);
  sea.tile = { ...sea.tile, terrain: "ocean", waterMask: 1 << 4 };
  const coast = (bankedWater: boolean) => {
    const receiver: TerritoryTileView = {
      ...sea,
      tile: {
        ...sea.tile,
        passageOnly: true,
        bankedWater: bankedWater || undefined,
      },
    };
    const scene = new SceneBuilder({
      terrain: getTerrainModel,
      structure: getStructureModel,
    }).build([river, receiver], [river.tile, receiver.tile], [], 0, "run");
    return scene.find(({ id }) => id === `coast:${river.tile.id}`);
  };
  expect(coast(true)).toBeUndefined();
  const delta = coast(false);
  expect(delta).toBeDefined();
  const { positions } = delta!.model.parts[0].mesh;
  for (const side of [-1, 1]) {
    expect(
      positions.some(
        (x, i) =>
          i % 3 === 0 &&
          x > 0.59 &&
          positions[i + 1] > 0.001 &&
          positions[i + 2] * side > 0.1,
      ),
    ).toBe(true);
  }
});

test("gives ocean tiles their nearby land and coastal land a sea-facing trim", () => {
  const ocean: TerritoryTileView = {
    ...view(),
    tile: {
      ...view().tile,
      q: 2,
      r: 1,
      terrain: "ocean",
      city: undefined,
      siteKind: "wind",
      maxPeakW: Infinity,
    },
  };
  const shore = { ...view(1), tile: { ...view(1).tile, q: 3, r: 1 } };
  const tiles = [ocean.tile, shore.tile];
  const scene = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  }).build([ocean, shore], tiles, [], 0, "run");
  const byId = new Map(scene.map((instance) => [instance.id, instance]));
  // The land tile is the ocean's second neighbour; the ocean is the land's fifth.
  expect(byId.get(`terrain:${ocean.tile.id}`)!.shore).toBe(1 << 1);
  expect(byId.get(`terrain:${shore.tile.id}`)!.shore).toBeUndefined();
  expect(byId.has(`coast:${ocean.tile.id}`)).toBe(false);
  const coast = byId.get(`coast:${shore.tile.id}`)!;
  // Every other edge is off the map, which reads as open water.
  expect(coast.model.key).toMatch(/^coast:beach:16\/63(:|$)/);
  expect(coast.position).toBe(byId.get(`terrain:${shore.tile.id}`)!.position);
});

test.each(["plains", "hills", "mountain", "forest"] as const)(
  "gives the High Quality %s coast a level beach without raised faces",
  (terrain) => {
    const shore = {
      ...view(),
      developed: false,
      tile: { ...view().tile, q: 5, terrain },
    };
    const ocean: TerritoryTileView = {
      ...view(6),
      tile: { ...view(6).tile, terrain: "ocean" },
    };
    const inland = HEX_NEIGHBORS.slice(3).map(([dq, dr]) => ({
      ...shore.tile,
      q: shore.tile.q + dq,
      r: shore.tile.r + dr,
    }));
    const scene = new SceneBuilder({
      terrain: getTerrainModel,
      structure: getStructureModel,
      graphicsQuality: "high",
    }).build([shore, ocean], [shore.tile, ocean.tile, ...inland], [], 0, "run");
    const coast = scene.find(
      ({ id }) => id === `coast:${shore.tile.id}`,
    )!.model;
    expect(coast.key).toMatch(/^coast:beach:/);
    expect(coast.parts[0].castsShadow).toBe(false);
    expect(coast.parts[0].receivesShadow).toBe(true);
    expect(
      Math.max(...coast.parts[0].mesh.positions.filter((_, i) => i % 3 === 1)),
    ).toBeCloseTo(0.0025, 6);
    const ground = scene.find(
      ({ id }) => id === `terrain:${shore.tile.id}`,
    )!.model;
    // Dry sand stays in view instead of being buried beneath the relief. The
    // mountain/hill can still rise inland of an occasional deep reach.
    const relief = {
      ...ground,
      parts: ground.parts.filter(
        ({ material }) => material === "hill" || material === "mountain",
      ),
    };
    const { positions, normals, colors } = coast.parts[0].mesh;
    let sand = 0;
    let buried = 0;
    for (let i = 0; i < positions.length; i += 9) {
      if (normals[i + 1] <= 0 || Math.abs(colors[i] - PALETTE.sand[0]) > 1e-4)
        continue;
      const [x, y, z] = [0, 1, 2].map(
        (k) =>
          (positions[i + k] + positions[i + k + 3] + positions[i + k + 6]) / 3,
      );
      sand++;
      if (surfaceHeight(relief, x, z) > y) buried++;
    }
    expect(sand).toBeGreaterThan(10);
    expect(buried / sand).toBeLessThan(0.1);
  },
);

test.each([undefined, "impact"] as const)(
  "keeps wires out of the solar panel racks from all six neighboring pylons (%s)",
  (hail) => {
    const solar: TerritoryTileView = {
      ...view(),
      facility: { name: "Solar", fuel: "Sun", peakW: 1, yearsToBuildLeft: 0 },
      ...(hail && { disaster: { condition: "Hail", hail } }),
    };
    for (const [q, r] of HEX_NEIGHBORS) {
      const neighbor = { ...view(1), tile: { ...view(1).tile, q, r } };
      const views = [solar, neighbor];
      const tiles = views.map(({ tile }) => tile);
      const scene = new SceneBuilder({
        terrain: getTerrainModel,
        structure: getStructureModel,
      }).build(
        views,
        tiles,
        hexWires(tiles, () => true),
        0,
        "run",
      );
      const wire = scene.find(({ id }) => id === "wires:0")!;
      const [connection] = wire.model.connections!;
      const terminal =
        connection.from === solar.tile.id ? connection.start : connection.end;
      expect(terminal[1]).toBeLessThan(0.06);
      const mesh = wire.model.parts[0].mesh.positions;
      const aboveRacks = Array.from(mesh).some(
        (x, i) =>
          i % 3 === 0 &&
          Math.abs(x + wire.position[0]) < 0.31 &&
          Math.abs(mesh[i + 2] + wire.position[2]) < 0.26 &&
          mesh[i + 1] + wire.position[1] > 0.07,
      );
      expect(aboveRacks).toBe(false);
    }
  },
);

test.each(["small", "large"] as const)(
  "keeps the %s city feeder caps and outgoing wires clear of the residential lot",
  (size) => {
    const city: TerritoryTileView = {
      ...view(),
      tile: {
        id: "green-uplands:city",
        territoryId: "green-uplands",
        q: 0,
        r: 0,
        terrain: "plains",
        city: { size },
      },
    };
    const kind = `city-${size}` as const;
    const opening = getStructureModel(kind);
    const residential = getStructureModel(kind, ["Residential"]);
    const points = ({
      parts: [
        {
          mesh: { positions },
        },
      ],
    }: MapModel) => {
      const result: number[][] = [];
      for (let i = 0; i < positions.length; i += 3)
        result.push(Array.from(positions.subarray(i, i + 3)));
      return result;
    };
    const openingPoints = new Set(
      points(opening).map((point) => point.join(",")),
    );
    const lot = points(residential).filter(
      (point) => !openingPoints.has(point.join(",")),
    );
    expect(lot.length).toBeGreaterThan(0);
    const left = Math.min(...lot.map(([x]) => x));
    const right = Math.max(...lot.map(([x]) => x));
    const back = Math.min(...lot.map(([, , z]) => z));
    const front = Math.max(...lot.map(([, , z]) => z));
    for (const [q, r] of HEX_NEIGHBORS) {
      const neighbor = { ...view(1), tile: { ...view(1).tile, q, r } };
      const views = [city, neighbor];
      const tiles = views.map(({ tile }) => tile);
      const wires = hexWires(tiles, () => true);
      const builder = new SceneBuilder({
        terrain: getTerrainModel,
        structure: getStructureModel,
      });
      const build = (growth: readonly CityGrowthSector[] = []) =>
        builder.build(
          views,
          tiles,
          wires,
          0,
          "run",
          new Map([["green-uplands", growth]]),
        );
      const openingLinks = build().find(({ id }) => id === "wires:0")!.model
        .connections;
      for (const growth of [
        ["Residential"],
        ["Residential", "Commercial"],
        ["Residential", "Industrial"],
        ["Residential", "Commercial", "Industrial"],
      ] as const) {
        const scene = build(growth);
        const house = scene.find(
          ({ id }) => id === `structure:${city.tile.id}`,
        )!;
        const wire = scene.find(({ id }) => id === "wires:0")!;
        expect(wire.model.connections).toEqual(openingLinks);
        const { from, start, end } = wire.model.connections![0];
        const cap = from === city.tile.id ? start : end;
        expect(
          points(house.model).some(
            ([x, y, z]) =>
              Math.hypot(
                x + house.position[0] - cap[0],
                y + house.position[1] - cap[1],
                z + house.position[2] - cap[2],
              ) < 0.000001,
          ),
        ).toBe(true);
        const [capX, , capZ] = cap;
        const clearsLot = (
          triangle: readonly number[][],
          xShift = 0,
          zShift = 0,
          margin = 0,
        ) =>
          triangle.every(([x]) => x + xShift + margin < left) ||
          triangle.every(([x]) => x + xShift - margin > right) ||
          triangle.every(([, , z]) => z + zShift + margin < back) ||
          triangle.every(([, , z]) => z + zShift - margin > front);
        const conductor = points(wire.model);
        const conductorClear = conductor.every(
          (_point, i) =>
            i % 3 !== 0 ||
            clearsLot(
              conductor.slice(i, i + 3),
              wire.position[0],
              wire.position[2],
            ),
        );
        // Verify both the clearance around the cap and every rendered conductor triangle.
        expect({
          capClear: clearsLot([[capX, 0, capZ]], 0, 0, 0.01),
          conductorClear,
        }).toEqual({ capClear: true, conductorClear: true });
      }
    }
  },
);

test("mountain pylons stand on the raised summit pad and lift nearby wire terminals", () => {
  const peak = {
    ...view(),
    tile: { ...view().tile, terrain: "mountain" as const },
  };
  const foothill = view(1);
  const views = [peak, foothill];
  const tiles = views.map(({ tile }) => tile);
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const frames = builder.build(
    views,
    tiles,
    hexWires(tiles, () => true),
    0,
    "run",
  );
  const mountain = frames.find(
    (frame) => frame.id === `terrain:${peak.tile.id}`,
  )!;
  const tower = frames.find(
    (frame) => frame.id === `structure:${peak.tile.id}`,
  )!;
  const [wire] = frames.find((frame) => frame.id === "wires:0")!.model
    .connections!;
  // The summit pad is deliberately low (0.384) so it reads as grading.
  expect(tower.position[1]).toBeGreaterThan(0.3);
  expect(tower.position[1]).toBe(mountain.model.supportY);
  expect(tower.position[1]).toBeCloseTo(mountain.model.height);
  expect(wire.start[1] - wire.end[1]).toBeCloseTo(tower.position[1]);
  expect((wire.start[1] + wire.end[1]) / 2 - wire.midY).toBeGreaterThan(0.001);
  expect(wire.lowY).toBeGreaterThan(0.2);
});

function minimumWireClearance(
  wire: MapInstance,
  grounds: readonly MapInstance[],
) {
  const { positions } = wire.model.parts[0].mesh;
  let clearance = Infinity;
  const check = (x: number, y: number, z: number) => {
    const worldX = x + wire.position[0],
      worldZ = z + wire.position[2];
    const groundY = Math.max(
      ...grounds.map(
        ({ model, position }) =>
          position[1] +
          surfaceHeight(model, worldX - position[0], worldZ - position[2]),
      ),
    );
    clearance = Math.min(clearance, y + wire.position[1] - groundY);
  };
  for (let i = 0; i < positions.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = positions.subarray(i, i + 9);
    check(ax, ay, az);
    check(bx, by, bz);
    check(cx, cy, cz);
    check((ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3);
  }
  return clearance;
}

/**
 * A mountain ringed by dry land on the seed-188 regional board, and that board's tiles. Water
 * neighbors draw their own banks, so they aren't the rock this checks the feeder against.
 */
function mountainWithNeighbors() {
  const board = regionalMapViews(
    createGame({ scenarioId: 116, seed: 188 }),
  ).map(({ tile }) => tile);
  const mountain = board.find(
    (tile) =>
      tile.terrain === "mountain" &&
      HEX_NEIGHBORS.every(([dq, dr]) =>
        board.some(
          ({ q, r, terrain }) =>
            q === tile.q + dq &&
            r === tile.r + dr &&
            terrain !== "river" &&
            terrain !== "lake" &&
            terrain !== "ocean",
        ),
      ),
  );
  if (!mountain) throw new Error("Expected an interior mountain tile");
  return { board, mountain };
}

describe.each([
  { name: "Wind", fuel: "Wind", peakW: 120e6 },
  { name: "Solar", fuel: "Sun", peakW: 60e6 },
] as const)("mountain $name feeders", (facility) => {
  test.each(HEX_NEIGHBORS)(
    "land above surrounding rock and clear the terrain toward neighbor (%i, %i)",
    (dq, dr) => {
      const { board, mountain } = mountainWithNeighbors();
      const adjacent = board.find(
        ({ q, r }) => q === mountain.q + dq && r === mountain.r + dr,
      )!;
      const site: TerritoryTileView = {
        ...view(),
        tile: mountain,
        facility: { ...facility, yearsToBuildLeft: 0 },
      };
      const neighbor: TerritoryTileView = {
        ...view(1),
        tile: adjacent,
        ...(adjacent.terrain === "mountain" && { facility: site.facility }),
      };
      const builder = new SceneBuilder({
        terrain: getTerrainModel,
        structure: getStructureModel,
      });
      const wires = hexWires([mountain, adjacent], () => true);
      const build = (minute: number) =>
        builder.build([site, neighbor], board, wires, minute, "run");
      const scene = build(0);
      const grounds = scene.filter(({ id }) => id.startsWith("terrain:"));
      const wire = scene.find(({ id }) => id === "wires:0")!;
      const ground = grounds.find(({ id }) => id === `terrain:${mountain.id}`)!;
      const [connection] = wire.model.connections!;
      const [x, y, z] =
        connection.from === mountain.id ? connection.start : connection.end;
      const shoulder =
        surfaceClearance(
          ground.model,
          x - ground.position[0],
          z - ground.position[2],
          0.025,
          0.025,
        ) + ground.position[1];
      expect(y - shoulder).toBeGreaterThan(0.1);
      expect(minimumWireClearance(wire, grounds)).toBeGreaterThan(0.009);
      expect(wire.model.connections).toHaveLength(1);
      expect(build(10).find(({ id }) => id === wire.id)).toBe(wire);
    },
  );
});

test("an overhead link uses an intermediate pole to cross a mountain between its grid endpoints", () => {
  const west = view();
  const east: TerritoryTileView = {
    ...view(1),
    tile: { ...view(1).tile, q: 2 },
  };
  const peak: TerritoryTileView = {
    ...view(1),
    developed: false,
    tile: { ...view(1).tile, id: "green-uplands:site-3", terrain: "mountain" },
  };
  const views = [west, peak, east];
  const scene = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  }).build(
    views,
    views.map(({ tile }) => tile),
    [
      {
        id: "intertie",
        from: west.tile.id,
        to: east.tile.id,
        kind: "overhead",
      },
    ],
    0,
    "run",
  );
  const wire = scene.find(({ id }) => id === "wires:0")!;
  const grounds = scene.filter(({ id }) => id.startsWith("terrain:"));
  expect(minimumWireClearance(wire, grounds)).toBeGreaterThan(0.009);
  expect(wire.model.parts[1].mesh.positions.length).toBeGreaterThan(0);
});

test("frontier conductors carry their actual origin and bounds for viewport culling", () => {
  const views = [view(40), view(41)];
  views[1] = {
    ...views[1],
    tile: { ...views[1].tile, id: "green-uplands:site-3" },
  };
  const tiles = views.map((item) => item.tile),
    { builder } = setup();
  const wire = builder
    .build(
      views,
      tiles,
      hexWires(tiles, () => true),
      0,
      "run",
    )
    .find((item) => item.id === "wires:0")!;
  expect(wire.position[0]).toBeCloseTo(40.5);
  expect(wire.model.footprint).toBeGreaterThan(0.79);
  expect(wire.model.height).toBeGreaterThan(0.29);
  const positions = wire.model.parts[0].mesh.positions;
  const x = Array.from(positions).filter((_, index) => index % 3 === 0);
  expect(Math.min(...x)).toBeGreaterThan(-0.41);
  expect(Math.max(...x)).toBeLessThan(0.41);
});

test("submerged cable geometry reaches the land terminal", () => {
  const land = view(1);
  const water = {
    ...view(),
    tile: { ...view().tile, terrain: "lake" as const },
  };
  const views = [water, land];
  const tiles = views.map(({ tile }) => tile);
  const { builder } = setup();
  const wires = hexWires(
    tiles,
    () => true,
    undefined,
    ({ terrain }) => terrain === "lake",
  );
  const cable = builder
    .build(views, tiles, wires, 0, "run")
    .find(({ id }) => id === "wires:0")!;
  const [connection] = cable.model.connections!;
  expect(connection.kind).toBe("submerged");
  expect(connection.to).toBe(land.tile.id);
  const vertices = cable.model.parts[0].mesh.positions;
  let nearest = Infinity;
  for (let i = 0; i < vertices.length; i += 3)
    nearest = Math.min(
      nearest,
      Math.hypot(
        vertices[i] + cable.position[0] - connection.end[0],
        vertices[i + 1] + cable.position[1] - connection.end[1],
        vertices[i + 2] + cable.position[2] - connection.end[2],
      ),
    );
  expect(nearest).toBeLessThan(0.01);
});

test("construction changes only at milestones, including after a jump or resume", () => {
  const tile = {
    ...view(),
    tile: { ...view().tile, terrain: "river" as const },
    facility: {
      name: "Solar",
      fuel: "Sun",
      peakW: 1,
      yearsToBuildLeft: 1,
      yearsToBuild: 1,
    },
  } satisfies TerritoryTileView;
  const { builder, terrain, structure } = setup(),
    tiles = [tile.tile];
  const build = (yearsToBuildLeft: number) =>
    builder.build(
      [{ ...tile, facility: { ...tile.facility, yearsToBuildLeft } }],
      tiles,
      [],
      100,
      "run",
    );
  const first = build(1);
  expect(first[1].model.key).toBe("test-structure:construction:0");
  expect(build(0.751)).toBe(first);
  expect(build(0.75)[1].model.key).toBe("test-structure:construction:1");
  expect(build(0.5)[1].model.key).toBe("test-structure:construction:2");
  expect(build(0.25)[1].model.key).toBe("test-structure:construction:3");
  expect(build(0.001)[1].model.key).toBe("test-structure:construction:3");
  const commissioned = build(0);
  expect(commissioned[0]).toBe(first[0]);
  expect(commissioned[1].model).toBe(model);
  expect(terrain).toHaveBeenCalledTimes(1);
  expect(structure).toHaveBeenCalledTimes(5);
  expect(build(0.7)[1].model.key).toBe("test-structure:construction:1");
});

test("keeps the existing grid connected while a new plant fits its own switchgear", () => {
  const target = view();
  const peer: TerritoryTileView = {
    ...target,
    ownerKey: "peer:1",
    owned: false,
    facility: {
      name: "Solar",
      fuel: "Sun",
      peakW: 50e6,
      yearsToBuild: 1,
      yearsToBuildLeft: 0.5,
    },
  };
  const neighbor = view(1);
  const lake: TerritoryTileView = {
    ...view(-1),
    tile: { ...view(-1).tile, id: "green-uplands:site-3", terrain: "lake" },
  };
  const tiles = [target.tile, neighbor.tile, lake.tile];
  const wires = hexWires(
    tiles,
    () => true,
    undefined,
    ({ terrain }) => terrain === "lake",
  );
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const build = (
    yearsToBuildLeft: number,
    yearsToBuild?: number,
    links = wires,
  ) => {
    const scene = builder.build(
      [
        {
          ...peer,
          facility: { ...peer.facility!, yearsToBuildLeft, yearsToBuild },
        },
        neighbor,
        lake,
      ],
      tiles,
      links,
      0,
      "run",
    );
    return {
      plant: scene.find(({ id }) => id === `structure:${target.tile.id}`)!,
      junction: scene.find(
        ({ id }) => id === `grid-junction:${target.tile.id}`,
      ),
      wire: scene.find(({ id }) => id === "wires:0")!,
    };
  };
  const legacy = build(0.1);
  expect(legacy.plant.model).toBe(getStructureModel("solar", [], "small", 0));
  const installing = build(0.5, 1);
  expect(installing.plant.model).toBe(
    getStructureModel("solar", [], "small", 2),
  );
  expect(installing.junction).toBe(legacy.junction);
  expect(installing.wire).toBe(legacy.wire);
  const existingLink = installing.wire.model.connections!.find(
    ({ kind }) => kind === "overhead",
  )!;
  const { model: junction, position } = installing.junction!;
  expect(
    junction.terminals.map(([x, y, z]) => [
      x + position[0],
      y + position[1],
      z + position[2],
    ]),
  ).toContainEqual(existingLink.start);
  expect(installing.wire.model.connections!).toContainEqual(
    expect.objectContaining({
      kind: "submerged",
      from: target.tile.id,
      to: lake.tile.id,
      start: [0, 0.006, 0],
    }),
  );

  const commissioning = build(0.24, 1);
  expect(commissioning.junction).toBeUndefined();
  expect(commissioning.wire.model.connections).toHaveLength(2);
  for (const installedLink of commissioning.wire.model.connections!) {
    expect(installedLink.from).toBe(target.tile.id);
    expect(commissioning.plant.model.terminals).toContainEqual(
      installedLink.start,
    );
  }
  expect(commissioning.plant).toMatchObject({
    active: false,
    producing: false,
  });
  expect(build(0, 1).wire).toBe(commissioning.wire);

  const buried = build(
    0.5,
    1,
    wires.filter(({ kind }) => kind === "submerged"),
  );
  expect(buried.junction).toBeUndefined();
  expect(buried.wire.model.connections![0]).toMatchObject({
    kind: "submerged",
    start: [0, 0.006, 0],
  });
});

test("the ownership border continues inward around both convex and concave hex joins", () => {
  const west = view();
  const east = view(1);
  const palette = TERRITORY_OWNER_PALETTE.light;
  const single = buildOwnershipBorder([west], palette, {})!.model;
  expect(surfaceHeight(single, 0.51, 0)).toBe(0);
  expect(surfaceHeight(single, 0.42, 0)).toBeGreaterThan(0);
  expect(
    surfaceHeight(single, 0, GROUND_HEX_CORNERS[0][1] + 0.08),
  ).toBeGreaterThan(0);

  const pair = buildOwnershipBorder([west, east], palette, {})!.model;
  expect(surfaceHeight(pair, 0.5, 0)).toBe(0);
  const concaveZ = GROUND_HEX_CORNERS[2][1];
  expect(surfaceHeight(pair, 0.5, concaveZ - 0.015)).toBeGreaterThan(0);
  expect(surfaceHeight(pair, 0.5, concaveZ - 0.08)).toBeGreaterThan(0);
  expect(surfaceHeight(pair, 0.5, concaveZ + 0.01)).toBe(0);
});

test("neighboring utilities each keep their stroke and feather on their side", () => {
  const west = view();
  const east = { ...view(1), ownerKey: "valley-electric" };
  const palette = TERRITORY_OWNER_PALETTE.dark;
  for (const [utility, side] of [
    [west, -1],
    [east, 1],
  ] as const) {
    const other = { ...(side < 0 ? east : west), ownerKey: undefined };
    const { model } = buildOwnershipBorder([utility, other], palette, {})!;
    expect(surfaceHeight(model, 0.5 + side * 0.01, 0)).toBeGreaterThan(0);
    expect(surfaceHeight(model, 0.5 + side * 0.08, 0)).toBeGreaterThan(0);
    expect(surfaceHeight(model, 0.5 - side * 0.01, 0)).toBe(0);
  }
  const { model } = buildOwnershipBorder([west, east], palette, {})!;
  expect(surfaceHeight(model, 0.49, 0)).toBeGreaterThan(0);
  expect(surfaceHeight(model, 0.51, 0)).toBeGreaterThan(0);
});

test("the selection mesh places two backed dashes on all six hex edges", () => {
  const { model } = buildSelectionBorder(view().tile);
  for (const [edge, [x, z]] of GROUND_HEX_CORNERS.entries()) {
    const [nextX, nextZ] = GROUND_HEX_CORNERS[(edge + 1) % 6];
    for (const along of [0.25, 0.75]) {
      const dx = x + (nextX - x) * along;
      const dz = z + (nextZ - z) * along;
      // Sample slightly outward from the dash center to hit its wider backing.
      const backing = surfaceHeight(model, dx * 1.034, dz * 1.034);
      expect(backing).toBeGreaterThan(0);
      expect(surfaceHeight(model, dx, dz)).toBeGreaterThan(backing);
    }
    expect(surfaceHeight(model, (x + nextX) / 2, (z + nextZ) / 2)).toBe(0);
  }
});

function operatingView() {
  const game = createGame({ scenarioId: 116, seed: 188 });
  const view = regionalMapViews(game).find((tile) => tile.operatingFacility)!;
  const facility = view.operatingFacility!;
  facility.yearsToBuildLeft = 0;
  facility.currentW = 20e6;
  facility.paused = false;
  return { game, view, facility };
}

it("selects the distinct boiler and switches its production effects off as the plant idles", () => {
  const { view, facility } = operatingView();
  if (isStorage(facility)) throw new Error("Expected a generator fixture");
  const steam: TerritoryTileView = {
    ...view,
    facility: {
      name: "Natural Gas Steam",
      fuel: "Natural Gas",
      peakW: 250e6,
      yearsToBuildLeft: 0,
    },
    operatingFacility: {
      ...facility,
      name: "Natural Gas Steam",
      fuel: "Natural Gas",
      gasCycle: "steam",
      peakW: 250e6,
      peakWh: undefined,
    },
  };
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const tiles = [steam.tile];
  const active = builder.build([steam], tiles, [], 0, "run")[1];
  expect(active).toMatchObject({
    model: { key: "structure:gas-steam" },
    active: true,
    producing: true,
  });
  const idle: TerritoryTileView = {
    ...steam,
    operatingFacility: { ...steam.operatingFacility!, currentW: 0 },
  };
  const stopped = builder.build([idle], tiles, [], 60, "run")[1];
  expect(stopped).toMatchObject({ active: false, producing: false });
  expect(stopped.model).toBe(active.model);
});

it("rebuilds the same site at the exact rated power thresholds", () => {
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const site = view();
  const tiles = [site.tile];
  const build = (peakW: number) =>
    builder.build(
      [
        {
          ...site,
          facility: { name: "Solar", fuel: "Sun", peakW, yearsToBuildLeft: 0 },
        },
      ],
      tiles,
      [],
      0,
      "run",
    )[1];
  const small = build(100e6 - 1);
  expect(small.model).toBe(getStructureModel("solar", [], "small"));

  const medium = build(100e6);
  expect(medium.id).toBe(small.id);
  expect(medium.model).toBe(getStructureModel("solar", [], "medium"));
  expect(build(500e6 - 1).model).toBe(medium.model);
  expect(build(500e6).model).toBe(getStructureModel("solar", [], "large"));
});

it("uses storage power instead of energy capacity for the construction model", () => {
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const site = view();
  const [, building] = builder.build(
    [
      {
        ...site,
        facility: {
          name: "Battery",
          peakW: 99e6,
          peakWh: 600e6,
          yearsToBuildLeft: 1,
        },
      },
    ],
    [site.tile],
    [],
    0,
    "run",
  );
  expect(building.model.key).toBe("structure:battery:small:construction:0");
});

it("follows measured production through idle, pause and construction without changing motion identity", () => {
  const { builder } = setup();
  const { view, facility } = operatingView();
  const tiles = [view.tile];
  const build = () => builder.build([view], tiles, [], 0, "run");
  const running = build();
  expect(running[1]).toMatchObject({ active: true, producing: true });
  expect(running[0].active).toBe(false);
  const motionKey = running[1].motionKey;
  facility.currentW = 0;
  const idle = build()[1];
  expect(idle).toMatchObject({ active: false, producing: false, motionKey });
  facility.currentW = 20e6;
  facility.paused = true;
  expect(build()[1]).toMatchObject({
    active: false,
    producing: false,
    motionKey,
  });
  facility.paused = false;
  facility.yearsToBuildLeft = 0.25;
  const building = build()[1];
  expect(building).toMatchObject({
    active: false,
    producing: false,
    motionKey,
  });
  expect(building.model.key).toContain(":construction");
});

it("keeps the operating base lit when a separate map badge reports construction", () => {
  const { builder } = setup();
  const { view } = operatingView();
  const tiles = [view.tile];
  const opening = builder.build([view], tiles, [], 0, "run")[1];
  const badge = jest
    .spyOn(facilityStatus, "facilityMapStatus")
    .mockReturnValue({
      kind: "construction",
      label: "Adding capacity",
    });
  try {
    const result = builder.build([view], tiles, [], 0, "run");
    expect(result[1]).toMatchObject({ active: true, producing: true });
    expect(result[1].model).toBe(opening.model);
  } finally {
    badge.mockRestore();
  }
});

it.each(["Battery", "Pumped Hydro"] as const)(
  "animates charging %s without claiming production",
  (technology) => {
    const { builder } = setup();
    const { game, view } = operatingView();
    game.date.year = 2025;
    const quote = STORAGE(
      { ...game, location: { ...game.location, id: "Boston" } },
      100e6,
    ).find((quote) => quote.name === technology)!;
    expect(quote).toBeDefined();
    const facility: StorageOperatingType = {
      ...quote,
      id: 500,
      currentW: -20e6,
      currentWh: 50e6,
      yearsToBuildLeft: 0,
      minuteCreated: 0,
      loanAmountTotal: 0,
      loanAmountLeft: 0,
      loanMonthlyPayment: 0,
      interestRate: 0,
      lifetimeWh: 0,
      lifetimePotentialWh: 0,
      lifetimeRevenue: 0,
      lifetimeExpenses: 0,
    };
    const tile: TerritoryTileView = {
      ...view,
      facility,
      operatingFacility: facility,
    };
    const tiles = [view.tile];
    const charging = builder.build([tile], tiles, [], 0, "run");
    expect(charging[1]).toMatchObject({ active: true, producing: false });
    expect(charging[1].waterLevel).toBe(
      technology === "Pumped Hydro" ? 50e6 / facility.peakWh : undefined,
    );
    facility.currentW = 20e6;
    facility.currentWh = 20e6;
    const discharging = builder.build([tile], tiles, [], 1, "run");
    expect(discharging[1]).toMatchObject({ active: true, producing: true });
    expect(discharging[1]).not.toBe(charging[1]);
    expect(discharging[1].motionKey).toBe(charging[1].motionKey);
    expect(discharging[1].waterLevel).toBe(
      technology === "Pumped Hydro" ? 20e6 / facility.peakWh : undefined,
    );
  },
);

it("uses the surveyed drainage for canonical coordinates and leaves renamed locations to local topology", () => {
  const paris = { id: "Paris", name: "Paris", lat: 48.8566, long: 2.3522 };
  const direction = regionalDrainage(paris);
  expect(direction?.[0]).toBeLessThan(0);
  expect(
    regionalDrainage({ ...paris, lat: 32.3, long: -95.3 }),
  ).toBeUndefined();
});

it.each([10e6, 200e6, 600e6])(
  "fits a %i W dam and its construction at the downstream end of a river bend",
  (peakW) => {
    const builder = new SceneBuilder({
      terrain: getTerrainModel,
      structure: getStructureModel,
    });
    const center = view();
    const hydro = {
      name: "Hydro" as const,
      fuel: "Hydro" as const,
      peakW,
      yearsToBuildLeft: 0,
    };
    center.tile = { ...center.tile, terrain: "river" };
    const west = { ...view(-1).tile, q: -1, terrain: "river" as const };
    const northeast = {
      ...west,
      id: "green-uplands:site-3" as const,
      q: 1,
      r: -1,
    };
    const coast = {
      ...northeast,
      id: "green-uplands:site-4" as const,
      q: 2,
      terrain: "ocean" as const,
    };
    const tiles = [center.tile, west, northeast, coast];
    const built = builder.build(
      [{ ...center, facility: hydro }],
      tiles,
      [],
      0,
      "run",
    );
    const dam = built.find(({ id }) => id.startsWith("structure:"))!;
    expect(dam.position[0]).toBeGreaterThan(0.055);
    expect(dam.position[2]).toBeLessThan(-0.055);
    const { model } = dam;
    let farthest = 0;
    for (const { mesh } of model.parts) {
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const x = Math.abs(mesh.positions[i] + dam.position[0]);
        const z = Math.abs(mesh.positions[i + 2] + dam.position[2]);
        farthest = Math.max(farthest, x, x / 2 + (z * Math.sqrt(3)) / 2);
      }
    }
    expect(farthest).toBeLessThanOrEqual(0.500001);
    const spill = model.parts.find((part) => part.motion === "flow")!.mesh
      .positions;
    let x = 0;
    let z = 0;
    for (let i = 0; i < spill.length; i += 3) {
      x += spill[i];
      z += spill[i + 2];
    }
    expect(x).toBeGreaterThan(0);
    expect(z).toBeLessThan(0);
    const building = builder.build(
      [
        {
          ...center,
          facility: { ...hydro, yearsToBuild: 1, yearsToBuildLeft: 0.15 },
        },
      ],
      tiles,
      [],
      0,
      "run",
    );
    const construction = building.find(({ id }) =>
      id.startsWith("structure:"),
    )!;
    expect(construction.position).toEqual(dam.position);
    expect(construction.model).not.toBe(model);
    expect(construction.model.terminals).toEqual(model.terminals);
  },
);

it.each(["standard", "high"] as const)(
  "keeps the %s dam and powerhouse inside their hex throughout construction",
  (graphicsQuality) => {
    const builder = new SceneBuilder({
      graphicsQuality,
      terrain: getTerrainModel,
      structure: (kind, growth, size, stage, terrain) =>
        getStructureModel(kind, growth, size, stage, terrain, graphicsQuality),
    });
    const site = view();
    site.tile = { ...site.tile, terrain: "river" };
    for (const [q, r] of HEX_NEIGHBORS) {
      const coast = { ...view(1).tile, q, r, terrain: "ocean" as const };
      const tiles = [site.tile, coast];
      for (const peakW of [10e6, 200e6, 600e6]) {
        for (const yearsToBuildLeft of [1, 0.7, 0.45, 0.15, 0]) {
          const [dam] = builder
            .build(
              [
                {
                  ...site,
                  facility: {
                    name: "Hydro",
                    fuel: "Hydro",
                    peakW,
                    yearsToBuild: 1,
                    yearsToBuildLeft,
                  },
                },
              ],
              tiles,
              [],
              0,
              "run",
            )
            .filter(({ id }) => id.startsWith("structure:"));
          expect(dam).toBeDefined();
          let farthest = 0;
          for (const { mesh, position, flowAmplitude } of dam.model.parts) {
            for (let i = 0; i < mesh.positions.length; i += 3) {
              for (const phase of [-1, 1]) {
                const x = Math.abs(
                  mesh.positions[i] +
                    dam.position[0] +
                    (position?.[0] ?? 0) +
                    phase * (flowAmplitude?.[0] ?? 0),
                );
                const z =
                  mesh.positions[i + 2] +
                  dam.position[2] +
                  (position?.[2] ?? 0) +
                  phase * (flowAmplitude?.[2] ?? 0);
                const y =
                  mesh.positions[i + 1] +
                  dam.position[1] +
                  (position?.[1] ?? 0) +
                  phase * (flowAmplitude?.[1] ?? 0);
                const extent = (z: number) =>
                  x / 2 + (Math.abs(z) * Math.sqrt(3)) / 2;
                farthest = Math.max(
                  farthest,
                  x,
                  extent(z),
                  extent(z - (y * CAMERA_COS) / CAMERA_SIN),
                );
              }
            }
          }
          expect(farthest).toBeLessThanOrEqual(0.500001);
        }
      }
    }
  },
);

it("routes Kariba's lake through the spillway and leaves the undeveloped Kafue bend open", () => {
  const views = regionalMapViews(createGame({ scenarioId: 114, seed: 12345 }));
  const kariba = views.find(({ tile }) => tile.hydroSiteId === "kariba-zmb")!;
  const kafue = views.find(
    ({ tile }) => tile.hydroSiteId === "kafue-gorge-zmb",
  )!;
  const scene = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  }).build(
    [kariba, kafue],
    views.map(({ tile }) => tile),
    [],
    0,
    "run",
    undefined,
    views,
  );
  const terrain = (site: TerritoryTileView) =>
    scene.find(({ id }) => id === `terrain:${site.tile.id}`)!.model;
  const dam = terrain(kariba);
  // Away from the abutments the pool has a lake bank at grade, not
  // an elevated levee that exposes sediment even at full capacity.
  const upstream = [0.16, -Math.sqrt(3) * 0.16] as const;
  expect(surfaceHeight(dam, ...upstream)).toBe(0);
  expect(
    scene.find(({ id }) => id === `terrain:${kariba.tile.id}`)!.cornerFog,
  ).toBeDefined();
  // Lift only the requested triangles for the height probe so missing water
  // is distinguishable from a surface at zero elevation.
  const covers = (
    material: "watershed-water" | "river-water",
    x: number,
    z: number,
  ) =>
    surfaceHeight(
      {
        ...dam,
        parts: dam.parts
          .filter((part) => part.material === material)
          .map((part) => ({ ...part, position: [0, 1, 0] })),
      },
      x,
      z,
    ) > 0;
  // West lake mouth to the pool, then southwest out beneath the spillway.
  for (const [x, z] of [
    [-0.49, 0],
    [-0.37, -0.04],
    [-0.22, -0.04],
    [0, 0],
    [-0.1, Math.sqrt(3) * 0.1],
  ])
    expect(covers("watershed-water", x, z)).toBe(true);
  for (const t of [0.14, 0.18, 0.24])
    expect(covers("river-water", -t, Math.sqrt(3) * t)).toBe(true);
  for (const side of [-0.185, 0.185])
    expect(
      surfaceHeight(
        dam,
        (side * Math.sqrt(3)) / 2 - 0.12,
        side / 2 + 0.12 * Math.sqrt(3),
      ),
    ).toBeGreaterThan(0);
  expect(
    terrain(kafue).parts.some(
      (part) =>
        part.reservoirBearing !== undefined ||
        part.spillwayBearing !== undefined,
    ),
  ).toBe(false);
});

it.each(HEX_NEIGHBORS)(
  "catches spillway water inside a terminal basin fed from (%i,%i)",
  (q, r) => {
    const site = view();
    const edge = HEX_NEIGHBORS.findIndex(([x, y]) => x === q && y === r);
    site.tile = { ...site.tile, terrain: "river", waterMask: 1 << edge };
    const source = {
      ...view(1).tile,
      q,
      r,
      terrain: "river" as const,
      waterMask: 1 << ((edge + 3) % 6),
    };
    const hydro = {
      name: "Hydro" as const,
      fuel: "Hydro" as const,
      peakW: 200e6,
      yearsToBuildLeft: 0,
    };
    const [ground] = new SceneBuilder({
      terrain: getTerrainModel,
      structure: getStructureModel,
    }).build(
      [{ ...site, facility: hydro }],
      [site.tile, source],
      [],
      0,
      "run",
      undefined,
      undefined,
      [-q, -r],
    );
    const [x, , z] = tilePosition3D(source);
    const tail = {
      ...ground.model,
      parts: ground.model.parts
        .filter((part) => part.spillwayBearing !== undefined)
        .map((part) => ({ ...part, position: [0, 1, 0] as const })),
    };
    expect(surfaceHeight(tail, -x * 0.28, -z * 0.28)).toBeGreaterThan(0);
    expect(surfaceHeight(tail, -x * 0.49, -z * 0.49)).toBe(0);
  },
);

it("banks both ends of the Burlington dam on the generated Lake Champlain map", () => {
  const game = createGame({ scenarioId: 116, seed: 0x40000000 });
  const views = regionalMapViews(game);
  const dam = views.find(
    ({ operatingFacility }) => operatingFacility?.fuel === "Hydro",
  )!;
  expect(dam.tile.id).toBe("frontier:0:-1");
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const scene = builder.build(
    [dam],
    views.map(({ tile }) => tile),
    [],
    0,
    "run",
    undefined,
    views,
  );
  const ground = scene.find(({ id }) => id === `terrain:${dam.tile.id}`)!;
  const bearing = (5 * Math.PI) / 6;
  const shorelineAt = (across: number, downstream: number) =>
    surfaceHeight(
      ground.model,
      across * Math.cos(bearing) + downstream * Math.sin(bearing),
      -across * Math.sin(bearing) + downstream * Math.cos(bearing),
    );
  expect(shorelineAt(-0.185, 0.24)).toBeGreaterThan(0.003);
  expect(shorelineAt(0.185, 0.24)).toBeGreaterThan(0.003);
  expect(shorelineAt(0, 0.24)).toBe(0);
  expect(dam.tile).toHaveProperty("damOutlet", 0);
  const banks = HEX_NEIGHBORS.flatMap(([dq, dr], edge) =>
    (dam.tile.damBankMask ?? 0) & (1 << edge)
      ? views.filter(
          ({ tile }) =>
            tile.q === dam.tile.q + dq && tile.r === dam.tile.r + dr,
        )
      : [],
  );
  expect(banks).toHaveLength(2);
  expect(banks.map(({ tile }) => tile.terrain)).toEqual(["hills", "plains"]);
});

it("drives the connected lake upstream of a dam from a single reservoir level", () => {
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const { facility } = operatingView();
  if (isStorage(facility)) throw new Error("Expected a starting generator");
  const hydro = {
    ...facility,
    fuel: "Hydro" as const,
    minuteOperational: 0,
    reservoirCapacityWh: 100,
    reservoirWh: 27,
  };
  const water = (
    q: number,
    r: number,
    terrain: "lake" | "river" | "ocean",
    waterMask?: number,
  ): TerritoryTileView => ({
    ...view(),
    tile: {
      ...view().tile,
      id: `frontier:${q}:${r}`,
      q,
      r,
      terrain,
      waterMask,
    },
  });
  const dam = {
    ...water(0, 0, "river"),
    facility: hydro,
    operatingFacility: hydro,
  };
  const near = water(-1, 0, "lake");
  const far = water(-3, 0, "lake");
  const upstreamRiver = water(-2, 0, "river");
  const source = water(-4, 0, "river", 1 << 1);
  const separate = water(-2, 1, "lake", 0);
  const tailwater = water(1, 0, "lake");
  const mouth = water(2, 0, "river");
  const ocean = water(3, 0, "ocean");
  const views = [
    dam,
    near,
    far,
    separate,
    tailwater,
    mouth,
    ocean,
    upstreamRiver,
    source,
  ];
  const tiles = views.map(({ tile }) => tile);
  const build = (visible = views, board = views) => {
    const instances = builder.build(
      visible,
      tiles,
      [],
      0,
      "run",
      undefined,
      board,
    );
    return (item: TerritoryTileView) =>
      instances.find(({ id }) => id === `terrain:${item.tile.id}`)!;
  };
  const low = build();
  expect(
    [dam, near, far, upstreamRiver, source].map((item) => low(item).waterLevel),
  ).toEqual([0.27, 0.27, 0.27, 0.27, 0.27]);
  expect(
    [separate, tailwater, mouth, ocean].map((item) => low(item).waterLevel),
  ).toEqual([undefined, undefined, undefined, undefined]);
  const levelRange = (item: MapInstance) =>
    item.model.parts.find(({ waterLevelRange }) => waterLevelRange)
      ?.waterLevelRange;
  expect(levelRange(low(dam))).toBeDefined();
  expect(levelRange(low(near))).toEqual(levelRange(low(dam)));
  expect(levelRange(low(far))).toEqual(levelRange(low(dam)));

  for (const river of [upstreamRiver, source]) {
    const surface = low(river).model.parts.find(
      (part) => part.waterLevelRange,
    )!;
    expect(surface.waterLevelRange).toEqual(levelRange(low(dam)));
    expect(surface.mesh.positions.every((v, i) => i % 3 !== 1 || v === 0)).toBe(
      true,
    );
  }
  hydro.reservoirWh = 0;
  const dry = build([far, source]);
  expect(dry(source).waterLevel).toBe(0);
  expect(dry(far).waterLevel).toBe(0);
  expect(dry(far).model).toBe(low(far).model);

  const second = { ...hydro, reservoirWh: 62 };
  const upstreamDam = { ...near, facility: second, operatingFacility: second };
  const cascade = build(
    [dam, upstreamDam, far, upstreamRiver],
    [dam, upstreamDam, ...views.slice(2)],
  );
  expect(cascade(dam).waterLevel).toBe(0);
  expect(cascade(upstreamDam).waterLevel).toBe(0.62);
  expect(cascade(upstreamRiver).waterLevel).toBe(0.62);
  expect(cascade(far).waterLevel).toBe(0.62);

  const retired: TerritoryTileView = {
    ...dam,
    facility: undefined,
    operatingFacility: undefined,
    reservoirSite: true,
  };
  const retiredBoard = [retired, ...views.slice(1)];
  const released = build(retiredBoard, retiredBoard);
  expect(released(dam).model).toBe(low(dam).model);
  expect(released(far).model).toBe(low(far).model);
  expect(released(far).waterLevel).toBeUndefined();
});

it("shows the changing reservoir level to both the owner and a co-op peer", () => {
  const cities = [getSimLocation("Sacramento")!, getSimLocation("SF")!];
  cities.forEach(loadSimData);
  const spec = newMatchSpec(
    {
      ...COOP_TEST_SPEC,
      customScenario: {
        ...COOP_TEST_SPEC.customScenario!,
        locationId: "Sacramento",
        location: cities[0],
        seed: 931,
        facilities: [
          {
            name: "Hydro",
            fuel: "Hydro",
            peakW: 10e6,
            hydroSiteId: "folsom-us",
          },
        ],
      },
    },
    2,
    cities,
  );
  const world = createWorld(spec, coopSeats(2), "folsom-reservoir", "opening");
  const centers = world.seats.map(({ id }) => {
    const projection = multiplayerTerritoryProjection(
      roomView(world, id).game!,
    )!;
    return projection.coordinates({ q: 0, r: 0 });
  });
  expect(centers[0]).toEqual(centers[1]);
  expect(centers[0].lat).toBeCloseTo((cities[0].lat + cities[1].lat) / 2);
  const hydro = world.grids[0].facilities[0];
  if (isStorage(hydro) || hydro.fuel !== "Hydro")
    throw new Error("Expected a conventional hydro dam");
  const builders = world.seats.map(
    () =>
      new SceneBuilder({
        terrain: getTerrainModel,
        structure: getStructureModel,
      }),
  );
  for (const level of [0.25, 0.75, 0]) {
    hydro.reservoirWh = hydro.reservoirCapacityWh! * level;
    expect(
      world.seats.map(({ id }, i) => {
        const views = multiplayerTerritoryViews(roomView(world, id).game!);
        const dam = views.find(({ tile }) => tile.id === hydro.tileId)!;
        return builders[i]
          .build(
            [dam],
            views.map(({ tile }) => tile),
            [],
            0,
            "run",
            undefined,
            views,
          )
          .find(({ id }) => id === `terrain:${dam.tile.id}`)?.waterLevel;
      }),
    ).toEqual([level, level]);
  }
});

it("follows the conventional hydro reservoir without rebuilding the terrain", () => {
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const { view, facility } = operatingView();
  if (isStorage(facility)) throw new Error("Expected a starting generator");
  const hydro = {
    ...facility,
    fuel: "Hydro" as const,
    minuteOperational: 0,
    reservoirCapacityWh: 100,
    reservoirWh: 27,
  };
  const tile = {
    ...view,
    tile: { ...view.tile, terrain: "lake" as const },
    facility: hydro,
    operatingFacility: hydro,
  };
  const tiles = [tile.tile];
  const build = () => builder.build([tile], tiles, [], 0, "run");
  const low = build();
  const surface = low[0].model.parts.find(
    (part) => part.material === "reservoir-water",
  );
  expect(low[0].waterLevel).toBe(0.27);
  expect(surface).toBeDefined();
  expect(
    low[0].model.parts.some((part) => part.material === "river-water"),
  ).toBe(true);
  expect(low[1].waterLevel).toBeUndefined();
  hydro.reservoirWh = 80;
  const high = build();
  expect(high[0].waterLevel).toBe(0.8);
  expect(high[0].model).toBe(low[0].model);
  expect(high[1].model).toBe(low[1].model);
});

it("keeps the carved basin when the plant stops operating or is removed", () => {
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const { view, facility } = operatingView();
  if (isStorage(facility)) throw new Error("Expected a starting generator");
  const hydro = {
    ...facility,
    fuel: "Hydro" as const,
    currentW: 1e6,
    minuteOperational: 0,
    reservoirCapacityWh: 100,
    reservoirWh: 27,
  };
  const operating = {
    ...view,
    tile: { ...view.tile, terrain: "lake" as const },
    facility: hydro,
    operatingFacility: hydro,
  };
  // The dam is still on the tile, but no operating plant sets its reservoir.
  const idle = { ...operating, operatingFacility: undefined };
  const tiles = [operating.tile];
  const build = (tile: typeof operating | typeof idle) =>
    builder.build([tile], tiles, [], 0, "run");
  const running = build(operating);
  expect(running[0].waterLevel).toBe(0.27);
  expect(running[1].active).toBe(true);
  expect(running[0].spillwayActive).toBe(true);
  expect(
    running[0].model.parts.some((part) => part.material === "reservoir-water"),
  ).toBe(true);
  const stopped = build(idle);
  expect(stopped[0].waterLevel).toBeUndefined();
  expect(stopped[0].spillwayActive).toBeUndefined();
  expect(stopped[0].model).toBe(running[0].model);
  const retired = {
    ...idle,
    facility: undefined,
    reservoirSite: true,
  };
  const rebuilt = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  }).build([retired], tiles, [], 0, "run");
  expect(rebuilt).toHaveLength(1);
  expect(rebuilt[0].waterLevel).toBeUndefined();
  expect(rebuilt[0].spillwayActive).toBeUndefined();
  expect(rebuilt[0].model).toBe(running[0].model);
  // Operating again restores the same reservoir terrain, with no new model.
  const resumed = build(operating);
  expect(resumed[0].waterLevel).toBe(0.27);
  expect(resumed[0].spillwayActive).toBe(true);
  expect(resumed[0].model).toBe(running[0].model);
});

it("leaves city activity unknown even when an unrelated facility is present in its view", () => {
  const { builder } = setup();
  const { game, facility } = operatingView();
  const city = regionalMapViews(game).find((view) => view.tile.city)!;
  const tile = { ...city, facility, operatingFacility: facility };
  const result = builder.build([tile], [tile.tile], [], 0, "run");

  const hub = result.find(({ id }) => id === `structure:${tile.tile.id}`);
  expect(hub).toMatchObject({ active: false, producing: false });
});

test("frost follows the land surface as cold starts and ends, independently of structures", () => {
  const dry = view();
  const cold: TerritoryTileView = {
    ...dry,
    disaster: { frost: "derate", condition: "Extreme cold" },
  };
  const { builder } = setup();
  const tiles = [dry.tile];
  const [ground, tower] = builder.build([dry], tiles, [], 0, "run");
  const [frosted, sameTower] = builder.build([cold], tiles, [], 15, "run");
  expect(frosted.frost).toBe(true);
  expect(frosted.model).toBe(ground.model);
  expect(sameTower).toEqual(tower);
  expect(sameTower).not.toMatchObject({ frost: true });
  const [thawed] = builder.build([dry], tiles, [], 30, "run");
  expect(thawed).not.toMatchObject({ frost: true });
  expect(thawed.model).toBe(ground.model);
});

const raisedTerrains = ["hills", "mountain"] as const;
const landRenewables = [
  { name: "Solar", fuel: "Sun", peakW: 25e6 },
  { name: "Wind", fuel: "Wind", peakW: 100e6 },
  { name: "Airborne Wind", fuel: "Airborne Wind", peakW: 100e6 },
] as const;

describe.each(raisedTerrains)("renewable sites on %s", (terrain) => {
  test.each(landRenewables)(
    "$name leaves the contours and neighboring saddle intact at every build stage",
    (plant) => {
      const site: TerritoryTileView = {
        ...view(),
        tile: { ...view().tile, terrain },
        developed: false,
      };
      const neighbor: TerritoryTileView = {
        ...view(1),
        tile: { ...view(1).tile, terrain },
        developed: false,
      };
      const board = [site.tile, neighbor.tile];
      const builder = new SceneBuilder({
        terrain: getTerrainModel,
        structure: getStructureModel,
      });
      const build = (current: TerritoryTileView) =>
        builder.build([current, neighbor], board, [], 0, "run");
      const [ground, adjacent] = build(site);
      expect(ground.model.height).toBeGreaterThan(0.1);
      for (const yearsToBuildLeft of [4, 3, 2, 1, 0]) {
        const facility = { ...plant, yearsToBuildLeft, yearsToBuild: 4 };
        const [occupied, structure, second] = build({
          ...site,
          developed: true,
          facility,
        });
        expect(occupied.model).toBe(ground.model);
        expect(second.model).toBe(adjacent.model);
        expect(structure.id).toBe(`structure:${site.tile.id}`);
      }
    },
  );
});

test("hail hits the ground and panels, then leaves only fractured panels during repairs", () => {
  const tile: TerritoryTileView = {
    ...view(),
    facility: { name: "Solar", fuel: "Sun", peakW: 6e6, yearsToBuildLeft: 0 },
  };
  const board = [tile.tile];
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const [ground, intact] = builder.build([tile], board, [], 0, "run");
  const [, stones, damaged] = builder.build(
    [{ ...tile, disaster: { hail: "impact", condition: "Hail strike" } }],
    board,
    [],
    15,
    "run",
  );
  expect(ground.model).toBe(
    builder.build([tile], board, [], 30, "run")[0].model,
  );
  expect(stones.model.key).toBe("weather:hail");
  expect(stones.model.parts).toHaveLength(12);
  const surfaces = stones.model.parts.map(({ mesh, position }) => {
    const [x, y, z] = position!;
    const groundY = surfaceHeight(ground.model, x, z);
    const panelY = damaged.position[1] + surfaceHeight(damaged.model, x, z);
    const stoneRadius = Math.max(
      ...mesh.positions.filter((_value, index) => index % 3 === 1),
    );
    expect(y - stoneRadius).toBeCloseTo(Math.max(groundY, panelY), 6);
    return panelY > groundY ? "panel" : "ground";
  });
  expect(surfaces).toEqual(expect.arrayContaining(["ground", "panel"]));
  expect(damaged.model.key).toBe("structure:solar-hail-damaged:small");
  const unbuilt = builder.build(
    [
      {
        ...tile,
        facility: { ...tile.facility!, yearsToBuildLeft: 1, yearsToBuild: 1 },
        disaster: { hail: "impact", condition: "Hail strike" },
      },
    ],
    board,
    [],
    20,
    "run",
  );
  expect(unbuilt).toHaveLength(2);
  expect(unbuilt[1].model.parts).toEqual(
    getStructureModel("solar", [], "small", 0).parts,
  );
  expect(damaged.model.terminals).toEqual(intact.model.terminals);
  expect(damaged.model.parts[0].mesh.positions).not.toEqual(
    intact.model.parts[0].mesh.positions,
  );

  const repairing = builder.build(
    [
      {
        ...tile,
        disaster: { hail: "damage", condition: "Hail repairs in progress" },
      },
    ],
    board,
    [],
    90,
    "run",
  );
  expect(repairing).toHaveLength(2);
  expect(repairing[1].model).toBe(damaged.model);
  expect(builder.build([tile], board, [], 720, "run")[1].model).toBe(
    intact.model,
  );
});

test("raises a tower from the foundation, then connects wires to its finished terminals", () => {
  const neighbor = view(1);
  const site = view();
  const pending: TerritoryTileView = {
    ...site,
    developed: false,
    connection: { startedMinute: 0, towerMinute: 120, connectionMinute: 120 },
  };
  const tiles = [site.tile, neighbor.tile];
  const builder = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  });
  const snapshot = (minute: number) => {
    const views = [minute >= 120 ? site : pending, neighbor];
    const wires = hexWires(
      tiles,
      ({ id }) => !!views.find(({ tile }) => tile.id === id)?.developed,
    );
    const scene = builder.build(views, tiles, wires, minute, "run");
    const tower = scene.find(({ id }) => id === `structure:${site.tile.id}`)!;
    return {
      height: tower.model.height,
      terminal: tower.model.terminals[0],
      wires: scene.flatMap(({ model }) => model.connections ?? []),
    };
  };
  const foundation = snapshot(0);
  const framing = snapshot(60);
  const ready = snapshot(120);
  expect(foundation.height).toBeLessThan(framing.height);
  expect(framing.height).toBeLessThan(ready.height);
  expect(foundation.wires).toHaveLength(0);
  expect(framing.wires).toHaveLength(0);
  expect(ready.wires).toHaveLength(1);
  expect(ready.wires[0].start[1]).toBeCloseTo(ready.terminal[1]);
});

test("gives a city on a lake a shore big enough to read it by", () => {
  // Burlington's home hex is lake: its sliver of bank shrank the city to a speck.
  const views = regionalMapViews(createGame({ scenarioId: 116, seed: 188 }));
  const home = views.find(({ tile }) => tile.id === "frontier:0:0")!;
  expect(home.tile.terrain).toBe("lake");
  const size = home.tile.city!.size;
  const scene = new SceneBuilder({
    terrain: getTerrainModel,
    structure: getStructureModel,
  }).build(
    views,
    views.map(({ tile }) => tile),
    [],
    0,
    "run",
  );
  const part = (name: string) =>
    scene.find(({ id }) => id === `${name}:${home.tile.id}`)!.model;
  const city = part("structure");
  expect(
    city.height / getStructureModel(`city-${size}`).height,
  ).toBeGreaterThan(0.4);
  // Every corner of its pavement is still on the drawn shore, not in the water.
  const ground = part("terrain");
  const paving = city.parts[0];
  const [px, py, pz] = paving.position ?? [0, 0, 0];
  const { positions } = paving.mesh;
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i + 1] + py > 1e-6) continue;
    const x = positions[i] + px,
      z = positions[i + 2] + pz;
    const spot = {
      west: x - 1e-4,
      east: x + 1e-4,
      north: z - 1e-4,
      south: z + 1e-4,
    };
    expect([x, z, isDryRiverLot(spot, ground)]).toEqual([x, z, true]);
  }
});

test("draws every shape of lake city shore", () => {
  for (let ports = 1; ports < 64; ports++)
    for (const adjacentEdges of [
      0,
      ports & 0b101101,
      ports & 0b011010,
      ports,
    ]) {
      const edges = [0, 1, 2, 3, 4, 5].filter((edge) => ports & (1 << edge));
      for (let variant = 0; variant < 4; variant++)
        expect(() =>
          getTerrainModel("lake", {
            ports: edges,
            adjacentEdges,
            variant,
            waterfront: true,
          }),
        ).not.toThrow();
    }
});

test.each([
  ["Tripoli", 0.33],
  ["Tunis", 0.19],
] as const)(
  "%s arch soffit faces down into the opening",
  (city, lintelHeight) => {
    const { positions, normals } = landmarkSites.get(city)!.build()
      .parts[0].mesh;
    const curved: number[] = [];
    for (let i = 0; i < normals.length; i += 9) {
      if (
        positions[i + 1] < lintelHeight &&
        normals[i] &&
        normals[i + 1] &&
        normals[i + 2] === 0
      )
        curved.push(normals[i + 1]);
    }
    expect(curved).toHaveLength(24);
    expect(Math.max(...curved)).toBeLessThan(0);
  },
);

test("Taipei infill keeps the neighboring building lots clear", () => {
  const { site, scene } = landmarkScene("Taipei");
  const { positions, normals } = scene
    .find((part) => part.id === "city-buildings:" + site.tile.id)!
    .model.parts.find((p) => p.castsShadow === false && !p.material)!.mesh;
  // Each paved foundation has one upward quad, regardless of hidden faces.
  const tops = positions.filter((_, i) => normals[i - (i % 3) + 1] > 0.99);
  expect(tops.length % 18).toBe(0);
  const lots: ReturnType<typeof cityProjectBounds>[] = [];
  for (let i = 0; i < tops.length; i += 18) {
    const vertices = tops.slice(i, i + 18);
    const x = vertices.filter((_, j) => j % 3 === 0),
      z = vertices.filter((_, j) => j % 3 === 2);
    const west = Math.min(...x),
      east = Math.max(...x),
      north = Math.min(...z),
      south = Math.max(...z);
    for (const other of lots)
      expect(
        west >= other.east ||
          east <= other.west ||
          north >= other.south ||
          south <= other.north,
      ).toBe(true);
    lots.push({ west, east, north, south });
  }
  expect(lots.length).toBeGreaterThan(1);
});

test.each(["plains", "hills", "mountain"] as const)(
  "only commissioned tracker arrays on %s pivot, and hail stows them",
  (terrain) => {
    const site = view();
    site.tile = { ...site.tile, terrain };
    const board = [site.tile];
    const builder = new SceneBuilder({
      terrain: getTerrainModel,
      structure: getStructureModel,
    });
    const plant = (
      solarTrackers: boolean,
      yearsToBuildLeft = 0,
      hail = false,
    ) =>
      builder
        .build(
          [
            {
              ...site,
              facility: {
                name: "Solar",
                fuel: "Sun",
                peakW: 200e6,
                yearsToBuildLeft,
                yearsToBuild: 1,
                resilience: { solarTrackers },
              },
              disaster: hail
                ? { hail: "impact", condition: "Hail strike" }
                : undefined,
            },
          ],
          board,
          [],
          0,
          "run",
        )
        .find((i) => i.id.startsWith("structure:"))!.model;
    const fixed = plant(false);
    const moving = plant(true);
    const trackers = moving.parts.filter((p) => p.motion === "tracker");
    const axes = trackers[0].mesh.trackerAxes;
    const rows = axes
      ? new Set(axes.filter((_, i) => i % 3 === 0)).size
      : trackers.length;
    expect(rows).toBe(3);
    expect(fixed.parts.some((p) => p.motion === "tracker")).toBe(false);
    expect(moving.terminals).toEqual(fixed.terminals);
    expect(plant(true, 1).parts.some((p) => p.motion === "tracker")).toBe(
      false,
    );
    const stowed = plant(true, 0, true);
    expect(stowed.parts.some((p) => p.motion === "tracker")).toBe(false);
    expect(stowed).not.toBe(plant(false, 0, true));
    // The stowed panels are baked into the solid mesh so hail can hit them.
    const { colors, normals } = stowed.parts[0].mesh;
    const glass = colors.findIndex(
      (_, i) =>
        i % 3 === 0 &&
        PALETTE.solar.every((c, j) => Math.abs(c - colors[i + j]) < 1e-5) &&
        normals[i + 1] > 0.1,
    );
    expect(glass).toBeGreaterThanOrEqual(0);
    expect(-normals[glass] / normals[glass + 1]).toBeCloseTo(Math.sqrt(3));
    expect(plant(true)).toBe(moving);
  },
);
