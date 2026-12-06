// Copied from the trusted wake checkout into each sandbox, outside the PR checkout.
const { spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, renameSync, rmSync } = require("node:fs");
const path = require("node:path");

const shaPattern = /^[a-f0-9]{40}$/;

function git(args, options = {}) {
  const result = spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
    ...options,
  });
  if (result.status !== 0)
    throw new Error(
      `Git operation failed (exit ${result.status ?? "unavailable"})`,
    );
  return result.stdout;
}

function lfsOids(git, commit) {
  const { files } = JSON.parse(git(["lfs", "ls-files", "--json", commit]));
  if (files === null) return new Set();
  if (
    !Array.isArray(files) ||
    files.some((file) => !/^[a-f0-9]{64}$/.test(file?.oid))
  )
    throw new Error("Could not verify LFS pointers");
  return new Set(files.map(({ oid }) => oid));
}

function checkBundle(head, base, candidate, runGit = git) {
  if (![head, base, candidate].every((sha) => shaPattern.test(sha)))
    throw new Error("Full head, base and candidate SHAs are required");
  if (head === candidate)
    throw new Error("The repair must advance the PR head");
  runGit(["merge-base", "--is-ancestor", head, candidate]);
  const known = new Set([...lfsOids(runGit, head), ...lfsOids(runGit, base)]);
  const commits = runGit(["rev-list", candidate, "--not", head, base]).trim();
  for (const commit of commits ? commits.split("\n") : []) {
    for (const oid of lfsOids(runGit, commit)) {
      if (!known.has(oid))
        throw new Error(
          "Candidate introduces Git LFS payloads; a Git bundle cannot resume this push",
        );
    }
  }
}

function saveBundle(pr, head, base, candidate, output) {
  if (!/^[1-9][0-9]*$/.test(pr)) throw new Error("A PR number is required");
  // Gate bundle creation itself, before publishing any artifact a future session could use.
  checkBundle(head, base, candidate);
  const branch = `refs/electrify-repair/pr-${pr}`;
  git(["update-ref", branch, candidate]);
  const destination = path.resolve(output);
  const directory = path.dirname(destination);
  mkdirSync(directory, { recursive: true });
  const workspace = mkdtempSync(path.join(directory, ".pr-bundle-"));
  try {
    const bundle = path.join(workspace, "candidate.bundle");
    git(["bundle", "create", bundle, branch, `^${head}`, `^${base}`]);
    git(["bundle", "verify", bundle]);
    renameSync(bundle, destination);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

function main([action, ...args]) {
  if (action === "check-bundle" && args.length === 3)
    return checkBundle(...args);
  if (action === "save-bundle" && args.length === 5) return saveBundle(...args);
  throw new Error(
    "Usage: pr-repair-safety.cjs check-bundle HEAD BASE CANDIDATE | save-bundle PR HEAD BASE CANDIDATE OUTPUT",
  );
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkBundle, shaPattern };
