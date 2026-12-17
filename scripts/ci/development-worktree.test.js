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
const { claimTask, parseWorktreeArgs, releaseTask } = require("../dev/task");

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

function registered(root, target) {
  return listWorktrees(root).some((entry) => physical(entry.path) === target);
}

test("cleanup preserves untracked source hidden by git configuration", (t) => {
  const root = fixture(t);
  const target = createWorktree({ root, slug: "hidden" }).path;
  git(root, ["config", "status.showUntrackedFiles", "no"]);
  const source = path.join(target, "draft.js");
  fs.writeFileSync(source, "draft");
  assert.deepEqual(
    cleanWorktrees({ root, now: Date.now() + 3 * DAY }).removed,
    [],
  );
  assert.ok(registered(root, target));
  assert.equal(fs.readFileSync(source, "utf8"), "draft");
});

test("cleanup removes only the missing canonical registration", (t) => {
  const root = physical(fixture(t));
  const gone = createWorktree({ root, slug: "gone" }).path;
  const damaged = createWorktree({ root, slug: "damaged" }).path;
  const foreign = path.join(root, "foreign");
  git(root, ["worktree", "add", "-b", "foreign", foreign]);
  for (const target of [gone, foreign]) fs.rmSync(target, { recursive: true });
  fs.unlinkSync(path.join(damaged, ".git"));
  const report = cleanWorktrees({ root });
  assert.ok(registered(root, foreign));
  assert.ok(registered(root, damaged));
  assert.equal(
    fs.readFileSync(path.join(damaged, "tracked.txt"), "utf8"),
    "tracked\n",
  );
  assert.deepEqual(
    report.removed.map((entry) => entry.path),
    [gone],
  );
  assert.ok(!registered(root, gone));
});

for (const missing of [true, false]) {
  test(
    "cleanup respects a locked " +
      (missing ? "missing" : "present") +
      " worktree",
    (t) => {
      const root = fixture(t);
      const target = createWorktree({ root, slug: "locked" }).path;
      git(root, [
        "worktree",
        "lock",
        ...(missing ? [] : ["--reason", "offline"]),
        target,
      ]);
      if (missing) fs.rmSync(target, { recursive: true });
      else ageDirectory(target, Date.now() - 3 * DAY);
      const result = spawnSync(
        process.execPath,
        [TASK_CLI, "worktree", "--clean"],
        { cwd: root, encoding: "utf8" },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout.slice("JSON:".length)).removed, 0);
      assert.doesNotMatch(result.stderr, /^Removed /m);
      assert.match(result.stderr, /locked by Git/);
      assert.ok(registered(root, target));
      assert.equal(fs.existsSync(target), !missing);
    },
  );
}

test("cleanup preserves ancestors of nested worktrees but removes idle siblings", (t) => {
  const root = fixture(t);
  const parent = createWorktree({ root, slug: "outer" }).path;
  const sibling = createWorktree({ root, slug: "out" }).path;
  const child = createWorktree({ root: parent, slug: "inner" }).path;
  const lease = path.join(child, ".tmp", "development-task");
  fs.mkdirSync(lease, { recursive: true });
  const claim = path.join(lease, "owner");
  const source = path.join(child, "tracked.txt");
  fs.writeFileSync(claim, "owner");
  fs.writeFileSync(source, "draft");
  const report = cleanWorktrees({ root, now: Date.now() + 3 * DAY });
  assert.deepEqual(
    report.removed.map((entry) => entry.path),
    [sibling],
  );
  assert.ok(registered(root, parent));
  assert.ok(registered(root, child));
  assert.equal(fs.readFileSync(claim, "utf8"), "owner");
  assert.equal(fs.readFileSync(source, "utf8"), "draft");
});

