import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures";
import type { FrontierTerritoryId, GameType } from "../src/Types";
import { HEX_NEIGHBORS } from "../src/helpers/HexNeighbors";
import {
  multiplayerClaimQuote,
  multiplayerOwnedTileIds,
  multiplayerTerritoryClaimable,
  multiplayerTerritoryTiles,
  multiplayerTerritoryViews,
} from "../src/helpers/MultiplayerTerritory";
import { tileFitsFacility } from "../src/helpers/TerritoryTiles";
import {
  closeTileSurface,
  panToTerritoryMapTile,
  selectTerritoryMapTile,
} from "./layout";

type Actor = Pick<Page, "getByRole">;
export const territorialMap = (page: Actor) =>
  page.getByRole("region", { name: "Territorial map workspace", exact: true });

/** Find a legal Solar plot on the whole board, including virtualized tiles outside the camera. */
export function solarConnectionPlot(game: GameType, peakW: number) {
  const expansion = multiplayerTerritoryViews(game).find(
    ({ tile, route, reserved }) =>
      route?.tileIds.length === 1 &&
      !reserved &&
      tileFitsFacility(tile, { name: "Solar", fuel: "Sun", peakW }),
  );
  if (!expansion)
    throw new Error(`No adjacent Solar plot on seed ${game.seed}`);
  return expansion.tile;
}

export async function solarConnectionTarget(
  page: Page,
  game: GameType,
  peakW: number,
) {
  const target = await panToTerritoryMapTile(
    page,
    solarConnectionPlot(game, peakW),
    territorialMap(page),
  );
  await expect(target).toHaveAttribute("data-project-site", "connection");
  await expect(target).toHaveAccessibleName(
    /Total project cost.*Connection included/,
  );
  return target;
}

/** Pick the shortest neutral land route to the peer, then claim it through the map. */
export async function claimToPeerBorder(
  page: Page,
  peerId: string,
  readGame: () => Promise<GameType>,
  beforeFirstClaim?: (surface: Locator) => Promise<void>,
) {
  const opening = await readGame();
  const tiles = new Map(
    multiplayerTerritoryTiles(opening).map((tile) => [tile.id, tile]),
  );
  const queue = [...multiplayerOwnedTileIds(opening)];
  const parents = new Map<FrontierTerritoryId, FrontierTerritoryId | undefined>(
    queue.map((id) => [id, undefined]),
  );
  let path: FrontierTerritoryId[] | undefined;
  for (const id of queue) {
    const { q, r } = tiles.get(id)!;
    for (const [dq, dr] of HEX_NEIGHBORS) {
      const neighbor = `frontier:${q + dq}:${r + dr}` as const;
      const owner = opening.multiplayer!.tileOwners?.[neighbor]?.seat;
      if (owner === peerId) {
        path = [];
        for (
          let next: FrontierTerritoryId | undefined = id;
          next;
          next = parents.get(next)
        ) {
          if (parents.get(next)) path.unshift(next);
        }
        break;
      }
      const tile = tiles.get(neighbor);
      if (
        !tile ||
        owner ||
        parents.has(neighbor) ||
        !multiplayerTerritoryClaimable(tile)
      )
        continue;
      parents.set(neighbor, id);
      queue.push(neighbor);
    }
    if (path) break;
  }
  if (!path)
    throw new Error(`No claimable route to ${peerId} on seed ${opening.seed}`);
  if (!path.length) {
    const available = [...tiles.values()].find(
      (tile) => multiplayerClaimQuote(opening, tile.id)?.purchases.length === 1,
    );
    if (!available) throw new Error("No neighboring neutral land to claim");
    path.push(available.id);
  }

  const map = territorialMap(page);
  const surface = page.locator(".tileWorkspaceInspector:visible");
  for (const [index, id] of path.entries()) {
    expect(multiplayerClaimQuote(await readGame(), id)).toBeDefined();
    const target = await selectTerritoryMapTile(page, tiles.get(id)!, map);
    const claim = surface.getByRole("button", { name: /^Connect \(/ });
    await expect(claim).toBeEnabled();
    await expect(claim).toHaveAccessibleName(
      opening.multiplayer?.buildingStartingGrid
        ? /· Instant$/
        : /· [1-6] months?$/,
    );
    if (index === 0) await beforeFirstClaim?.(surface);
    await claim.click();
    await expect(target).toHaveAttribute("data-owned", "true");
    if (opening.multiplayer?.buildingStartingGrid) {
      await expect(target).not.toHaveAttribute(
        "data-connection-building",
        "true",
      );
    } else
      await expect(target).toHaveAttribute("data-connection-building", "true");
    if (await surface.isVisible()) await closeTileSurface(surface);
  }
}
