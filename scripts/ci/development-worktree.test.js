const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const {
  cleanWorktrees,
  createWorktree,
  hasDevelopmentLease,
  hasUncommittedChanges,
  lastTouchedAt,
  listWorktrees,
  worktreesRoot,
} = require("../dev/worktrees");
const { parseWorktreeArgs } = require("../dev/task");

const TASK_CLI = path.join(__dirname, "..", "..", "scripts", "dev", "task.js");
const DAY = 24 * 3600 * 1000;

function git(cwd, args) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

// Git and the OS can disagree about symlinked parents (for example /var -> /private/var on
// macOS), so compare worktree locations through their physical path.
function physical(target) {
  try {
    return fs.realpathSync(target);
  } catch (error) {
    if (error.code === "ENOENT") return path.resolve(target);
    throw error;
  }
}

function fixture(t) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "electrify-worktree-test-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, ["init"]);
  git(root, ["config", "user.email", "worktree-test@electrify.local"]);
  git(root, ["config", "user.name", "Worktree Test"]);
  // Mirror the real checkout: installed dependencies, tooling scratch, and nested worktrees are
  // ignored, so an install alone leaves the tree clean and the activity deadline decides.
  fs.writeFileSync(
    path.join(root, ".gitignore"),
    "node_modules\n.tmp\n/worktrees/\n",
  );
  fs.writeFileSync(path.join(root, "tracked.txt"), "tracked\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "root"]);
  return root;
}

// Backdate an entire tree so the cleanup rules see it as idle.
function ageDirectory(dir, when) {
  const stamp = new Date(when);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) ageDirectory(full, when);
    else fs.utimesSync(full, stamp, stamp);
  }
  fs.utimesSync(dir, stamp, stamp);
}

function writeInstalled(directory, name) {
  const installed = path.join(directory, "node_modules", name, "index.js");
  fs.mkdirSync(path.dirname(installed), { recursive: true });
  fs.writeFileSync(installed, "module\n");
  return installed;
}

test("worktreesRoot places the canonical root inside the checkout", (t) => {
  const root = fixture(t);
  assert.equal(
    physical(worktreesRoot(root)),
    physical(path.join(root, "worktrees")),
  );
  assert.ok(fs.existsSync(path.join(root, ".git")));
});

test("createWorktree places a new branch checkout under the worktrees root", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "feature-x" });
  assert.equal(
    physical(created.path),
    physical(path.join(root, "worktrees", "feature-x")),
  );
  assert.equal(created.branch, "feature-x");
  assert.ok(fs.existsSync(path.join(created.path, "tracked.txt")));
  const listed = listWorktrees(root);
  assert.ok(
    listed.some(
      (entry) =>
        physical(entry.path) === physical(created.path) &&
        entry.branch === "feature-x",
    ),
  );
});

test("createWorktree rejects names that would escape the worktrees root", (t) => {
  const root = fixture(t);
  for (const slug of ["", ".", "..", ".git", "feature/x", "a\\b", "a..b"]) {
    assert.throws(
      () => createWorktree({ root, slug }),
      /not a valid worktree name|Pass a worktree name/,
      `slug ${JSON.stringify(slug)} should be rejected`,
    );
  }
  assert.equal(fs.existsSync(worktreesRoot(root)), false);
});

test("createWorktree reuses an existing branch when asked", (t) => {
  const root = fixture(t);
  git(root, ["branch", "reused-branch"]);
  const created = createWorktree({
    root,
    slug: "reuse-dir",
    branch: "reused-branch",
  });
  assert.equal(created.branch, "reused-branch");
  assert.ok(fs.existsSync(path.join(created.path, "tracked.txt")));
});

test("lastTouchedAt counts installed dependencies as activity", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "dep-scan" });
  const old = Date.now() - 50 * DAY;
  ageDirectory(created.path, old);
  // A fresh install inside the worktree is recent activity, even without source edits.
  writeInstalled(created.path, "pkg");
  const touched = lastTouchedAt(created.path);
  assert.ok(
    touched >= Date.now() - 5000,
    `expected the install to count as activity, got ${touched} from ${created.path}`,
  );
});

test("cleanWorktrees keeps a worktree with a recent install", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "recent-install" });
  ageDirectory(created.path, Date.now() - 72 * DAY);
  // No source edit, but the install itself is touch evidence inside the deadline.
  writeInstalled(created.path, "pkg");
  const report = cleanWorktrees({ root, olderThanHours: 48 });
  assert.ok(
    report.kept.some(
      (k) =>
        physical(k.path) === physical(created.path) &&
        k.reason === "touched in the last 48 hours",
    ),
  );
  assert.equal(fs.existsSync(created.path), true);
});

test("hasUncommittedChanges sees tracked and untracked writes", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "status" });
  assert.equal(hasUncommittedChanges(created.path), false);
  fs.writeFileSync(path.join(created.path, "tracked.txt"), "overwrite\n");
  assert.equal(hasUncommittedChanges(created.path), true);
  fs.writeFileSync(path.join(created.path, "untracked.txt"), "new\n");
  assert.equal(hasUncommittedChanges(created.path), true);
});

test("hasDevelopmentLease reads the same metadata as the claim module", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "lease" });
  assert.equal(hasDevelopmentLease(created.path), false);
  fs.mkdirSync(path.join(created.path, ".tmp", "development-task"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(created.path, ".tmp", "development-task", "lease.json"),
    "{}",
  );
  assert.equal(hasDevelopmentLease(created.path), true);
});