// Pause the real cleanup CLI exactly at its Git call and run an independent
// claim process while the cleaner is suspended. No scheduling sleeps.
for (const phase of ["status", "remove"]) {
  test(`a claim racing cleanup at git ${phase} cannot lose its checkout`, (t) => {
    const root = fixture(t);
    const target = createWorktree({ root, slug: "race" }).path;
    ageDirectory(target, Date.now() - 3 * DAY);
    const preload = path.join(root, "interleave.cjs");
    const receipt = path.join(root, "claim.json");
    fs.writeFileSync(
      preload,
      `
      // Even a fresh lease must be protected independently of its mtime.
      const future = Date.now() + ${3 * DAY};
      Date.now = () => future;
      const cp=require("node:child_process");
      const spawn=cp.spawnSync;
      cp.spawnSync=(command,args,options)=>{
        if (command==="git" && args.includes(${JSON.stringify(phase)})) {
          const claim=spawn(process.execPath,[${JSON.stringify(TASK_CLI)},"claim","racer"],{cwd:${JSON.stringify(target)},encoding:"utf8"});
          require("node:fs").writeFileSync(${JSON.stringify(receipt)},JSON.stringify({status:claim.status,stderr:claim.stderr}));
        }
        return spawn(command,args,options);
      };
    `,
    );
    const cleanup = spawnSync(
      process.execPath,
      ["--require", preload, TASK_CLI, "worktree", "--clean"],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(cleanup.status, 0, cleanup.stderr);
    const claim = JSON.parse(fs.readFileSync(receipt, "utf8"));
    if (phase === "status") {
      assert.equal(claim.status, 0, claim.stderr);
      assert.ok(registered(root, target));
      assert.ok(hasDevelopmentLease(target));
    } else {
      assert.ok(
        claim.status !== 0 || registered(root, target),
        "a successful claim lost its registration",
      );
      assert.equal(claim.status, 1, claim.stderr);
      assert.match(claim.stderr, /cleanup/);
      assert.ok(!registered(root, target));
      assert.ok(!fs.existsSync(target));
    }
  });
}

for (const missing of [false, true]) {
  test(`cleanup keeps a ${missing ? "missing" : "present"} worktree whose detached commits are on no branch`, (t) => {
    const root = fixture(t);
    const target = createWorktree({ root, slug: "detached" }).path;
    git(target, ["checkout", "--detach"]);
    git(target, ["commit", "--allow-empty", "-m", "only here"]);
    if (missing) fs.rmSync(target, { recursive: true });
    const report = cleanWorktrees({ root, now: Date.now() + 3 * DAY });
    assert.deepEqual(report.removed, []);
    assert.ok(registered(root, target));
    assert.match(report.kept.at(-1).reason, /detached/);
  });
}

test("cleanup removes an idle detached worktree whose commit a branch holds", (t) => {
  const root = fixture(t);
  const target = createWorktree({ root, slug: "detached" }).path;
  git(target, ["checkout", "--detach"]);
  assert.equal(listWorktrees(root).at(-1).detached, true);
  const report = cleanWorktrees({ root, now: Date.now() + 3 * DAY });
  assert.deepEqual(
    report.removed.map((entry) => entry.path),
    [target],
  );
});

test("a claim does not need write access beside a linked checkout", (t) => {
  const root = fixture(t);
  const target = createWorktree({ root, slug: "boxed" }).path;
  const lock = path.join(path.dirname(target), ".boxed.electrify-lock");
  const mkdir = fs.mkdirSync;
  // A workspace sandbox denies creating anything next to the checkout.
  t.mock.method(fs, "mkdirSync", (directory, options) => {
    if (directory === lock)
      throw Object.assign(new Error("denied"), { code: "EPERM" });
    return mkdir(directory, options);
  });
  claimTask(target, "boxed-task");
  assert.ok(hasDevelopmentLease(target));
  releaseTask(target, "boxed-task");
  mkdir(lock);
  assert.throws(
    () => claimTask(target, "boxed-task"),
    /claim or cleanup in progress/,
  );
});

test("createWorktree refuses a base it would ignore for an existing branch", (t) => {
  const root = fixture(t);
  git(root, ["branch", "old"]);
  assert.throws(
    () => createWorktree({ root, slug: "old", base: "HEAD" }),
    /already exists/,
  );
  assert.equal(listWorktrees(root).length, 1);
  const result = spawnSync(process.execPath, [TASK_CLI, "worktree", "old"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /on existing branch old\./);
});

test("parseWorktreeArgs refuses arguments that --list and --clean would ignore", () => {
  for (const args of [
    ["name", "--clean"],
    ["--list", "name"],
    ["--list", "--clean"],
    ["--clean", "--branch", "topic"],
    ["--clean", "--base", "HEAD"],
  ])
    assert.throws(
      () => parseWorktreeArgs(args),
      /--list|--clean/,
      args.join(" "),
    );
});

test("one worktree that cannot be inspected does not stop other removals", (t) => {
  const root = fixture(t);
  const broken = createWorktree({ root, slug: "broken" }).path;
  const idle = createWorktree({ root, slug: "idle" }).path;
  const readdir = fs.readdirSync;
  t.mock.method(fs, "readdirSync", (directory, options) => {
    if (directory === broken)
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    return readdir(directory, options);
  });
  const report = cleanWorktrees({ root, now: Date.now() + 3 * DAY });
  assert.deepEqual(
    report.removed.map((entry) => entry.path),
    [idle],
  );
  assert.deepEqual(
    report.failed.map((entry) => entry.path),
    [broken],
  );
  assert.ok(registered(root, broken));
});

test("cleanup keeps a late file hidden by git configuration and reports it", (t) => {
  const root = fixture(t);
  git(root, ["config", "status.showUntrackedFiles", "no"]);
  const target = createWorktree({ root, slug: "late" }).path;
  const idle = createWorktree({ root, slug: "idle" }).path;
  const source = path.join(target, "draft.js");
  const preload = path.join(root, "late-write.cjs");
  // Write the file after every inspection, just before Git removes the checkout.
  fs.writeFileSync(
    preload,
    `
    const future = Date.now() + ${3 * DAY};
    Date.now = () => future;
    const cp=require("node:child_process");
    const spawn=cp.spawnSync;
    cp.spawnSync=(command,args,options)=>{
      if (command==="git" && args.includes("remove") && args.at(-1).endsWith("late"))
        require("node:fs").writeFileSync(${JSON.stringify(source)},"draft");
      return spawn(command,args,options);
    };
  `,
  );
  const result = spawnSync(
    process.execPath,
    ["--require", preload, TASK_CLI, "worktree", "--clean"],
    { cwd: root, encoding: "utf8" },
  );
  assert.ok(fs.existsSync(source), "the late file was deleted");
  assert.ok(registered(root, target));
  assert.ok(!registered(root, idle));
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Could not clean .*late/);
  assert.equal(JSON.parse(result.stdout.slice("JSON:".length)).failed, 1);
});

test("cleanup refuses to treat a subdirectory as the checkout root", (t) => {
  const root = fixture(t);
  const inner = path.join(root, ".claude");
  const target = path.join(inner, "worktrees", "session");
  git(root, ["worktree", "add", "-b", "session", target]);
  assert.throws(
    () => cleanWorktrees({ root: inner, now: Date.now() + 3 * DAY }),
    /not a git checkout/,
  );
  assert.ok(fs.existsSync(target));
});

for (const phase of ["prepare", "publish"]) {
  test(`sandbox claim cannot lose or recreate its checkout during ${phase}`, (t) => {
    const root = fixture(t);
    const target = createWorktree({ root, slug: "sandbox" }).path;
    const lock = path.join(path.dirname(target), ".sandbox.electrify-lock");
    const mkdir = fs.mkdirSync,
      rename = fs.renameSync;
    let paused = false;
    function race() {
      paused = true;
      const report = cleanWorktrees({ root, now: Date.now() + 3 * DAY });
      assert.deepEqual(report.failed, []);
    }
    t.mock.method(fs, "mkdirSync", (dir, options) => {
      if (!paused && dir === lock)
        throw Object.assign(new Error("denied"), { code: "EPERM" });
      if (!paused && phase === "prepare" && dir.startsWith(target + path.sep))
        race();
      return mkdir(dir, options);
    });
    t.mock.method(fs, "renameSync", (from, to) => {
      if (
        phase === "publish" &&
        to === path.join(target, ".tmp", "development-task")
      )
        race();
      return rename(from, to);
    });
    let owner;
    try {
      owner = claimTask(target, "sandbox");
    } catch (error) {
      assert.equal(error.code, "ENOENT");
    }
    assert.ok(paused);
    if (phase === "publish") assert.equal(owner?.task, "sandbox");
    assert.equal(registered(root, target), Boolean(owner));
    assert.equal(fs.existsSync(target), Boolean(owner));
    if (owner) {
      assert.ok(fs.existsSync(path.join(target, ".git")));
      assert.ok(hasDevelopmentLease(target));
    }
  });
}

for (const operation of ["clean", "create"]) {
  test(`${operation} rejects a redirected worktrees directory`, (t) => {
    const root = fixture(t);
    const foreign = path.join(physical(root), "outside", "foreign");
    git(root, ["worktree", "add", "-b", "foreign", foreign]);
    const marker = writeInstalled(foreign, "keep");
    fs.symlinkSync(path.dirname(foreign), worktreesRoot(root), "junction");
    assert.throws(
      () =>
        operation === "clean"
          ? cleanWorktrees({ root, now: Date.now() + 3 * DAY })
          : createWorktree({ root, slug: "new" }),
      /worktrees/,
    );
    assert.ok(registered(root, foreign));
    assert.equal(fs.readFileSync(marker, "utf8"), "module\n");
    assert.ok(!fs.existsSync(path.join(path.dirname(foreign), "new")));
  });
}

function beforeLock(t, target, action) {
  const mkdir = fs.mkdirSync;
  const lock = path.join(
    path.dirname(target),
    "." + path.basename(target) + ".electrify-lock",
  );
  let called = false;
  t.mock.method(fs, "mkdirSync", (dir, options) => {
    if (dir === lock && !called) {
      called = true;
      action();
    }
    return mkdir(dir, options);
  });
  t.after(() => assert.ok(called));
}

test("cleanup refreshes nested registrations before removing a parent", (t) => {
  const root = fixture(t);
  const parent = createWorktree({ root, slug: "outer" }).path;
  let child;
  beforeLock(t, parent, () => {
    child = createWorktree({ root: parent, slug: "inner" }).path;
    claimTask(child, "child-owner");
    fs.writeFileSync(path.join(child, "tracked.txt"), "draft");
  });
  const report = cleanWorktrees({ root, now: Date.now() + 3 * DAY });
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.removed, []);
  assert.ok(
    registered(root, parent) &&
      registered(root, child) &&
      hasDevelopmentLease(child),
  );
  assert.equal(
    fs.readFileSync(path.join(child, "tracked.txt"), "utf8"),
    "draft",
  );
});

