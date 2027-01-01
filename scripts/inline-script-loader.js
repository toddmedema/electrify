// HtmlWebpackPlugin compiles this template for web, desktop and development.
// Supply a self-contained TypeScript module as inline JS, without a second
// network request. CRA minifies the script with the rest of index.html.
const ts = require("typescript");

module.exports = function inlineScript(source) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
    },
  });
  // Isolate module locals just as the regular bundle does.
  const expression = `(function(exports){${outputText}\nreturn exports;})({})`;
  return (
    "module.exports = " +
    JSON.stringify(expression.replace(/<\/script/gi, "<\\/script"))
  );
};
