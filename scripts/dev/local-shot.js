const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { createInterface } = require("node:readline");

function buildLocal(root, directory) {
  execFileSync(process.execPath, ["scripts/dev/run.js", "build"], {
    cwd: root,
    env: { ...process.env, BUILD_PATH: directory },
    stdio: ["ignore", 2, 2],
  });
  return { url: "https://electrify.invalid", source: "local build" };
}

function cleanHead(run = execFileSync) {
  const git = (...args) => run("git", args, { encoding: "utf8" }).trim();
  const head = git("rev-parse", "HEAD");
  if (
    git("diff", "--name-only", "HEAD") ||
    git("ls-files", "--others", "--exclude-standard")
  )
    throw new Error(
      "Commit changes before --pr or use --local for a working copy.",
    );
  return head;
}

async function confirmReview(files) {
  const terminal = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    console.error(files.join("\n"));
    return await new Promise((resolve) => {
      terminal.once("close", () => resolve(false));
      terminal.question(
        "Inspect these PNGs. Attach all to the PR? [y/N] ",
        (answer) => resolve(answer.trim().toLowerCase() === "y"),
      );
    });
  } finally {
    terminal.close();
  }
}

async function attachReviewed(
  options,
  revision,
  run = execFileSync,
  confirm = confirmReview,
) {
  const files = options.viewports.flatMap(({ label }) =>
    options.themes.map((theme) =>
      path.join(options.outDir, `${options.name}-${label}-${theme}.png`),
    ),
  );
  if (!files.every((file) => fs.statSync(file).size > 0))
    throw new Error("Empty screenshot");
  if (!(await confirm(files)))
    throw new Error("Screenshots kept locally. Nothing attached.");
  const repo = ["--repo", "toddmedema/electrify"];
  const pr = String(options.pr);
  if (cleanHead(run) !== revision)
    throw new Error(
      "Checkout changed during capture. Screenshots kept locally.",
    );
  const remote = run(
    "gh",
    ["pr", "view", pr, ...repo, "--json", "headRefOid", "--jq", ".headRefOid"],
    { encoding: "utf8" },
  ).trim();
  if (revision !== remote)
    throw new Error(
      "PR head differs from this checkout. Screenshots kept locally.",
    );
  run(
    "gh",
    ["pr", "edit", pr, ...repo, ...files.flatMap((file) => ["--attach", file])],
    { stdio: "inherit" },
  );
  for (const file of files) fs.unlinkSync(file);
}

module.exports = { buildLocal, cleanHead, attachReviewed };