for (const lock of ["parent", "target"]) {
  test(`nested creation respects the ${lock} cleanup lock`, (t) => {
    const root = fixture(t);
    const parent = createWorktree({ root, slug: "outer" }).path;
    const target = path.join(worktreesRoot(parent), "inner");
    const locked = lock === "parent" ? parent : target;
    fs.mkdirSync(
      path.join(
        path.dirname(locked),
        "." + path.basename(locked) + ".electrify-lock",
      ),
      { recursive: true },
    );
    assert.throws(
      () => createWorktree({ root: parent, slug: "inner" }),
      /in progress/,
    );
    assert.ok(!registered(root, target));
  });
}

for (const change of ["replacement", "install", "claimed install"]) {
  test(`cleanup preserves a fresh ${change} at lock acquisition`, (t) => {
    const root = fixture(t);
    const target = createWorktree({ root, slug: "idle" }).path;
    ageDirectory(target, Date.now() - 3 * DAY);
    let marker;
    beforeLock(t, target, () => {
      if (change === "replacement") {
        assert.equal(cleanWorktrees({ root }).removed.length, 1);
        createWorktree({ root, slug: "idle" });
      }
      if (change === "claimed install") claimTask(target, "installer");
      marker = writeInstalled(target, "fresh");
    });
    const report = cleanWorktrees({ root });
    assert.deepEqual(report.failed, []);
    assert.deepEqual(report.removed, []);
    assert.ok(registered(root, target));
    assert.equal(fs.readFileSync(marker, "utf8"), "module\n");
    if (change === "claimed install") assert.ok(hasDevelopmentLease(target));
  });
}

test("an unreadable registration protects its parent without blocking siblings", (t) => {
  const root = fixture(t);
  const parent = createWorktree({ root, slug: "outer" }).path;
  const child = createWorktree({ root: parent, slug: "inner" }).path;
  const idle = createWorktree({ root, slug: "idle" }).path;
  const real = fs.realpathSync;
  t.mock.method(fs, "realpathSync", (dir, ...args) => {
    if (dir === child)
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    return real(dir, ...args);
  });
  const report = cleanWorktrees({ root, now: Date.now() + 3 * DAY });
  assert.deepEqual(
    report.failed.map((entry) => entry.path),
    [child],
  );
  assert.deepEqual(
    report.removed.map((entry) => entry.path),
    [idle],
  );
  assert.ok(fs.existsSync(path.join(child, ".git")));
});
