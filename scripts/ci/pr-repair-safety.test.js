const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { test } = require("node:test");

const helper = path.join(__dirname, "pr-repair-safety.cjs");

test(
  "Git dry run and delivery pass the vault placeholder byte-for-byte without tracing or config writes",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "repair-push-"));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const argsOutput = path.join(tmp, "args");
    const envOutput = path.join(tmp, "env");
    fs.writeFileSync(
      path.join(tmp, "git"),
      [
        "#!/bin/sh",
        '[ "$1" = "check-ref-format" ] && exit 0',
        'printf "%s\\n" "$@" > "$ARGS_OUTPUT"',
        'env > "$ENV_OUTPUT"',
        'printf "%s\\n" "$GIT_CONFIG_VALUE_2" >&2',
        'exit "$PUSH_STATUS"',
        "",
      ].join("\n"),
      { mode: 0o700 },
    );
    const placeholder = "vlt_fixture_placeholder==";
    const env = {
      PATH: `${tmp}:${process.env.PATH}`,
      GITHUB_GIT_AUTHORIZATION: placeholder,
      GITHUB_TOKEN: "fake-cli-token",
      GIT_TRACE_CURL: "1",
      GIT_CURL_VERBOSE: "1",
      GIT_TRANSFER_TRACE: "1",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "obsolete",
      GIT_CONFIG_VALUE_0: "obsolete",
      ARGS_OUTPUT: argsOutput,
      PUSH_STATUS: "0",
      ENV_OUTPUT: envOutput,
    };

    for (const dryRun of [true, false]) {
      const result = spawnSync(
        process.execPath,
        [helper, "push", ...(dryRun ? ["--dry-run"] : []), "fix/pr-27"],
        { cwd: tmp, env: { ...env, GIT_LFS_SKIP_PUSH: "1" }, encoding: "utf8" },
      );
      assert.equal(result.status, 0);
      assert.equal(result.stderr, "");
      assert.equal(result.stdout, "");
      const gitEnv = fs.readFileSync(envOutput, "utf8");
      assert.match(
        gitEnv,
        /^GIT_CONFIG_VALUE_2=Authorization: vlt_fixture_placeholder==$/m,
      );
      assert.match(
        gitEnv,
        /^GIT_CONFIG_KEY_2=http\.https:\/\/github\.com\/toddmedema\/electrify\.git\.extraHeader$/m,
      );
      assert.doesNotMatch(
        gitEnv,
        /GIT_TRACE[^=]*=1|GIT_CURL_VERBOSE|GIT_TRANSFER_TRACE|GITHUB_GIT_AUTHORIZATION|fake-cli-token|obsolete/,
      );
      assert.equal(gitEnv.includes("GIT_LFS_SKIP_PUSH=1"), dryRun);
      assert.deepEqual(fs.readFileSync(argsOutput, "utf8").trim().split("\n"), [
        "push",
        ...(dryRun ? ["--dry-run"] : []),
        "https://github.com/toddmedema/electrify.git",
        "HEAD:refs/heads/fix/pr-27",
      ]);
      assert.equal(fs.existsSync(path.join(tmp, ".git")), false);
    }
    const denied = spawnSync(process.execPath, [helper, "push", "fix/pr-27"], {
      cwd: tmp,
      env: { ...env, PUSH_STATUS: "1" },
      encoding: "utf8",
    });
    assert.equal(denied.status, 1);
    assert.equal(denied.stderr.trim(), "Git operation failed (exit 1)");
    for (const [branch, auth] of [
      ["master", placeholder],
      ["fix/pr-27", ""],
      ["fix/pr-27", "a\nb"],
    ]) {
      const rejected = spawnSync(process.execPath, [helper, "push", branch], {
        cwd: tmp,
        env: { ...env, GITHUB_GIT_AUTHORIZATION: auth },
        encoding: "utf8",
      });
      assert.equal(rejected.status, 1);
      assert.doesNotMatch(rejected.stderr, /placeholder/);
    }
  },
);

test("bundle guard rejects new LFS payloads even if a later commit removes the pointer", (t) => {
  // Git LFS is installed by the CI dependency action; don't silently skip if
  // that setup regresses. The temporary repository never needs a real remote.
  if (!process.env.CI && spawnSync("git", ["lfs", "version"]).status !== 0)
    return t.skip("Git LFS is not installed");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "repair-bundle-lfs-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (name, contents) =>
    fs.writeFileSync(path.join(cwd, name), contents);
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-b", "master");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Repair fixture");
  git("config", "commit.gpgsign", "false");
  git("lfs", "install", "--local");
  git("lfs", "track", "*.bin");
  write("known.bin", "initial real LFS payload");
  const base = commit("base");
  git("switch", "-c", "repair");
  write("notes.txt", "start repair");
  const head = commit("head");
  const guard = (candidate) =>
    spawnSync(
      process.execPath,
      [helper, "check-bundle", head, base, candidate],
      { cwd, encoding: "utf8" },
    );
  const artifact = path.join(cwd, ".git", "candidate.bundle");
  const save = (candidate) =>
    spawnSync(
      process.execPath,
      [helper, "save-bundle", "27", head, base, candidate, artifact],
      {
        cwd,
        encoding: "utf8",
      },
    );
  write("notes.txt", "repair without LFS changes");
  assert.equal(guard(commit("text only")).status, 0);
  git("mv", "known.bin", "moved.bin");
  const reused = commit("reuse an existing LFS payload");
  assert.equal(guard(reused).status, 0);
  const saved = save(reused);
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(
    git("bundle", "list-heads", artifact),
    `${reused} refs/electrify-repair/pr-27`,
  );
  fs.unlinkSync(artifact);
  write("new.bin", "candidate payload the Git bundle cannot carry");
  const candidate = commit("new payload");
  const newPayload = guard(candidate);
  assert.equal(newPayload.status, 1);
  assert.match(newPayload.stderr, /introduces Git LFS payloads/);
  assert.equal(save(candidate).status, 1);
  assert.equal(fs.existsSync(artifact), false);
  fs.unlinkSync(path.join(cwd, "new.bin"));
  assert.equal(
    guard(commit("remove pointer but retain it in pushed history")).status,
    1,
  );
});
