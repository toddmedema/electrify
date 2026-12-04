// Copied from the trusted wake checkout into each sandbox, outside the PR checkout.
const { spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, renameSync, rmSync } = require("node:fs");
const path = require("node:path");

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

function deliver(branch, dryRun, env = process.env) {
  const auth = env.GITHUB_GIT_AUTHORIZATION;
  if (!auth || /[\r\n]/.test(auth))
    throw new Error("Configure the GITHUB_GIT_AUTHORIZATION vault credential");
  if (
    !branch ||
    branch === "master" ||
    branch.startsWith("agent-repair-state/")
  )
    throw new Error("A verified PR head branch is required");
  git(["check-ref-format", `refs/heads/${branch}`]);

  const target = "https://github.com/toddmedema/electrify.git";
  const cleanEnv = Object.fromEntries(
    Object.entries(env).filter(
      ([key]) =>
        !/^(?:GIT_TRACE|GIT_CONFIG_(?:COUNT|KEY_|VALUE_|PARAMETERS)|GIT_CURL_VERBOSE|GIT_TRANSFER_TRACE|GIT_LFS_SKIP_PUSH)/.test(
          key,
        ),
    ),
  );
  const config = [
    ["credential.helper", ""],
    ["http.extraHeader", ""],
    [`http.${target}.extraHeader`, `Authorization: ${auth}`],
    ["http.followRedirects", "false"],
  ];
  for (const [i, [name, value]] of config.entries()) {
    cleanEnv[`GIT_CONFIG_KEY_${i}`] = name;
    cleanEnv[`GIT_CONFIG_VALUE_${i}`] = value;
  }
  delete cleanEnv.GITHUB_GIT_AUTHORIZATION;
  delete cleanEnv.GITHUB_TOKEN;
  cleanEnv.GIT_CONFIG_COUNT = String(config.length);
  cleanEnv.GIT_TERMINAL_PROMPT = "0";
  for (const trace of [
    "GIT_TRACE",
    "GIT_TRACE_CURL",
    "GIT_TRACE2",
    "GIT_TRACE2_EVENT",
    "GIT_TRACE2_PERF",
  ])
    cleanEnv[trace] = "0";
  if (dryRun) cleanEnv.GIT_LFS_SKIP_PUSH = "1";

  git(
    [
      "push",
      ...(dryRun ? ["--dry-run"] : []),
      target,
      `HEAD:refs/heads/${branch}`,
    ],
    {
      env: cleanEnv,
    },
  );
}

function lfsOids(commit) {
  const lines = git(["lfs", "ls-files", "--long", commit])
    .trimEnd()
    .split("\n");
  const oids = new Set();
  for (const line of lines) {
    if (!line) continue;
    const oid = /^([a-f0-9]{64}) [*-] /.exec(line)?.[1];
    if (!oid) throw new Error("Could not verify LFS pointers");
    oids.add(oid);
  }
  return oids;
}

function checkBundle(head, base, candidate) {
  if (![head, base, candidate].every((sha) => /^[a-f0-9]{40}$/.test(sha)))
    throw new Error("Full head, base and candidate SHAs are required");
  git(["merge-base", "--is-ancestor", head, candidate]);
  const known = new Set([...lfsOids(head), ...lfsOids(base)]);
  const commits = git(["rev-list", candidate, "--not", head, base]).trim();
  for (const commit of commits ? commits.split("\n") : []) {
    for (const oid of lfsOids(commit)) {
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
  if (action === "push" && args.length === 1) return deliver(args[0], false);
  if (action === "push" && args.length === 2 && args[0] === "--dry-run")
    return deliver(args[1], true);
  if (action === "check-bundle" && args.length === 3)
    return checkBundle(...args);
  if (action === "save-bundle" && args.length === 5) return saveBundle(...args);
  throw new Error(
    "Usage: pr-repair-safety.cjs push [--dry-run] BRANCH | check-bundle HEAD BASE CANDIDATE | save-bundle PR HEAD BASE CANDIDATE OUTPUT",
  );
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
