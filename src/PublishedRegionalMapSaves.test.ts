import "./Store";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { parseSave } from "./SaveGame";
import { regionalMapViews } from "./helpers/RegionalMap";
import { multiplayerTerritoryTiles } from "./helpers/MultiplayerTerritory";
import { hydrateWorld, savedMatchSpec } from "./multiplayer/World";
import { loadSimData } from "./testing/SimData";

const publishedSave = (file: string) =>
  JSON.parse(
    gunzipSync(
      readFileSync(join(__dirname, "testing/fixtures", file)),
    ).toString("utf8"),
  );

const boardDigest = (tiles: unknown) =>
  createHash("sha256").update(JSON.stringify(tiles)).digest("hex");

// These saves were bought and serialized in production release 69195a087.
test("the released solo Canberra board retains its paid regional plot", () => {
  loadSimData("Canberra");
  const save = parseSave(publishedSave("published-solo-v4-canberra.json.gz"));
  expect(save).toBeDefined();
  const { game } = save!;
  expect(game.regionalMapVersion).toBe(4);
  expect(game.regionalConnections).toEqual([
    {
      tileId: "frontier:-2:2",
      minute: 0,
      price: 5502464.206375982,
      connectionDistance: 2,
      connectionMinute: 2880,
    },
  ]);
  const board = regionalMapViews(game).map(({ tile, facility, owned }) => [
    tile,
    facility?.name,
    owned,
  ]);
  expect(boardDigest(board)).toBe(
    "6278d0c7b2bc33661b781cfdb4ca98bede9efdad3c80e7c93b969997a9eea267",
  );
});

test("the released shared Johor board retains its paid claim", () => {
  const checkpoint = publishedSave("published-coop-v5-johor.json.gz");
  const spec = savedMatchSpec(checkpoint);
  expect(spec.territorialVersion).toBe(5);
  spec.regionalLocations!.forEach(loadSimData);
  const restored = hydrateWorld(checkpoint);
  expect(restored.grids[0].multiplayer!.territorial!.claims).toEqual([
    { tileId: "frontier:-2:-4", minute: 0, price: 3500000 },
  ]);
  expect(boardDigest(multiplayerTerritoryTiles(restored.grids[0]))).toBe(
    "7f87319e1408e1925c75b5beeb2057fdf606120d89977f52c6211265e667b377",
  );
});
