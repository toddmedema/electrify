#!/usr/bin/env node

// Run from the repository root with the detailed atlas from generate-physical-water.py.
const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { gzipSync } = require("node:zlib");
const refineSfRiverLayout = require("./refine-sf-river-layout.cjs");
const {
  TIDAL_RIVER_LAYOUTS,
  refineTidalRiverLayout,
} = require("./refine-tidal-layout.cjs");
const { refinedWaterCells } = require("./packed-water-row.cjs");
require("../scripts/testing/replication-runtime.js")();

const { physicalWater } = require("../src/data/PhysicalWater.ts");
const { regionalHexes } = require("../src/data/RegionalGeography.ts");
const { HEX_NEIGHBORS } = require("../src/helpers/HexNeighbors.ts");
const {
  regionalMapCenter,
  regionalProjection,
} = require("../src/data/RegionalProjection.ts");
const { cities } = require("../public/data/weather/index.json");
const {
  PHYSICAL_SOLO_WATER_PATH,
  PHYSICAL_SOLO_WATER_DIGITS: digits,
  PHYSICAL_SOLO_WATER_RADIUS,
} = require("../src/data/PhysicalSoloWaterAsset.ts");

const sourcePath = process.argv[2];
if (!sourcePath)
  throw new Error(
    "Supply the detailed physical-water atlas or --refine-layout.",
  );
const refineExisting = ["--refine-layout", "--refine-sf"].includes(sourcePath);
const outputPath = process.argv[3] ?? `public${PHYSICAL_SOLO_WATER_PATH}`;
const radius = PHYSICAL_SOLO_WATER_RADIUS;
const cells = regionalHexes(radius);
const code = { ocean: 1, lake: 2, river: 3 };
const existing = refineExisting
  ? JSON.parse(readFileSync(outputPath, "utf8"))
  : undefined;
const baseline = process.argv[4]
  ? JSON.parse(readFileSync(process.argv[4], "utf8")).regions
  : undefined;
const regions = existing?.regions ?? {};
const refined = existing?.refined ?? {};
const atlas = refineExisting
  ? undefined
  : JSON.parse(readFileSync(sourcePath, "utf8"));

for (const id of atlas ? Object.keys(cities).sort() : []) {
  const { lat, long } = regionalMapCenter({ id, ...cities[id] });
  const sample = physicalWater(
    regionalProjection({ lat, long }),
    radius - 1,
    atlas,
  );
  const passages = [];
  const seasonalLakes = [];
  const grid = cells
    .map((cell, index) => {
      const water = sample(cell);
      if (water.passageOnly) passages.push(index);
      if (water.seasonalLake) seasonalLakes.push(index);
      return digits[(code[water.terrain] ?? 0) | ((water.mask & 7) << 2)];
    })
    .join("")
    .replace(/\.+$/, "");
  regions[id] = seasonalLakes.length
    ? [lat, long, grid, passages, seasonalLakes]
    : passages.length
      ? [lat, long, grid, passages]
      : [lat, long, grid];
}
const refinements = {
  SF: (row) => refineSfRiverLayout(row, cells, HEX_NEIGHBORS, digits),
  ...Object.fromEntries(
    Object.entries(TIDAL_RIVER_LAYOUTS).map(([id, layout]) => [
      id,
      (row) =>
        refineTidalRiverLayout(layout, row, cells, HEX_NEIGHBORS, digits),
    ]),
  ),
};
for (const id of Object.keys(refinements).sort()) {
  const input = regions[id];
  const correction = refinements[id](input);
  const changed = refinedWaterCells(
    baseline?.[id] ?? input,
    correction,
    cells,
    HEX_NEIGHBORS,
    digits,
  );
  if (id === "SF" && refineExisting && !changed.length && !refined.SF?.length)
    throw new Error(
      "Supply the pre-refinement packed atlas to recover SF's changed cells.",
    );
  refined[id] = [...new Set([...(refined[id] ?? []), ...changed])].sort(
    (a, b) => a - b,
  );
  regions[id] = correction;
}
require("prettier")
  .format(JSON.stringify({ version: 1, radius, regions, refined }), {
    filepath: outputPath,
  })
  .then((result) => {
    writeFileSync(outputPath, result);
    console.log(
      `${Buffer.byteLength(result)} bytes, ${gzipSync(result, { level: 9 }).length} gzip bytes`,
    );
    console.log(`SHA-256 ${createHash("sha256").update(result).digest("hex")}`);
  });
