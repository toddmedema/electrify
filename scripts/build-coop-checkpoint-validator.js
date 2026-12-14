const path = require("node:path");
const {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} = require("node:fs");
const webpack = require("webpack");

const root = path.resolve(__dirname, "..");
const defaultOutput = path.join(root, "firebase/functions/build");

async function buildCheckpointValidator(output = defaultOutput) {
  require("./run-compatibility");
  await new Promise((resolve, reject) => {
    const compiler = webpack({
      mode: "production",
      context: root,
      target: "node24",
      entry: "./scripts/testing/coop-checkpoint-runtime.js",
      output: {
        path: path.join(output, "runtime/server"),
        filename: "checkpoint.cjs",
        library: { type: "commonjs2" },
      },
      devtool: false,
      optimization: { minimize: false },
      resolve: { extensions: [".tsx", ".ts", ".js", ".json"] },
      node: { __dirname: false },
      module: {
        rules: [
          {
            include: path.join(root, "src"),
            test: /\.[jt]sx?$/,
            use: {
              loader: require.resolve("babel-loader"),
              options: {
                babelrc: false,
                configFile: false,
                presets: [
                  [
                    require.resolve("@babel/preset-react"),
                    { runtime: "automatic" },
                  ],
                  require.resolve("@babel/preset-typescript"),
                ],
              },
            },
          },
        ],
      },
      plugins: [
        new webpack.DefinePlugin({
          "process.env.REACT_APP_DESKTOP": JSON.stringify("true"),
        }),
        new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
      ],
    });
    compiler.run((error, stats) => {
      compiler.close((closeError) => {
        if (error || closeError) reject(error ?? closeError);
        else if (stats.hasErrors() || stats.hasWarnings())
          reject(
            new Error(
              stats.toString({ all: false, errors: true, warnings: true }),
            ),
          );
        else resolve();
      });
    });
  });
  const sourceData = path.join(root, "public/data");
  const outputData = path.join(output, "public/data");
  mkdirSync(path.dirname(outputData), { recursive: true });
  cpSync(sourceData, outputData, { recursive: true });
  // A reused output can still contain atlases retired from the public inputs.
  for (const entry of readdirSync(outputData, { withFileTypes: true })) {
    if (
      entry.isFile() &&
      /^physical-(?:solo|shared)-water-v\d+\.json$/.test(entry.name) &&
      !existsSync(path.join(sourceData, entry.name))
    )
      unlinkSync(path.join(outputData, entry.name));
  }
  const { multiplayerCompatibilityId } = JSON.parse(
    readFileSync(path.join(root, "src/data/RunCompatibility.json"), "utf8"),
  );
  const published = require("../src/multiplayer/PublishedOnlineRules.json");
  writeFileSync(
    path.join(output, "compatibility.json"),
    JSON.stringify({ current: multiplayerCompatibilityId, published }),
  );
}

if (require.main === module)
  buildCheckpointValidator(
    process.argv[2] && path.resolve(process.argv[2]),
  ).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

module.exports = { buildCheckpointValidator };
