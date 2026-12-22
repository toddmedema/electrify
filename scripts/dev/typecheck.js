const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { checkoutRequire, checkoutRoot } = require("./harness");
const fromCheckout = checkoutRequire(
  checkoutRoot(path.resolve(__dirname, "../..")),
);
for (const args of [["--noEmit"], ["-p", "e2e"]]) {
  const result = spawnSync(
    process.execPath,
    [fromCheckout.resolve("typescript/bin/tsc"), ...args],
    { stdio: "inherit", windowsHide: true },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
