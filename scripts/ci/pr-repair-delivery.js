const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { devNull, tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { checkBundle, shaPattern } = require("./pr-repair-safety.cjs");
const { githubRequest } = require("./pr-repair-state");

const maxBundleBytes = 1024 * 1024;
const canaryPrefix = "agent-repair-canary/";
const repositoryPattern = /^[\w.-]+\/[\w.-]+$/;

// Only errors proven to precede the push may release a fresh replay guard.
class PrePushError extends Error {}

class GitHubPullUnavailableError extends PrePushError {
  constructor(status, attempts) {
    super(
      `GitHub PR read unavailable (HTTP ${status} after ${attempts} ${attempts === 1 ? "attempt" : "attempts"})`,
    );
  }
}

const pullReadBackoffs = [250, 500];
const maxPullReadBackoff = 2_000;

function retryAfterMs(value) {
  if (value == null) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Math.max(0, Date.parse(value) - Date.now()) || 0;
}

// Rebased or retargeted base branches. Thrown before any push.
class RepairBaseGoneError extends PrePushError {
  constructor() {
    super("PR base no longer contains the repair base");
  }
}

function githubPullRequest(repository, token) {
  return async (pr) => {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(
        `https://api.github.com/repos/${repository}/pulls/${pr}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (response.ok) return response.json();
      void response.body?.cancel().catch(() => {});
      if (![502, 503, 504].includes(response.status))
        throw new Error(`GitHub PR read failed (HTTP ${response.status})`);

      const backoff = pullReadBackoffs[attempt];
      const wait = Math.max(
        backoff ?? 0,
        retryAfterMs(response.headers.get("Retry-After")),
      );
      // Don't occupy the workflow for a long server-directed pause.
      if (backoff === undefined || wait > maxPullReadBackoff)
        throw new GitHubPullUnavailableError(response.status, attempt + 1);
      await sleep(wait);
    }
  };
}

function verifiedRefs(pull, repository, { pr, head, updateBase }) {
  const branch = pull.head?.ref;
  if (
    (updateBase && !pull.auto_merge?.enabled_by?.id) ||
    pull.number !== pr ||
    pull.state !== "open" ||
    pull.draft !== false ||
    pull.head?.repo?.full_name !== repository ||
    pull.base?.repo?.full_name !== repository ||
    pull.head.sha !== head ||
    !branch ||
    !pull.base.ref ||
    !pull.base.repo.default_branch ||
    ["master", pull.base.ref, pull.base.repo.default_branch].includes(branch) ||
    branch.startsWith("agent-repair-state/") ||
    branch.startsWith(canaryPrefix)
  )
    throw new PrePushError("PR is ineligible or its head moved");
  return {
    headRef: `refs/heads/${branch}`,
    baseRef: `refs/heads/${pull.base.ref}`,
  };
}

function githubGitTransport(repository, token) {
  if (!repositoryPattern.test(repository ?? "") || !token)
    throw new Error(
      "A repository and the hosted runner's GitHub token are required",
    );
  const url = `https://github.com/${repository}.git`;
  return {
    url,
    pushEnv: {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${url}.extraHeader`,
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
    },
  };
}

async function withBareRepository(work) {
  const cwd = mkdtempSync(path.join(tmpdir(), "pr-repair-delivery-"));
  // Do not inherit the workflow checkout's Git config, hooks, network settings,
  // tracing, credentials, or environment config overrides.
  const env = {
    PATH: process.env.PATH,
    ...(process.platform === "win32"
      ? { SYSTEMROOT: process.env.SYSTEMROOT }
      : {}),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: devNull,
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  function git(args, extra = {}) {
    const result = spawnSync(
      "git",
      [
        "-c",
        `core.hooksPath=${path.join(cwd, "no-hooks")}`,
        "-c",
        "http.followRedirects=false",
        "-c",
        "fetch.fsckObjects=true",
        ...args,
      ],
      {
        cwd,
        env: { ...env, ...extra },
        encoding: "utf8",
        timeout: 120_000,
        maxBuffer: 32 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    if (result.error || result.status !== 0) {
      const error = new Error(
        `Delivery git ${args[0]} failed (exit ${result.status ?? "unavailable"})`,
      );
      if (!result.error && !result.signal) error.status = result.status;
      throw error;
    }
    return result.stdout.trim();
  }
  try {
    git(["init", "--bare", "--template="]);
    return await work(git, cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function fetchSnapshot(git, url, { headRef, baseRef }, head, base) {
  git(["check-ref-format", headRef]);
  git(["check-ref-format", baseRef]);
  git([
    "fetch",
    "--no-tags",
    "--recurse-submodules=no",
    url,
    `${headRef}:refs/electrify-delivery/head`,
    `${baseRef}:refs/electrify-delivery/base`,
  ]);
  if (git(["rev-parse", "refs/electrify-delivery/head"]) !== head)
    throw new Error("PR head changed during fetch");
  checkBase(git, base);
}

function checkBase(git, base) {
  // The base branch usually advances while a session works. The candidate stays
  // deliverable while the base it was built on is still part of that branch;
  // Test Code then checks the delivered head against the newer base.
  try {
    git(["merge-base", "--is-ancestor", base, "refs/electrify-delivery/base"]);
  } catch (error) {
    if (error.status === 1) throw new RepairBaseGoneError();
    throw error;
  }
}

async function publishBundle(
  git,
  cwd,
  transport,
  headRef,
  { pr, head, base, commit, bundle, updateBase },
  recheck,
  onPush = () => {},
) {
  const file = path.join(cwd, "incoming.bundle");
  const bundleRef = `refs/electrify-repair/pr-${pr}`;
  writeFileSync(file, bundle, { flag: "wx", mode: 0o600 });
  if (git(["bundle", "list-heads", file]) !== `${commit} ${bundleRef}`)
    throw new Error(
      "Bundle does not advertise the exact candidate for this PR",
    );
  git([
    "fetch",
    "--no-tags",
    "--recurse-submodules=no",
    file,
    `${bundleRef}:refs/electrify-delivery/candidate`,
  ]);
  if (
    git(["rev-parse", "refs/electrify-delivery/candidate^{commit}"]) !== commit
  )
    throw new Error("Imported candidate does not match the repair checkpoint");
  // Compare LFS objects with the base the candidate integrated: a newer base may
  // have replaced an asset that the candidate still carries.
  checkBundle(head, base, commit, git);
  if (updateBase) git(["merge-base", "--is-ancestor", base, commit]);
  await recheck();
  onPush();
  git(
    [
      "push",
      "--no-follow-tags",
      "--recurse-submodules=no",
      `--force-with-lease=${headRef}:${head}`,
      transport.url,
      `${commit}:${headRef}`,
    ],
    transport.pushEnv,
  );
  if (
    git(["ls-remote", "--refs", transport.url, headRef]) !==
    `${commit}\t${headRef}`
  )
    throw new Error("Remote ref could not be confirmed at the candidate SHA");
  return commit;
}

function delivery(repository, readPull, transport) {
  return async (candidate) => {
    let pushStarted = false;
    try {
      const { pr, head, base, commit, bundle } = candidate;
      if (
        !Number.isSafeInteger(pr) ||
        pr < 1 ||
        ![head, base, commit].every((sha) => shaPattern.test(sha)) ||
        !Buffer.isBuffer(bundle) ||
        bundle.length < 1 ||
        bundle.length > maxBundleBytes
      )
        throw new Error("Invalid repair candidate");
      const refs = verifiedRefs(await readPull(pr), repository, candidate);
      return await withBareRepository(async (git, cwd) => {
        fetchSnapshot(git, transport.url, refs, head, base);
        return publishBundle(
          git,
          cwd,
          transport,
          refs.headRef,
          candidate,
          async () => {
            const verifyCurrent = async () => {
              const current = verifiedRefs(
                await readPull(pr),
                repository,
                candidate,
              );
              if (
                current.headRef !== refs.headRef ||
                current.baseRef !== refs.baseRef
              )
                throw new Error("PR refs changed before delivery");
            };
            await verifyCurrent();
            // A rewrite during bundle import can leave both ref names unchanged.
            git([
              "fetch",
              "--no-tags",
              "--recurse-submodules=no",
              transport.url,
              `+${refs.baseRef}:refs/electrify-delivery/base`,
            ]);
            checkBase(git, base);
            // The fetch can take minutes. Git leases only the ref, not consent.
            if (candidate.updateBase) await verifyCurrent();
          },
          () => {
            pushStarted = true;
          },
        );
      });
    } catch (error) {
      if (pushStarted || error instanceof PrePushError) throw error;
      throw new PrePushError(error.message, { cause: error });
    }
  };
}

async function canary(env) {
  const {
    GITHUB_REPOSITORY: repository,
    GH_TOKEN: token,
    GITHUB_SHA: head,
    GITHUB_RUN_ID: run,
    GITHUB_RUN_ATTEMPT: attempt,
  } = env;
  if (!shaPattern.test(head) || !/^\d+$/.test(run) || !/^\d+$/.test(attempt))
    throw new Error("Canary requires a hosted workflow run and commit");
  const transport = githubGitTransport(repository, token);
  const headRef = `refs/heads/${canaryPrefix}${run}-${attempt}`;
  const request = githubRequest(token, repository);
  const created = await request("POST", "refs", { ref: headRef, sha: head });
  if (created.ref !== headRef || created.object?.sha !== head)
    throw new Error("Disposable branch was not created at the expected SHA");
  const commit = await withBareRepository(async (git, cwd) => {
    fetchSnapshot(
      git,
      transport.url,
      { headRef, baseRef: headRef },
      head,
      head,
    );
    const tree = git(["rev-parse", `${head}^{tree}`]);
    const fixture = git([
      "-c",
      "user.name=github-actions[bot]",
      "-c",
      "user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "commit-tree",
      tree,
      "-p",
      head,
      "-m",
      "Verify trusted repair delivery",
    ]);
    const bundleRef = "refs/electrify-repair/pr-1";
    git(["update-ref", bundleRef, fixture]);
    const file = path.join(cwd, "canary.bundle");
    git(["bundle", "create", file, bundleRef, `^${head}`]);
    return { fixture, bundle: readFileSync(file) };
  });
  await withBareRepository(async (git, cwd) => {
    fetchSnapshot(
      git,
      transport.url,
      { headRef, baseRef: headRef },
      head,
      head,
    );
    await publishBundle(
      git,
      cwd,
      transport,
      headRef,
      {
        pr: 1,
        head,
        base: head,
        commit: commit.fixture,
        bundle: commit.bundle,
      },
      async () => {},
    );
  });
  process.stdout.write(
    `Verified ${headRef} advanced from ${head} to ${commit.fixture}\n`,
  );
}

if (require.main === module) {
  canary(process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  delivery,
  githubGitTransport,
  githubPullRequest,
  GitHubPullUnavailableError,
  maxBundleBytes,
  PrePushError,
  RepairBaseGoneError,
  verifiedRefs,
};
