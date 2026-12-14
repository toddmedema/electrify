import type { TerritoryTileDefinition } from "../data/TerritoryTiles";
import {
  ordinarySiteLimitList,
  projectPlacementNote,
  reachedCapacityReason,
  sizeContextLine,
  supportingSizeLimit,
  tileSiteLimitLabel,
} from "./SiteLimitCopy";
import { formatWatts } from "./Format";

const format = (value: number) => formatWatts(value);

function tile(
  terrain: TerritoryTileDefinition["terrain"],
  siteKind: NonNullable<TerritoryTileDefinition["siteKind"]>,
  maxPeakW = 0,
): Extract<TerritoryTileDefinition, { maxPeakW: number }> {
  return {
    id: `${terrain}-${siteKind}` as TerritoryTileDefinition["id"],
    territoryId: "champlain",
    q: 0,
    r: 0,
    terrain,
    siteKind,
    maxPeakW,
  };
}

describe("size context", () => {
  it("names the site limit when ordinary land varies and the technology is larger", () => {
    expect(
      sizeContextLine({
        shown: 150e6,
        technologyLimit: 2e9,
        siteLimits: [25e6, 150e6, 75e6],
        format,
      }),
    ).toBe("Up to 150MW · depends on site");
  });

  it("names the technology when every open site can hold it", () => {
    expect(
      sizeContextLine({
        shown: 50e6,
        technologyLimit: 50e6,
        siteLimits: [400e6, 1000e6],
        format,
      }),
    ).toBe("50MW technology limit");
  });

  it("warns that some sites are smaller when the technology sits between them", () => {
    expect(
      sizeContextLine({
        shown: 500e6,
        technologyLimit: 500e6,
        siteLimits: [400e6, 1000e6],
        format,
      }),
    ).toBe("500MW technology limit · smaller on some sites");
    expect(
      sizeContextLine({
        shown: 1.6e9,
        technologyLimit: 1.7e9,
        siteLimits: [1.6e9, 4e9],
        format,
      }),
    ).toBe("1.6GW technology limit");
  });

  it("drops the range when every open site shares one cap", () => {
    expect(
      sizeContextLine({
        shown: 150e6,
        technologyLimit: 2e9,
        siteLimits: [150e6, 150e6],
        format,
      }),
    ).toBe("150MW site limit");
  });

  it("names the selected land when it is the tighter cap", () => {
    expect(
      sizeContextLine({
        shown: 25e6,
        technologyLimit: 2e9,
        siteLimits: [],
        terrain: "mountain",
        siteLimit: 25e6,
        format,
      }),
    ).toBe("25MW on this mountain");
    expect(
      sizeContextLine({
        shown: 75e6,
        technologyLimit: 2e9,
        siteLimits: [],
        terrain: "forest",
        siteLimit: 75e6,
        format,
      }),
    ).toBe("75MW in this forest");
  });

  it("names the technology when the selected land could hold more", () => {
    expect(
      sizeContextLine({
        shown: 50e6,
        technologyLimit: 50e6,
        siteLimits: [],
        terrain: "plains",
        siteLimit: 1000e6,
        format,
      }),
    ).toBe("50MW technology limit");
  });
});

describe("tile and menu labels", () => {
  it("lists the three ordinary-land classes", () => {
    expect(ordinarySiteLimitList("mountain")).toBe(
      "solar 25MW, wind 450MW, other plants and storage 400MW",
    );
    expect(tileSiteLimitLabel(tile("forest", "general"))).toBe(
      "Site limit · solar 75MW, wind 200MW, other plants and storage 600MW",
    );
  });

  it("lists city limits on a buildable urban riverbank, not on scenic water", () => {
    const river = tile("river", "general");
    expect(tileSiteLimitLabel({ ...river, urbanRiver: true })).toBe(
      "Site limit · solar 150MW, wind 300MW, other plants and storage 1GW",
    );
    expect(tileSiteLimitLabel(river)).toBeUndefined();
  });

  it("keeps a named dam's cap on an urban riverbank", () => {
    expect(
      tileSiteLimitLabel({
        ...tile("river", "hydro", 20e6),
        urbanRiver: true,
        hydroSiteId: "scenario-116-champlain-hydro-site",
      }),
    ).toBe("Champlain inherited hydro · 20MW max");
  });

  it("keeps a named site to its own cap", () => {
    expect(
      tileSiteLimitLabel({
        ...tile("lake", "hydro", 20e6),
        hydroSiteId: "scenario-116-champlain-hydro-site",
      }),
    ).toBe("Champlain inherited hydro · 20MW max");
    expect(tileSiteLimitLabel(tile("lake", "general", 0))).toBeUndefined();
    expect(tileSiteLimitLabel(tile("river", "general", 0))).toBeUndefined();
  });
});

describe("placement and upgrades", () => {
  const game = {
    date: { year: 2030 },
    scenarioId: 116,
  } as Parameters<typeof supportingSizeLimit>[2];

  it("mentions a placed tile only when it is below the catalogue", () => {
    const plains = tile("plains", "general");
    const mountain = tile("mountain", "general");
    const solar = { name: "Solar", fuel: "Sun" as const, peakW: 20e6 };
    const catalogue = supportingSizeLimit([plains, mountain], solar, game);
    expect(catalogue).toBe(150e6);
    expect(projectPlacementNote(plains, solar, catalogue)).toBeUndefined();
    expect(projectPlacementNote(mountain, solar, catalogue)).toBe(
      "25MW limit on this mountain",
    );
  });

  it("names the cap a plant has already reached", () => {
    expect(
      reachedCapacityReason({
        name: "Solar",
        technologyLimit: 2e9,
        siteLimit: 25e6,
        terrain: "mountain",
        format,
      }),
    ).toBe("Already at the 25MW limit on this mountain.");
    expect(
      reachedCapacityReason({
        name: "Oil",
        technologyLimit: 6e9,
        format,
      }),
    ).toBe("Already at Oil's 6GW limit.");
  });
});
