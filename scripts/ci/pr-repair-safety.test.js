const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { test } = require("node:test");

const helper = path.join(__dirname, "pr-repair-safety.cjs");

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
  const base = commit("base");
  git("switch", "-c", "repair");
  write("known.bin", "initial real LFS payload");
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
  const moved = process.platform === "win32" ? "moved.bin" : "moved\nname.bin";
  git("mv", "known.bin", moved);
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
