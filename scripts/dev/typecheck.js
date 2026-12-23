const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { totalmem } = require("node:os");
const { checkoutRequire, checkoutRoot } = require("./harness");
const fromCheckout = checkoutRequire(
  checkoutRoot(path.resolve(__dirname, "../..")),
);
// TypeScript runs serially here. Give it part of a large hosted repair sandbox,
// without raising the heap limit for concurrently running browser/Jest workers.
// Respect explicit Node heap settings, smaller cgroups and ordinary local/CI runs.
const largeRepair =
  process.env.ELECTRIFY_REPAIR_HARNESS &&
  Math.min(totalmem(), process.constrainedMemory() || Infinity) >=
    12 * 1024 ** 3;
// A command-line old-space flag also overrides --max-heap-size, so count that too.
const explicitHeap =
  /(?:^|[\s"])--max[-_](?:old[-_]space|heap)[-_]size(?:[-_]percentage)?(?=[=\s"]|$)/.test(
    process.env.NODE_OPTIONS || "",
  );
const nodeArgs =
  largeRepair && !explicitHeap ? ["--max-old-space-size=8192"] : [];
for (const args of [["--noEmit"], ["-p", "e2e"]]) {
  const result = spawnSync(
    process.execPath,
    [...nodeArgs, fromCheckout.resolve("typescript/bin/tsc"), ...args],
    { stdio: "inherit", windowsHide: true },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
