import { hexCenter } from "./TerritoryHexGeometry";
import { citySizeLabel } from "./TerritoryTileFacts";
import type { TerritoryTileDefinition } from "../../data/TerritoryTiles";
import { formatCount } from "../../helpers/Format";
import { terrainLabel } from "../../data/TerrainLabels";
export function territoryTileLabel(tile: TerritoryTileDefinition): string {
  if (tile.landmark) return terrainLabel(tile);
  if (tile.city) return tile.city.name ?? citySizeLabel(tile.city.size);
  // Rivers and lakes without a named site are scenery, not building plots.
  if (
    (tile.terrain === "river" || tile.terrain === "lake") &&
    !tile.hydroSiteId
  )
    return terrainLabel(tile);
  if (tile.id.startsWith("frontier:"))
    return `${terrainLabel(tile)} · Building site`;
  const ordinal = Number(tile.id.slice(tile.id.lastIndexOf("-") + 1)) + 1;
  return `${terrainLabel(tile)} · Site ${ordinal}`;
}
/** Stable colors for the room's at most three other companies, independent of arbitrary seat IDs. */
export function territoryPeerColors(peerIds: readonly string[]) {
  return Object.fromEntries(
    [...new Set(peerIds)]
      .sort()
      .map((id, index) => [id, `var(--territory-owner-peer-${index})`]),
  );
}

/** The same utility colors drive SVG labels and the depth-tested map meshes. */
export const TERRITORY_OWNER_PALETTE: Record<
  "dark" | "light",
  Readonly<Record<string, string>>
> = {
  light: {
    "--territory-owner-you": "#006bbb",
    "--territory-owner-valley": "#955b22",
    "--territory-owner-ridge": "#7951a6",
    "--territory-owner-municipal": "#646e47",
    "--territory-owner-peer-0": "#32766a",
    "--territory-owner-peer-1": "#96516c",
    "--territory-owner-peer-2": "#926817",
  },
  dark: {
    "--territory-owner-you": "#48b4ff",
    "--territory-owner-valley": "#d2a469",
    "--territory-owner-ridge": "#b69bdf",
    "--territory-owner-municipal": "#b0bd92",
    "--territory-owner-peer-0": "#27d6be",
    "--territory-owner-peer-1": "#ff86a6",
    "--territory-owner-peer-2": "#e8ad76",
  },
};

export function territoryOwnerColor(
  id: string,
  peerColors: Readonly<Record<string, string>>,
  /** A market's competitors in authored order; the first two have their own colors. */
  competitorIds: readonly string[] = [],
) {
  if (id === "you") return "var(--territory-owner-you)";
  const competitor = competitorIds.indexOf(id);
  if (competitor === 0) return "var(--territory-owner-valley)";
  if (competitor === 1) return "var(--territory-owner-ridge)";
  return peerColors[id.slice(5)] ?? "var(--territory-owner-municipal)";
}

/** A short usable benefit shared by painted prices and their accessible names. */
export function tilePurchaseBenefitLabel(quote: {
  benefit: "general" | "residential" | "industrial" | "hydro" | "geothermal";
  customers: number;
}): string {
  switch (quote.benefit) {
    case "residential":
    case "industrial":
      return `${formatCount(quote.customers, 2)} customers`;
    case "hydro":
      return "Hydro site";
    case "geothermal":
      return "Geothermal site";
    default:
      return "General site";
  }
}

/** Keep the full button and accessible name even when labels would collide. */
export function compactTownLabels(
  topology: readonly { tile: TerritoryTileDefinition; utilityId?: string }[],
  scale: number,
  selected?: TerritoryTileDefinition["id"],
) {
  const compact = new Set<TerritoryTileDefinition["id"]>();
  const cities = topology.filter(({ tile }) => tile.city);
  const occupied: { x: number; y: number; half: number }[] = [];
  const priority = ({ utilityId, tile }: (typeof cities)[number]) =>
    !utilityId?.startsWith("mun-") ? 0 : tile.id === selected ? 1 : 2;
  for (const entry of cities.sort((a, b) => priority(a) - priority(b))) {
    const { tile } = entry;
    const point = hexCenter(tile);
    const x = point.x * scale,
      y = point.y * scale;
    // Reserve the 160px name cap and left-side badge for existing city labels.
    const half =
      priority(entry) === 0
        ? 110
        : Math.min(80, 10 + territoryTileLabel(tile).length * 5);
    if (
      priority(entry) === 2 &&
      occupied.some(
        (other) =>
          Math.abs(other.x - x) < other.half + half + 4 &&
          Math.abs(other.y - y) < 40,
      )
    ) {
      compact.add(tile.id);
    } else occupied.push({ x, y, half });
  }
  return compact;
}
