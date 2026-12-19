const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { createInterface } = require("node:readline");

/** A problem the user can act on: reported as one line by shot.js, without a stack trace. */
class LocalShotError extends Error {}

function buildLocal(root, directory) {
  try {
    execFileSync(process.execPath, ["scripts/dev/run.js", "build"], {
      cwd: root,
      env: { ...process.env, BUILD_PATH: directory },
      stdio: ["ignore", 2, 2],
    });
  } catch (error) {
    throw new LocalShotError(
      `Local build failed${error.status ? ` (exit ${error.status})` : `: ${error.message}`}. Its output is above.`,
    );
  }
  return { url: "https://electrify.invalid", source: "local build" };
}

function cleanHead(
  run = execFileSync,
  dirtyMessage = "Commit changes before --pr or use --local for a working copy.",
) {
  const git = (...args) => run("git", args, { encoding: "utf8" }).trim();
  const head = git("rev-parse", "HEAD");
  if (
    git("diff", "--name-only", "HEAD") ||
    git("ls-files", "--others", "--exclude-standard")
  )
    throw new LocalShotError(dirtyMessage);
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
  const kept = `Screenshots kept in ${options.outDir}.`;
  if (!files.every((file) => fs.statSync(file).size > 0))
    throw new LocalShotError(`Empty screenshot. ${kept}`);
  if (!(await confirm(files)))
    throw new LocalShotError(`${kept} Nothing attached.`);
  const repo = ["--repo", "toddmedema/electrify"];
  const pr = String(options.pr);
  const changed = `Checkout changed during capture. ${kept}`;
  if (cleanHead(run, changed) !== revision) throw new LocalShotError(changed);
  const remote = run(
    "gh",
    ["pr", "view", pr, ...repo, "--json", "headRefOid", "--jq", ".headRefOid"],
    { encoding: "utf8" },
  ).trim();
  if (revision !== remote)
    throw new LocalShotError(`PR head differs from this checkout. ${kept}`);
  try {
    run(
      "gh",
      [
        "pr",
        "edit",
        pr,
        ...repo,
        ...files.flatMap((file) => ["--attach", file]),
      ],
      { stdio: "inherit" },
    );
  } catch (error) {
    throw new LocalShotError(
      `gh pr edit failed: ${error.message.split("\n")[0]}. Some images may already be on the PR; check it before retrying. ${kept}`,
    );
  }
  for (const file of files) fs.unlinkSync(file);
  // The directory is this run's own; rmdir leaves it alone if anything else landed in it.
  try {
    fs.rmdirSync(options.outDir);
  } catch {
    // Not empty, or already gone.
  }
}

module.exports = { LocalShotError, buildLocal, cleanHead, attachReviewed };
