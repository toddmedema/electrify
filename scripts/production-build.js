// Keep CRA's production compiler and compatibility settings; allow its compressor
// four passes so the same renderer fits the existing shipped-JavaScript budget.
const path = require("node:path");
const { checkoutRequire, checkoutRoot } = require("./dev/harness");
const fromCheckout = checkoutRequire(
  checkoutRoot(path.resolve(__dirname, "..")),
);
const configPath = fromCheckout.resolve("react-scripts/config/webpack.config");
const TerserPlugin = require(
  require.resolve("terser-webpack-plugin", {
    paths: [path.dirname(configPath)],
  }),
);

function productionCompression(
  config,
  profile = process.argv.includes("--profile"),
) {
  const minimizers = config.optimization.minimizer;
  if (!minimizers.some((plugin) => plugin instanceof TerserPlugin))
    throw new Error("CRA's production Terser plugin was not found");
  return {
    ...config,
    module: {
      ...config.module,
      rules: [
        ...config.module.rules,
        {
          test: /[\\/]@phosphor-icons[\\/]react[\\/]dist[\\/]defs[\\/].+\.es\.js$/,
          loader: require.resolve("./icon-weight-loader"),
        },
        {
          test: /[\\/]src[\\/]data[\\/]Starting(?:FacilityAgeStates|RenewableAges)\.json$/,
          type: "javascript/auto",
          loader: require.resolve("./fleet-age-loader"),
        },
        {
          test: /[\\/]src[\\/]data[\\/]DataCenterPowerCapacity\.json$/,
          type: "javascript/auto",
          loader: require.resolve("./power-capacity-loader"),
        },
        {
          test: /[\\/]src[\\/]data[\\/]StartingFacilityAgeCohorts\.json$/,
          parser: {
            // StartingFacilityAges uses StartingRenewableAges for these fuels
            // outside the US state profiles, which ship separately.
            parse(source) {
              const snapshot = JSON.parse(source);
              for (const fleet of [
                snapshot.global,
                ...Object.values(snapshot.countries),
                ...Object.values(snapshot.regions),
              ]) {
                delete fleet.Sun;
                delete fleet.Wind;
              }
              return snapshot;
            },
          },
        },
        {
          test: /[\\/]src[\\/]data[\\/]HydroSiteCatalogue\.json$/,
          type: "javascript/auto",
          loader: require.resolve("./hydro-catalogue-loader"),
        },
      ],
    },
    optimization: {
      ...config.optimization,
      // Webpack otherwise emits a separate version of a shared module whenever a
      // worker uses different exports. Keep the union of used exports across the
      // page and workers so their common simulation code can share one chunk.
      usedExports: "global",
      splitChunks: {
        ...config.optimization.splitChunks,
        chunks: "all",
        cacheGroups: {
          ...config.optimization.splitChunks?.cacheGroups,
          // Share small modules duplicated across the renderer and forecast workers.
          sharedModules: {
            type: /^javascript\//,
            minChunks: 2,
            minSize: 2000,
            reuseExistingChunk: true,
          },
          // The journal, game and co-op workers all read the same catalog.
          // JSON is outside sharedModules and would ship once per entry point.
          achievementCatalog: {
            test: /[\\/]src[\\/]achievements[\\/]AchievementCatalog\.json$/,
            name: "achievement-catalog",
            minSize: 0,
            enforce: true,
          },
          // Keep the imported icon paths together so recurring SVG syntax compresses
          // across screens instead of being split over a dozen lazy chunks.
          icons: {
            test: /[\\/]node_modules[\\/]@phosphor-icons[\\/]/,
            name: "icons",
            enforce: true,
            priority: 10,
          },
          achievementHooks: {
            test: /[\\/]src[\\/]achievements[\\/]SimulationHooks\.ts$/,
            name: "achievement-hooks",
            minSize: 0,
            enforce: true,
          },
        },
      },
      minimizer: minimizers.map((plugin) =>
        plugin instanceof TerserPlugin
          ? new TerserPlugin({
              // These are CRA's constructor options, guarded against the actual
              // installed configuration in production-compression.test.js.
              terserOptions: {
                parse: { ecma: 8 },
                compress: {
                  ecma: 5,
                  warnings: false,
                  comparisons: false,
                  inline: 2,
                  passes: 4,
                },
                mangle: { safari10: true },
                keep_classnames: profile,
                keep_fnames: profile,
                output: { ecma: 5, comments: false, ascii_only: true },
              },
            })
          : plugin,
      ),
    },
  };
}

if (require.main === module) {
  process.env.BABEL_ENV = "production";
  process.env.NODE_ENV = "production";
  fromCheckout("react-scripts/config/env");
  const createConfig = require(configPath);
  require.cache[configPath].exports = (environment) =>
    productionCompression(createConfig(environment));
  fromCheckout("react-scripts/scripts/build");
}

module.exports = { productionCompression };
