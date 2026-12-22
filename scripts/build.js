const { deferStyles } = require("./site/defer-styles");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const { buildVersion, writeBuildVersion } = require("./build-version");
const { verifyEditionBundle } = require("./verify-edition-bundle");
const { checkoutRoot } = require("./dev/harness");

const steamAppId = process.env.REACT_APP_STEAM_APP_ID;
if (
  steamAppId &&
  (!/^[1-9][0-9]{0,9}$/.test(steamAppId) || Number(steamAppId) > 2147483647)
)
  throw new Error("Invalid Steam App ID for multiplayer invitations");

const site = spawnSync(
  process.execPath,
  [path.join(__dirname, "site/generate.js"), "--check"],
  {
    stdio: "inherit",
  },
);
if (site.error) throw site.error;
if (site.status !== 0) process.exit(site.status || 1);

const version = buildVersion();
const output = process.env.BUILD_PATH || "build";
const result = spawnSync(
  process.execPath,
  [path.join(__dirname, "production-build.js"), ...process.argv.slice(2)],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      REACT_APP_VERSION: version,
    },
  },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
deferStyles(path.resolve(output, "index.html"));
const { multiplayerCompatibilityId, dataIntegrity } = require(
  path.join(
    checkoutRoot(path.resolve(__dirname, "..")),
    "src/data/RunCompatibility.json",
  ),
);
writeBuildVersion(version, output, multiplayerCompatibilityId);
verifyEditionBundle(output, "web");

// The service worker installs these exact atlases before it advances the offline page.
const assetManifestPath = path.join(output, "asset-manifest.json");
const assetManifest = JSON.parse(fs.readFileSync(assetManifestPath, "utf8"));
// A water-only worker must reject this manifest instead of publishing a page without its catalog.
assetManifest.regionalIntegrity = Object.fromEntries(
  [
    "/data/physical-solo-water-v5.json",
    "/data/physical-shared-water-v6.json",
    "/data/neighbor-cities-v1.json",
  ].map((path) => {
    if (!dataIntegrity[path])
      throw new Error("Build is missing regional data: " + path);
    return [path, dataIntegrity[path]];
  }),
);
fs.writeFileSync(
  assetManifestPath,
  JSON.stringify(assetManifest, null, 2) + "\n",
);
