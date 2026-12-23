import { useEffect, useMemo, useState } from "react";
import type { TerritoryTileDefinition } from "../../../data/TerritoryTiles";
import type { Site } from "./Landmarks";
import { models, regions } from "./regions";

type Entries = [string, Site][];
const cache = new Map<string, Promise<Entries>>();

// A shared board can include cities from different regions. Only city names
// belong in the initial bundle. Models are built on demand for visible boards.
export function regionsFor(tiles: readonly TerritoryTileDefinition[]) {
  const names = new Set(
    tiles.map((t) => (t.city?.municipal ? undefined : t.city?.name)),
  );
  return Object.entries(regions)
    .filter(([, cities]) => cities.some((city) => names.has(city)))
    .map(([key]) => key)
    .join(",");
}

async function readRegion(key: string): Promise<Entries> {
  const load = models.get(key);
  if (load) return (await load()).default;
  const [{ district }, response] = await Promise.all([
    import("./Architecture"),
    fetch("/landmarks/" + key + ".json"),
  ]);
  if (!response.ok) throw new Error("Unavailable landmark region " + key);
  return district(await response.json());
}

export async function loadRegions(key: string) {
  const required = new Set(key.split(","));
  const groups = await Promise.all(
    Object.keys(regions)
      .filter((region) => required.has(region))
      .map((region) => {
        let pending = cache.get(region);
        if (!pending) {
          pending = readRegion(region).catch(() => {
            // Keep the playable map and any other successful regions. Retry on
            // the next visit if the optional asset was unavailable offline.
            cache.delete(region);
            return [];
          });
          cache.set(region, pending);
        }
        return pending;
      }),
  );
  return new Map(groups.flat());
}

export function useRegionalSites(tiles: readonly TerritoryTileDefinition[]) {
  const key = useMemo(() => regionsFor(tiles), [tiles]);
  const [result, setResult] = useState<{
    key: string;
    sites: ReadonlyMap<string, Site>;
  }>();
  useEffect(() => {
    if (!key) return;
    let current = true;
    void loadRegions(key).then((sites) => {
      if (current) setResult({ key, sites });
    });
    return () => {
      current = false;
    };
  }, [key]);
  return result?.key === key ? result.sites : undefined;
}