test("cleanWorktrees removes a worktree untouched past the deadline", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "stale" });
  fs.writeFileSync(path.join(created.path, "cache.txt"), "installed\n");
  git(created.path, ["add", "cache.txt"]);
  git(created.path, ["commit", "-m", "stale work"]);
  ageDirectory(created.path, Date.now() - 72 * DAY);
  const report = cleanWorktrees({ root, olderThanHours: 48 });
  assert.ok(
    report.removed.some((r) => physical(r.path) === physical(created.path)),
  );
  assert.equal(fs.existsSync(created.path), false);
  assert.ok(
    !listWorktrees(root).some(
      (entry) => physical(entry.path) === physical(created.path),
    ),
  );
});

test("cleanWorktrees keeps worktrees touched within the deadline", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "fresh" });
  fs.writeFileSync(path.join(created.path, "fresh.txt"), "fresh\n");
  git(created.path, ["add", "fresh.txt"]);
  git(created.path, ["commit", "-m", "fresh work"]);
  // The tree is clean, but every file was written moments ago, so the activity deadline is what
  // keeps this worktree.
  const report = cleanWorktrees({ root, olderThanHours: 48 });
  assert.ok(
    report.kept.some(
      (k) =>
        physical(k.path) === physical(created.path) &&
        k.reason === "touched in the last 48 hours",
    ),
  );
  assert.equal(fs.existsSync(created.path), true);
});

test("cleanWorktrees keeps worktrees with uncommitted changes", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "dirty" });
  fs.writeFileSync(path.join(created.path, "tracked.txt"), "overwrite\n");
  fs.writeFileSync(path.join(created.path, "untracked.txt"), "wip\n");
  ageDirectory(created.path, Date.now() - 72 * DAY);
  const report = cleanWorktrees({ root, olderThanHours: 48 });
  assert.ok(
    report.kept.some(
      (k) =>
        physical(k.path) === physical(created.path) &&
        k.reason === "uncommitted changes",
    ),
  );
  assert.equal(fs.existsSync(created.path), true);
});

test("cleanWorktrees keeps worktrees reserved by a development task", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "claimed" });
  fs.mkdirSync(path.join(created.path, ".tmp", "development-task"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(created.path, ".tmp", "development-task", "lease.json"),
    "{}",
  );
  ageDirectory(created.path, Date.now() - 72 * DAY);
  const report = cleanWorktrees({ root, olderThanHours: 48 });
  assert.ok(
    report.kept.some(
      (k) =>
        physical(k.path) === physical(created.path) &&
        k.reason === "reserved by a development task",
    ),
  );
  assert.equal(fs.existsSync(created.path), true);
});

test("cleanWorktrees leaves the main checkout and foreign worktrees alone", (t) => {
  const root = fixture(t);
  const foreign = path.join(root, "foreign-checkout");
  git(root, ["worktree", "add", "-b", "foreign", foreign, "HEAD"]);
  const report = cleanWorktrees({ root, olderThanHours: 48 });
  assert.ok(
    report.kept.some(
      (k) =>
        physical(k.path) === physical(root) && k.reason === "main checkout",
    ),
  );
  assert.ok(
    report.kept.some(
      (k) =>
        physical(k.path) === physical(foreign) &&
        k.reason === "not under the canonical worktrees root",
    ),
  );
  assert.equal(fs.existsSync(foreign), true);
});

test("cleanWorktrees prunes a registered worktree whose directory is gone", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "gone" });
  fs.rmSync(created.path, { recursive: true, force: true });
  const report = cleanWorktrees({ root, olderThanHours: 48 });
  assert.ok(
    report.removed.some(
      (r) => physical(r.path) === physical(created.path) && r.pruned === true,
    ),
  );
  assert.ok(
    !listWorktrees(root).some(
      (entry) => physical(entry.path) === physical(created.path),
    ),
  );
});

test("the task CLI exposes worktree list, clean, and creation commands", (t) => {
  const root = fixture(t);
  const created = createWorktree({ root, slug: "listed" });
  const list = spawnSync(process.execPath, [TASK_CLI, "worktree", "--list"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(list.status, 0, list.stderr);
  assert.ok(list.stdout.includes(created.path));
  assert.ok(list.stdout.includes("[listed]"));

  const usage = spawnSync(
    process.execPath,
    [TASK_CLI, "worktree", "--older-than", "soon"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(usage.status, 1);
  assert.ok(usage.stderr.includes("positive number of hours"));

  const invalid = spawnSync(process.execPath, [TASK_CLI, "worktree", "a/b"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(invalid.status, 1);
  assert.ok(invalid.stderr.includes("not a valid worktree name"));
});

test("parseWorktreeArgs reads the worktree subcommand options", () => {
  const parsed = parseWorktreeArgs([
    "my-branch",
    "--branch",
    "ticket-9",
    "--base",
    "origin/master",
    "--older-than",
    "12",
  ]);
  assert.equal(parsed.slug, "my-branch");
  assert.equal(parsed.options.branch, "ticket-9");
  assert.equal(parsed.options.base, "origin/master");
  assert.equal(parsed.options.olderThanHours, 12);
  assert.equal(parsed.options.list, false);
  assert.equal(parsed.options.clean, false);
  assert.throws(
    () => parseWorktreeArgs(["--older-than", "0"]),
    /positive number of hours/,
  );
  assert.throws(() => parseWorktreeArgs(["--nope"]), /Unknown worktree option/);
  assert.throws(
    () => parseWorktreeArgs(["one", "two"]),
    /single worktree name/,
  );
});
