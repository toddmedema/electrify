const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("hydro import keeps the inherited Valley claims outside the research catalogue", (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "hydro-import-"));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  for (const dir of ["scripts", "src/data", "docs"])
    fs.mkdirSync(path.join(work, dir), { recursive: true });
  const importer = path.join(work, "scripts/import-hydro-sites.js");
  fs.copyFileSync(path.join(__dirname, "../import-hydro-sites.js"), importer);
  const cities = [
    { id: "BurlingtonVT", lat: 44.4759, long: -73.2121 },
    { id: "RutlandVT", lat: 43.6106, long: -72.9726 },
    { id: "WhiteRiverJunctionVT", lat: 43.6489, long: -72.3193 },
    { id: "Lusaka", lat: -15.3875, long: 28.3228 },
  ];
  fs.writeFileSync(
    path.join(work, "scripts/cities.json"),
    JSON.stringify({ cities }),
  );
  const research = path.join(work, "research.json");
  const jrc = path.join(work, "jrc.csv");
  fs.writeFileSync(
    research,
    JSON.stringify({ sites: {}, locations: { Lusaka: { siteIds: [] } } }),
  );
  fs.writeFileSync(jrc, "id,name,lat,lon\n");
  const result = spawnSync(process.execPath, [importer, research, jrc], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const { inventories, sites } = JSON.parse(
    fs.readFileSync(
      path.join(work, "src/data/HydroSiteCatalogue.json"),
      "utf8",
    ),
  );
  assert.equal(inventories.BurlingtonVT.newConstructionAllowed, false);
  assert.equal(inventories.RutlandVT.newConstructionAllowed, false);
  assert.equal(inventories.WhiteRiverJunctionVT.status, "unresearched");
  assert.deepEqual(inventories.WhiteRiverJunctionVT.siteIds, []);
  assert.deepEqual(inventories.Lusaka.siteIds, []);
  assert.deepEqual(
    sites.map(({ id, maxPeakW }) => [id, maxPeakW]),
    [
      ["scenario-116-champlain-hydro-site", 40_000_000],
      ["scenario-116-valley-hydro-site", 50_000_000],
    ],
  );
});
