const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");

process.env.NODE_ENV = "production";
process.env.BABEL_ENV = "production";
require("react-scripts/config/env");
const createConfig = require("react-scripts/config/webpack.config");
const { productionCompression } = require("../production-build");

for (const profile of [false, true]) {
  test(`production compression preserves CRA options with profiling=${profile}`, async () => {
    const originalArgv = process.argv;
    try {
      process.argv = originalArgv.filter(
        (argument) => argument !== "--profile",
      );
      if (profile) process.argv.push("--profile");
      const original = createConfig("production");
      const optimized = productionCompression(original);
      const [before, ...otherMinimizers] = original.optimization.minimizer;
      const [after, ...remainingMinimizers] = optimized.optimization.minimizer;
      assert.deepEqual(after.options, {
        ...before.options,
        minimizer: {
          ...before.options.minimizer,
          options: {
            ...before.options.minimizer.options,
            compress: {
              ...before.options.minimizer.options.compress,
              passes: 4,
            },
          },
        },
      });
      assert.equal(before.options.minimizer.options.compress.passes, undefined);
      assert.equal(after.options.minimizer.options.keep_classnames, profile);
      assert.equal(after.options.minimizer.options.keep_fnames, profile);
      assert.deepEqual(remainingMinimizers, otherMinimizers);
      const { splitChunks, usedExports, ...otherOptimization } =
        optimized.optimization;
      assert.equal(usedExports, "global");
      assert.equal(splitChunks.chunks, "all");
      const { type } = splitChunks.cacheGroups.sharedModules;
      assert.ok(type instanceof RegExp && type.test("javascript/auto"));
      assert.equal(type.test("css/mini-extract"), false);
      assert.equal(splitChunks.cacheGroups.achievementHooks.enforce, true);
      assert.equal(splitChunks.cacheGroups.achievementHooks.minSize, 0);
      // Imported icon paths share one chunk so their repeated SVG syntax compresses together.
      const { icons } = splitChunks.cacheGroups;
      assert.equal(icons.name, "icons");
      assert.equal(icons.enforce, true);
      assert.ok(
        icons.priority > 0,
        "icons must outrank the default groups to stay in one chunk",
      );
      for (const path of [
        "/repo/node_modules/@phosphor-icons/react/dist/csr/Gear.es.js",
        "C:\\repo\\node_modules\\@phosphor-icons\\react\\dist\\csr\\Gear.es.js",
      ])
        assert.ok(icons.test.test(path), path);
      assert.equal(icons.test.test("/repo/node_modules/react/index.js"), false);
      assert.deepEqual(
        {
          ...otherOptimization,
          minimizer: original.optimization.minimizer,
        },
        original.optimization,
      );
      const rules = optimized.module.rules;
      assert.equal(
        rules.at(-4).test.source,
        /[\\/]src[\\/]data[\\/]Starting(?:FacilityAgeStates|RenewableAges)\.json$/
          .source,
      );
      assert.equal(
        rules.at(-3).test.source,
        /[\\/]src[\\/]data[\\/]DataCenterPowerCapacity\.json$/.source,
      );
      assert.equal(
        rules.at(-2).test.source,
        /[\\/]src[\\/]data[\\/]StartingFacilityAgeCohorts\.json$/.source,
      );
      assert.equal(
        rules.at(-1).test.source,
        /[\\/]src[\\/]data[\\/]HydroSiteCatalogue\.json$/.source,
      );
      assert.deepEqual(
        {
          ...optimized,
          module: { ...optimized.module, rules: rules.slice(0, -4) },
          optimization: original.optimization,
        },
        original,
      );

      // Exercise the installed plugin, including negative zero, finite/infinite
      // numbers, undefined own properties, closures, strings and thrown errors.
      const source = `
        globalThis.result = (() => {
          function quote(principal, rate) { return () => principal * rate / 12; }
          const data = { reason: undefined, text: "Québec × 2", zero: -0 };
          let error;
          try { throw new Error("preserved"); } catch (caught) { error = caught.message; }
          return [quote(410000000, .05)(), Object.is(data.zero, -0),
            Object.hasOwn(data, "reason"), data.text, error,
            [Infinity, NaN, undefined].map(value => String(value))];
        })();
      `;
      const result = await after.constructor.terserMinify(
        { "fixture.js": source },
        undefined,
        after.options.minimizer.options,
      );
      assert.deepEqual(result.errors, undefined);
      assert.equal(
        vm.runInNewContext(result.code + "; JSON.stringify(globalThis.result)"),
        vm.runInNewContext(source + "; JSON.stringify(globalThis.result)"),
      );
    } finally {
      process.argv = originalArgv;
    }
  });
}

