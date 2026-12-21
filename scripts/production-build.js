// Keep CRA's production compiler and compatibility settings; allow its compressor
// four passes so the same renderer fits the existing shipped-JavaScript budget.
const path = require("node:path");
const configPath = require.resolve("react-scripts/config/webpack.config");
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
            minSize: 4000,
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
  require("react-scripts/config/env");
  const createConfig = require(configPath);
  require.cache[configPath].exports = (environment) =>
    productionCompression(createConfig(environment));
  require("react-scripts/scripts/build");
}

module.exports = { productionCompression };
