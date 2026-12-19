// Replay the same shot arguments against one or two downloaded web renderers.
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createServer } = require("./serve");
const { parseShotArgs } = require("../dev/shot");
const path = require("node:path");

function prepare(request) {
  const { before, after, ...options } = request;
  const builds = before === undefined ? { after } : { before, after };
  for (const [name, id] of Object.entries(builds)) {
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new Error(`${name} must be a positive workflow run ID`);
  }
  if (before === after) throw new Error("Use distinct before and after runs");
  const args = [];
  for (const [key, value] of Object.entries({
    viewports: "1280,390",
    ...options,
  })) {
    if (
      ![
        "scenario",
        "view",
        "viewports",
        "theme",
        "clip",
        "url",
        "delay",
      ].includes(key)
    )
      throw new Error(`Unsupported screenshot option: ${key}`);
    if (typeof value !== "string" && typeof value !== "number")
      throw new Error(`Invalid ${key}`);
    args.push(`--${key}=${value}`);
  }
  const { viewports, themes } = parseShotArgs(args);
  if (viewports.length * themes.length > 6)
    throw new Error("Limit each build to six captures");
  return { builds, args };
}

async function capture(name, args) {
  const root = path.resolve(".tmp", name);
  if (!fs.existsSync(path.join(root, "index.html")))
    throw new Error(`Missing ${name} renderer`);
  const server = createServer(root);
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const { stdout } = await promisify(execFile)("npm", [
      "run",
      "shot",
      "--",
      ...args,
      "--base-url",
      `http://127.0.0.1:${server.address().port}`,
      "--out",
      ".tmp/review-shots",
      "--name",
      name,
    ]);
    process.stdout.write(stdout);
  } finally {
    if (server.listening) server.close();
  }
}

async function main() {
  const request = JSON.parse(
    process.env.SHOT_REQUEST ||
      fs.readFileSync(".github/shot-request.json", "utf8"),
  );
  const { builds, args } = prepare(request);
  if (process.argv[2] === "prepare") {
    for (const [name, id] of Object.entries(builds))
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${id}\n`);
    return;
  }
  for (const name of Object.keys(builds)) await capture(name, args);
  fs.writeFileSync(
    ".tmp/review-shots/request.json",
    JSON.stringify(request, null, 2),
  );
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { prepare };