test("production Hydro data retains every gameplay field and skips site and inventory research", () => {
  const config = productionCompression(createConfig("production"));
  const file = require.resolve("../../src/data/HydroSiteCatalogue.json");
  const rule = config.module.rules.find(({ test }) => test?.test(file));
  assert.equal(rule?.type, "javascript/auto");
  const load = require(rule.loader);
  assert.equal(
    rule.test.test(file.replace("HydroSiteCatalogue", "RegionalTerrain")),
    false,
  );
  const catalogue = structuredClone(require(file));
  // A new inventory field must ship unless explicitly identified as research.
  Object.values(catalogue.inventories)[0].futureGameplayField = {
    capacity: 42,
  };
  catalogue.sites[0].futureSiteField = true;
  const module = {};
  vm.runInNewContext(load(JSON.stringify(catalogue)), { module });
  const shipped = structuredClone(module.exports);
  const inventories = {};
  for (const [id, { researchDisposition, ...gameplay }] of Object.entries(
    catalogue.inventories,
  )) {
    assert.ok(researchDisposition.length > 50, id);
    assert.equal(
      Object.hasOwn(shipped.inventories[id], "researchDisposition"),
      false,
      id,
    );
    inventories[id] = gameplay;
  }
  const { metadata, ...gameplayCatalogue } = catalogue;
  assert.ok(metadata);
  assert.deepEqual(shipped, {
    ...gameplayCatalogue,
    inventories,
    sites: catalogue.sites.map(
      ({ id, name, maxPeakW, lat, lon, futureSiteField }) => ({
        ...(futureSiteField ? { futureSiteField } : {}),
        id,
        name,
        maxPeakW,
        lat,
        lon,
      }),
    ),
  });
});

test("the production fleet skips superseded country and regional solar and wind ages", () => {
  const config = productionCompression(createConfig("production"));
  const file =
    require.resolve("../../src/data/StartingFacilityAgeCohorts.json");
  const parse =
    config.module.rules.find(({ test }) => test?.test(file))?.parser?.parse ??
    JSON.parse;
  const snapshot = require(file);
  const shipped = parse(JSON.stringify(snapshot));
  const expected = structuredClone(snapshot);
  for (const fleet of [
    expected.global,
    ...Object.values(expected.countries),
    ...Object.values(expected.regions),
  ]) {
    delete fleet.Sun;
    delete fleet.Wind;
  }
  assert.equal(shipped.global.Wind, undefined);
  assert.deepEqual(shipped, expected);
});

for (const name of [
  "DataCenterPowerCapacity",
  "StartingFacilityAgeStates",
  "StartingRenewableAges",
]) {
  test(`production ${name} compresses without changing any location, year or fuel`, () => {
    const { gzipSync } = require("node:zlib");
    const file = require.resolve(`../../src/data/${name}.json`);
    const { rules } = productionCompression(createConfig("production")).module;
    const rule = rules.find(({ test }) => test?.test(file));
    const snapshot = require(file);
    const json = JSON.stringify(snapshot);
    const source = rule?.loader
      ? require(rule.loader)(json)
      : `module.exports = JSON.parse(${JSON.stringify(json)})`;
    const module = {};
    vm.runInNewContext(source, { module });
    assert.deepEqual(structuredClone(module.exports), snapshot);
    const bytes = (text) => gzipSync(text, { level: 9 }).length;
    assert.ok(
      bytes(source) < bytes(json),
      "the capacity payload including its decoder must beat plain gzipped JSON",
    );
  });
}

test("production capacity packing rejects an unexpected extra fuel", () => {
  const file = require.resolve("../../src/data/DataCenterPowerCapacity.json");
  const { rules } = productionCompression(createConfig("production")).module;
  const load = require(rules.find(({ test }) => test?.test(file)).loader);
  const snapshot = structuredClone(require(file));
  Object.values(Object.values(snapshot.states)[0].years)[0].push(42);
  assert.throws(() => load(JSON.stringify(snapshot)), /fuel list/);
});
