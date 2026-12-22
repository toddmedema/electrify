// CRA 5 still configures the middleware hooks and HTTPS option removed in
// webpack-dev-server 5. Keep CRA's start script, compiler messages and proxy handling while
// translating only those retired options to their current equivalents.
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { checkoutRequire, checkoutRoot } = require("./dev/harness");
const fromCheckout = checkoutRequire(
  checkoutRoot(path.resolve(__dirname, "..")),
);
function captureMiddlewares(callback, devServer) {
  if (!callback) {
    return [];
  }

  const captured = [];
  const app = devServer.app;
  const originalUse = app.use;
  app.use = (...args) => {
    const path = typeof args[0] === "function" ? undefined : args.shift();
    for (const middleware of args.flat()) {
      captured.push({
        name: "cra-compat-middleware",
        ...(path === undefined ? {} : { path }),
        middleware,
      });
    }
    return app;
  };

  try {
    callback(devServer);
  } finally {
    app.use = originalUse;
  }
  return captured;
}

function adaptDevServerConfig(config, compile) {
  const { https, onAfterSetupMiddleware, onBeforeSetupMiddleware, ...adapted } =
    config;

  if (https) {
    adapted.server = { type: "https", options: https };
  }
  adapted.setupMiddlewares = (middlewares, devServer) => {
    // WDS calls this before its dev middleware starts watching the compiler.
    compile?.apply(devServer.compiler);
    // CRA still calls close() on signals and stdin EOF; WDS 5 renamed it.
    devServer.close ??= () => devServer.stopCallback();
    return [
      ...captureMiddlewares(onBeforeSetupMiddleware, devServer),
      ...middlewares,
      ...captureMiddlewares(onAfterSetupMiddleware, devServer),
    ];
  };
  // The e2e suite (ELECTRIFY_E2E=1, set by e2e/playwright.config.ts) must not be blocked by a
  // lazy code chunk that fails to fetch while the dev server is busy: the dev overlay would
  // cover every control and fail each later click in that test. Only chunk-load failures are
  // hidden; any other runtime error still shows the overlay, and compilation errors are
  // untouched. webpack-dev-server serializes this filter into the browser, so it must not close
  // over anything.
  if (process.env.ELECTRIFY_E2E === "1") {
    adapted.client = {
      ...adapted.client,
      overlay: {
        ...adapted.client?.overlay,
        runtimeErrors: (error) =>
          !/ChunkLoadError|Loading (CSS )?chunk|importScripts/.test(
            `${error.name}: ${error.message}`,
          ),
      },
    };
  }
  return adapted;
}

function start(compile) {
  const site = spawnSync(
    process.execPath,
    [path.join(__dirname, "site/generate.js"), "--check"],
    {
      stdio: "inherit",
    },
  );
  if (site.error) throw site.error;
  if (site.status !== 0) process.exit(site.status || 1);

  process.env.BABEL_ENV = "development";
  process.env.NODE_ENV = "development";
  process.env.REACT_APP_VERSION = require("./build-version").buildVersion();
  fromCheckout("react-scripts/config/env");
  // The dev server prints its URL instead of opening a tab on every start; an explicit
  // BROWSER in the environment still opens the browser it names.
  process.env.BROWSER ??= "none";

  const devServerConfigPath = fromCheckout.resolve(
    "react-scripts/config/webpackDevServer.config",
  );
  const createDevServerConfig = fromCheckout(
    "react-scripts/config/webpackDevServer.config",
  );

  require.cache[devServerConfigPath].exports = (...args) =>
    adaptDevServerConfig(createDevServerConfig(...args), compile);

  fromCheckout("react-scripts/scripts/start");
}

if (require.main === module) start();
module.exports = { start };
