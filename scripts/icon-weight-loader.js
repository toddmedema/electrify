const { transformSync } = require("@babel/core");
const weights = require("../src/components/base/IconWeights");

// Phosphor stores every style in one Map per glyph, so normal tree shaking
// cannot remove the SVG paths for styles the app never requests.
function selectWeights({ node }) {
  if (node.callee.name !== "Map") return;
  const entries = node.arguments[0].elements;
  const byWeight = new Map(
    entries.map((entry) => [entry.elements[0].value, entry]),
  );
  node.arguments[0].elements = weights.map((weight) => {
    if (!byWeight.has(weight))
      throw new Error("Missing Phosphor weight " + weight);
    return byWeight.get(weight);
  });
}

module.exports = function iconWeightLoader(source) {
  return transformSync(source, {
    babelrc: false,
    configFile: false,
    plugins: [{ visitor: { NewExpression: selectWeights } }],
  }).code;
};
