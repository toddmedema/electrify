const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const {
  delivery,
  PrePushDeliveryError,
  githubPullRequest,
  GitHubPullUnavailableError,
  RepairBaseGoneError,
} = require("./pr-repair-delivery");

const repository = "fixture/electrify";

test("trusted delivery imports the exact bundle and advances only the verified PR branch", async (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "repair-delivery-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const remote = path.join(cwd, "remote.git");
  const bundleFile = path.join(cwd, "candidate.bundle");
  git("init", "-b", "master");
  git("init", "--bare", remote);
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Repair fixture");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", path.join(cwd, "no-hooks"));
  const commit = (message) => {
    git("commit", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const previousBase = commit("previous base");
  const base = commit("base");
  const head = commit("PR head");
  const candidate = commit("validated repair");
  const bundleRef = "refs/electrify-repair/pr-27";
  git("update-ref", bundleRef, candidate);
  git("bundle", "create", bundleFile, bundleRef, `^${head}`);
  git("push", remote, `${base}:refs/heads/master`, `${head}:refs/heads/pr`);
  const update = {
    pr: 27,
    head,
    base,
    commit: candidate,
    bundle: readFileSync(bundleFile),
  };
  const repo = { full_name: repository, default_branch: "master" };
  const pull = {
    number: 27,
    state: "open",
    draft: false,
    head: { ref: "pr", sha: head, repo },
    base: { ref: "master", sha: previousBase, repo },
  };
  const send = (readPull = async () => pull) =>
    delivery(repository, readPull, { url: remote });
  await assert.rejects(send()({ ...update, commit: base }), /exact candidate/);
  for (const changed of [
    { state: "closed" },
    { draft: true },
    { head: { ...pull.head, ref: "master" } },
    { head: { ...pull.head, ref: "agent-repair-state/pr-27" } },
    { head: { ...pull.head, repo: { full_name: "fork/electrify" } } },
    { base: { ...pull.base, repo: { full_name: "fork/electrify" } } },
  ])
    await assert.rejects(
      send(async () => ({ ...pull, ...changed }))(update),
      /ineligible/,
    );

  let reads = 0;
  await assert.rejects(
    send(async () => (++reads === 1 ? pull : { ...pull, state: "closed" }))(
      update,
    ),
    /ineligible/,
  );
  const remoteHead = () =>
    git("--git-dir", remote, "rev-parse", "refs/heads/pr");
  assert.equal(remoteHead(), head);

  await assert.rejects(send()({ ...update, base: "f".repeat(40) }), (error) => {
    assert.match(error.message, /merge-base failed .*128/);
    assert.ok(error instanceof PrePushDeliveryError);
    assert.ok(!(error instanceof RepairBaseGoneError));
    return true;
  });
  assert.equal(remoteHead(), head);

  // Retryable errors must never escape from a point after push. Test both
  // reads against the actual writer and verify the local remote did not move.
  const statuses = [503, 200, 503];
  t.mock.method(global, "fetch", async () => {
    const status = statuses.shift();
    assert.ok(status, "unexpected retry");
    return status === 200
      ? Response.json(pull)
      : new Response(null, { status, headers: { "Retry-After": "120" } });
  });
  const readPull = githubPullRequest(repository, "fake-token");
  for (const read of ["initial", "immediately before push"]) {
    await assert.rejects(send(readPull)(update), GitHubPullUnavailableError);
    assert.equal(remoteHead(), head, `${read} read must fail before push`);
  }
  assert.deepEqual(statuses, []);

  reads = 0;
  await assert.rejects(
    send(async () => {
      if (++reads === 2)
        git("--git-dir", remote, "update-ref", "refs/heads/pr", base);
      return pull;
    })(update),
    /git push failed/,
  );
  assert.equal(
    remoteHead(),
    base,
    "the lease leaves a concurrent change untouched",
  );
  git("--git-dir", remote, "update-ref", "refs/heads/pr", head);
  // A rewrite can also race bundle import without changing the branch name.
  reads = 0;
  await assert.rejects(
    send(async () => {
      if (++reads === 2)
        git(
          "--git-dir",
          remote,
          "update-ref",
          "refs/heads/master",
          previousBase,
        );
      return pull;
    })(update),
    /no longer contains the repair base/,
  );
  assert.equal(remoteHead(), head);
  await assert.rejects(
    send()({ ...update, base: "a".repeat(40) }),
    /Delivery git merge-base failed \(exit 128\)/,
  );
  assert.equal(remoteHead(), head);
  // A rewritten base that dropped the repair's base blocks delivery.
  git("--git-dir", remote, "update-ref", "refs/heads/master", previousBase);
  await assert.rejects(send()(update), RepairBaseGoneError);
  assert.equal(remoteHead(), head);
  // Master moving on, before or during delivery, must not discard the candidate.
  const advance = (parent) =>
    git("commit-tree", `${parent}^{tree}`, "-p", parent, "-m", "master moved");
  const advanced = advance(base);
  git("push", remote, `${advanced}:refs/heads/master`);
  const later = advance(advanced);
  const enabled = { ...pull, auto_merge: { enabled_by: { id: 775657 } } };
  const refresh = { ...update, updateBase: true };
  for (const withdrawn of [1, 2, 3]) {
    let readCount = 0;
    await assert.rejects(
      send(async () => (++readCount === withdrawn ? pull : enabled))(refresh),
      (error) => {
        assert.match(error.message, /ineligible/);
        assert.ok(error instanceof PrePushDeliveryError);
        return true;
      },
    );
    assert.equal(remoteHead(), head);
  }
  assert.equal(remoteHead(), head);
  reads = 0;
  assert.equal(
    await send(async () => {
      if (++reads === 2) git("push", remote, `${later}:refs/heads/master`);
      return enabled;
    })(refresh),
    candidate,
  );
  assert.equal(
    git("--git-dir", remote, "show-ref"),
    `${later} refs/heads/master\n${candidate} refs/heads/pr`,
  );
});

test("an asset the base changed after dispatch doesn't read as a new LFS payload", async (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "repair-delivery-lfs-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const remote = path.join(cwd, "remote.git");
  git("init", "-b", "master");
  git("init", "--bare", remote);
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Repair fixture");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", path.join(cwd, "no-hooks"));
  const commit = (message) => {
    git("commit", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  // A bare pointer file is all `git lfs ls-files` needs to count an object.
  const asset = (digit) => {
    writeFileSync(
      path.join(cwd, "asset.png"),
      `version https://git-lfs.github.com/spec/v1\noid sha256:${digit.repeat(64)}\nsize 1\n`,
    );
    git("add", "asset.png");
    return commit(`asset ${digit}`);
  };
  const start = commit("start");
  git("checkout", "-b", "pr");
  const head = commit("PR head");
  git("checkout", "master");
  const base = asset("1");
  const liveBase = asset("2");
  git("checkout", "pr");
  git("merge", "--no-ff", "-m", "integrate the session base", base);
  const candidate = commit("validated repair");
  const bundleRef = "refs/electrify-repair/pr-27";
  const bundleFile = path.join(cwd, "candidate.bundle");
  git("update-ref", bundleRef, candidate);
  git("bundle", "create", bundleFile, bundleRef, `^${head}`, `^${base}`);
  git("push", remote, `${liveBase}:refs/heads/master`, `${head}:refs/heads/pr`);
  const repo = { full_name: repository, default_branch: "master" };
  const send = delivery(
    repository,
    async () => ({
      number: 27,
      state: "open",
      draft: false,
      head: { ref: "pr", sha: head, repo },
      base: { ref: "master", sha: start, repo },
    }),
    { url: remote },
  );
  assert.equal(
    await send({
      pr: 27,
      head,
      base,
      commit: candidate,
      bundle: readFileSync(bundleFile),
    }),
    candidate,
  );
});
