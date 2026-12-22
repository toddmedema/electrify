const fs = require("node:fs");
const path = require("node:path");

const { checkoutRequire, checkoutRoot } = require("./harness");
const fromCheckout = checkoutRequire(
  checkoutRoot(path.resolve(__dirname, "../..")),
);
const environment = fromCheckout.resolve("jest-environment-jsdom");
const jsdom = require.resolve("jsdom", { paths: [path.dirname(environment)] });
const selectors = require.resolve("nwsapi", { paths: [path.dirname(jsdom)] });
const engine = fs.readFileSync(selectors, "utf8");

// Backport https://github.com/dperini/nwsapi/pull/258 until it ships on npm.
// The identifier's character class already includes dashes. The redundant
// alternatives cause backtracking on MUI's generated selectors in jsdom.
const before = "identifier = '(?:-|--|' + unicode";
const after = "identifier = '(?:' + unicode";
if (engine.includes(before)) {
  const temporary = `${selectors}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, engine.replace(before, after));
    fs.renameSync(temporary, selectors);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
} else if (!engine.includes(after)) {
  throw new Error("Review the Jest selector backport for this NWSAPI version.");
}

fromCheckout("react-scripts/bin/react-scripts");
