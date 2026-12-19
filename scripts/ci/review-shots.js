// Replay the same shot arguments against one or two downloaded web renderers.
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createServer } = require("./serve");
const { parseShotArgs } = require("../dev/shot");
const path = require("node:path");

const WORKFLOW_PATH = ".github/workflows/workflow.yml";

/**
 * Accept only a "Test Code" run that built a branch of this repository. A pull request from a
 * fork runs the same workflow and uploads a web-renderer artifact of the same name, but that
 * bundle is the contributor's code: it must not be served to a browser on this runner, and its
 * screenshots would not show what this repository ships. Anyone may open such a PR, so this
 * is checked here and not left to whoever picks the run ID.
 */
function verifyRun(name, id, run, repository) {
  const label = `${name} run ${id}`;
  const sameRepository = (repo) =>
    typeof repo?.full_name === "string" &&
    repo.full_name.toLowerCase() === repository.toLowerCase();
  if (!run || run.id !== id) throw new Error(`${label} was not found`);
  // Runs started by another workflow list their ref after the path ("...yml@refs/heads/x").
  if (typeof run.path !== "string" || run.path.split("@")[0] !== WORKFLOW_PATH)
    throw new Error(`${label} is not a Test Code run`);
  if (!sameRepository(run.repository) || !sameRepository(run.head_repository))
    throw new Error(
      `${label} was built from a fork. Only builds of ${repository} are rendered`,
    );
  if (!/^[0-9a-f]{40}$/.test(run.head_sha))
    throw new Error(`${label} has no commit to compare`);
  return {
    run: id,
    sha: run.head_sha,
    branch: run.head_branch ?? null,
    event: run.event ?? null,
  };
}

async function fetchRun(id, { repository, token }) {
  const api = process.env.GITHUB_API_URL || "https://api.github.com";
  const response = await fetch(
    `${api}/repos/${repository}/actions/runs/${id}`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!response.ok)
    throw new Error(`Cannot read run ${id}: HTTP ${response.status}`);
  return response.json();
}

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
  if (!process.env.SHOT_REQUEST)
    throw new Error("Missing screenshot workflow input");
  const request = JSON.parse(process.env.SHOT_REQUEST);
  const { builds, args } = prepare(request);
  if (process.argv[2] === "prepare") {
    const { GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token } = process.env;
    if (!repository || !token)
      throw new Error(
        "GITHUB_REPOSITORY and GITHUB_TOKEN are needed to check the runs",
      );
    // Check every run before the workflow downloads any of them.
    const verified = {};
    for (const [name, id] of Object.entries(builds))
      verified[name] = verifyRun(
        name,
        id,
        await fetchRun(id, { repository, token }),
        repository,
      );
    fs.mkdirSync(".tmp/review-shots", { recursive: true });
    fs.writeFileSync(
      ".tmp/review-shots/builds.json",
      JSON.stringify(verified, null, 2),
    );
    for (const [name, { run, sha }] of Object.entries(verified)) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${run}\n`);
      // Both values were validated above: a whole number and 40 hex digits.
      if (process.env.GITHUB_STEP_SUMMARY)
        fs.appendFileSync(
          process.env.GITHUB_STEP_SUMMARY,
          `- ${name}: run ${run} at \`${sha.slice(0, 12)}\`\n`,
        );
    }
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
module.exports = { prepare, verifyRun };
