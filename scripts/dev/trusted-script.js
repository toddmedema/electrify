const { readFileSync } = require("node:fs");
const path = require("node:path");
const { checkoutRequire, commandRoot } = require("./harness");

const tools = {
  eslint: "bin/eslint.js",
  prettier: "bin/prettier.cjs",
};

function commandWords(body) {
  if (typeof body !== "string" || !body.trim())
    throw new Error("Repair script is missing from the trusted package.");
  const words = [];
  let current = "";
  let quote = "";
  for (const char of body) {
    if (quote) {
      if (char === quote) quote = "";
      else current += char;
    } else if (char === "'" || char === '"') quote = char;
    else if (/\s/.test(char)) {
      if (current) words.push(current);
      current = "";
    } else current += char;
  }
  if (quote) throw new Error("Repair script has an unfinished quote.");
  if (current) words.push(current);
  return words;
}

function trustedScript(script, args, env = process.env) {
  if (!env.ELECTRIFY_REPAIR_HARNESS) return null;
  const root = commandRoot(env, process.cwd());
  const scripts = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ).scripts;
  const words = commandWords(scripts?.[script]);
  const [command, file, ...rest] = words;
  // These are data files/globs passed to Node's test runner, not alternate
  // package-script or executable entry points. Test cases run in the checkout.
  if (command === "node" && file === "--test") return [file, ...rest, ...args];
  if (Object.hasOwn(tools, command))
    return [
      path.join(
        path.dirname(
          checkoutRequire(process.cwd()).resolve(`${command}/package.json`),
        ),
        tools[command],
      ),
      file,
      ...rest,
      ...args,
    ];
  if (
    command !== "node" ||
    !file ||
    !/^scripts[/][\w.-]+(?:[/][\w.-]+)*\.(?:c?js)$/.test(file) ||
    file.split(/[\\/]/).includes("..")
  )
    throw new Error(`Repair cannot run ${script} from the candidate checkout.`);
  return [path.join(root, file), ...rest, ...args];
}

module.exports = { trustedScript };
