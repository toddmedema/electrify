// Keep the timing environment used to record bench-baselines.json. Extra VM bindings can
// change draft/plain ratios independently of the reducer. This only changes the child
// process's cached configuration; the ordinary unit/simulation settings remain untouched.
const path = require("node:path");
const { checkoutRequire, checkoutRoot } = require("../dev/harness");
const fromCheckout = checkoutRequire(
  checkoutRoot(path.resolve(__dirname, "../..")),
);
fromCheckout("./package.json").jest.extraGlobals = ["Math"];
fromCheckout("react-scripts/scripts/test");
