const fs = require("node:fs");
const path = require("node:path");

const environment = path.resolve(
  __dirname,
  "../../node_modules/jest-environment-jsdom",
);
if (fs.existsSync(environment)) {
  const jsdom = require.resolve("jsdom", { paths: [environment] });
  const selectors = require.resolve("nwsapi", { paths: [path.dirname(jsdom)] });
  const engine = fs.readFileSync(selectors, "utf8");

  // Backport https://github.com/dperini/nwsapi/pull/258 until it ships on npm.
  // The identifier's character class already includes dashes. The redundant
  // alternatives cause backtracking on MUI's generated selectors in jsdom.
  const before = "identifier = '(?:-|--|' + unicode";
  const after = "identifier = '(?:' + unicode";
  if (engine.includes(before)) {
    fs.writeFileSync(selectors, engine.replace(before, after));
  } else if (!engine.includes(after)) {
    throw new Error(
      "Review the Jest selector backport for this NWSAPI version.",
    );
  }
}
