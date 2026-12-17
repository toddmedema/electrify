// Canonical home for isolated agent checkouts: <checkout>/worktrees, git-ignored by the
// repository's `/worktrees/` entry. Worktrees under this root inherit the checkout's workspace
// access, so agents never need a new folder permission for a sibling or home directory. These
// helpers own the layout, activity, and cleanup rules so each tool does not invent a private
// directory and leave stale checkouts behind.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function git(root, args) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `git ${args.join(" ")} failed: ${(result.stderr || "").trim()}`,
    );
  return (result.stdout || "").trim();
}

function worktreesRoot(root) {
  return path.join(root, "worktrees");
}

// Git and the OS disagree about symlinked parents (for example /var -> /private/var on macOS).
// Compare and register worktrees through one physical path so a logical caller path can never
// disguise the main checkout or a foreign worktree as canonical.
function physicalPath(target) {
  try {
    return fs.realpathSync(target);
  } catch (error) {
    if (error.code === "ENOENT") return path.resolve(target);
    throw error;
  }
}

function slugify(value) {
  const slug = String(value || "").trim();
  if (
    !/^[A-Za-z0-9._-]+$/.test(slug) ||
    slug.startsWith(".") ||
    slug.includes("..")
  )
    throw new Error(
      `"${value}" is not a valid worktree name; use letters, numbers, dots, dashes, and underscores.`,
    );
  return slug;
}

function branchExists(root, branch) {
  const { status } = spawnSync(
    "git",
    ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
    { cwd: root, windowsHide: true },
  );
  if (status !== 0 && status !== 1)
    throw new Error(`Could not inspect branches of ${root}`);
  return status === 0;
}

function listWorktrees(root) {
  const output = git(root, ["worktree", "list", "--porcelain"]);
  const entries = [];
  let current = null;
  const flush = () => {
    if (current) entries.push(current);
    current = null;
  };
  for (const line of output.split("\n")) {
    if (!line) {
      flush();
      continue;
    }
    const space = line.indexOf(" ");
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? "" : line.slice(space + 1);
    if (key === "worktree") {
      flush();
      current = {
        path: value,
        branch: null,
        detached: false,
        locked: false,
        prunable: false,
      };
    } else if (!current) {
      continue;
    } else if (key === "branch") {
      current.branch = value ? value.replace(/^refs\/heads\//, "") : "";
    } else if (key === "detached") {
      current.detached = value === "true";
    } else if (key === "locked") {
      current.locked = true;
    } else if (key === "prunable") {
      current.prunable = true;
    }
  }
  flush();
  return entries;
}

// "Touched" means any entry under the worktree carries a recent mtime, installed dependencies
// included: a fresh install is evidence that a task was here, even when no source file changed.
// Deletions count too, because removing an entry updates its parent directory's mtime.
function lastTouchedAt(directory) {
  let latest = fs.lstatSync(directory).mtimeMs;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const touched = lastTouchedAt(full);
      if (touched > latest) latest = touched;
    } else {
      const touched = fs.lstatSync(full).mtimeMs;
      if (touched > latest) latest = touched;
    }
  }
  return latest;
}

// Keep the short-lived lock outside the checkout: Git deletes ignored files
// during removal. Both operations must hold it until their last filesystem change.
function withWorktreeLock(directory, action, busy) {
  const target = physicalPath(directory);
  const lock = path.join(
    path.dirname(target),
    "." + path.basename(target) + ".electrify-lock",
  );
  try {
    fs.mkdirSync(lock);
  } catch (error) {
    if (error.code === "EEXIST") return busy(lock);
    throw error;
  }
  try {
    return action();
  } finally {
    fs.rmdirSync(lock);
  }
}

function hasDevelopmentLease(directory) {
  try {
    return fs
      .statSync(path.join(directory, ".tmp", "development-task"))
      .isDirectory();
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

function hasUncommittedChanges(directory) {
  const { status, stdout } = spawnSync(
    "git",
    ["status", "--porcelain", "--untracked-files=all"],
    {
      cwd: directory,
      encoding: "utf8",
      windowsHide: true,
    },
  );
  if (status !== 0)
    throw new Error(
      `Could not inspect changes in ${directory}: ${(stdout || "").trim()}`,
    );
  return (stdout || "").trim() !== "";
}

function createWorktree(options = {}) {
  const root = physicalPath(options.root || process.cwd());
  if (!fs.existsSync(path.join(root, ".git")))
    throw new Error(`${root} is not a git checkout.`);
  const slug = slugify(options.slug);
  const branch = options.branch || slug;
  const base = options.base || "HEAD";
  const target = path.resolve(worktreesRoot(root), slug);
  if (fs.existsSync(target))
    throw new Error(
      `${target} already exists. Choose another name or remove it first.`,
    );
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!branchExists(root, branch))
    git(root, ["worktree", "add", "-b", branch, target, base]);
  else git(root, ["worktree", "add", target, branch]);
  return { root, path: target, branch, base, slug };
}

function containsPath(parent, child) {
  const relative = path.relative(parent, child);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative)
  );
}

// Remove canonical worktrees that are provably idle: no claim lease, no uncommitted changes, and
// nothing touched in the last `olderThanHours`. Registered worktrees outside the canonical root
// and the main checkout are always kept. Branches are never deleted.
function cleanWorktrees(options = {}) {
  const { olderThanHours = 48, now = Date.now() } = options;
  const root = physicalPath(options.root || process.cwd());
  const canonical = physicalPath(worktreesRoot(root));
  const cutoff = now - olderThanHours * 3600 * 1000;
  const removed = [];
  const kept = [];
  // Git can remove ignored nested checkouts along with their parent. Protect
  // ancestors for this entire pass, regardless of the order Git lists them.
  const entries = listWorktrees(root).map((entry) => ({
    ...entry,
    target: physicalPath(entry.path),
  }));
  for (const entry of entries) {
    const { target } = entry;
    if (target === root) {
      kept.push({ path: target, reason: "main checkout" });
      continue;
    }
    if (!containsPath(canonical, target)) {
      kept.push({
        path: target,
        reason: "not under the canonical worktrees root",
      });
      continue;
    }
    if (entry.locked) {
      kept.push({ path: target, reason: "locked by Git" });
      continue;
    }
    if (entries.some((other) => containsPath(target, other.target))) {
      kept.push({ path: target, reason: "contains a registered worktree" });
      continue;
    }
    const present = fs.existsSync(target);
    if (present && !fs.existsSync(path.join(target, ".git"))) {
      kept.push({ path: target, reason: "existing directory without .git" });
      continue;
    }
    if (!present && !fs.existsSync(path.dirname(target))) {
      kept.push({
        path: target,
        reason: "cannot lock a missing parent directory",
      });
      continue;
    }
    if (present) {
      if (hasDevelopmentLease(target)) {
        kept.push({ path: target, reason: "reserved by a development task" });
        continue;
      }
      if (hasUncommittedChanges(target)) {
        kept.push({ path: target, reason: "uncommitted changes" });
        continue;
      }
      const touched = lastTouchedAt(target);
      if (touched >= cutoff) {
        kept.push({
          path: target,
          reason: `touched in the last ${olderThanHours} hours`,
        });
        continue;
      }
    }
    withWorktreeLock(
      target,
      () => {
        if (present !== fs.existsSync(target)) {
          kept.push({
            path: target,
            reason: "checkout changed during cleanup",
          });
          return;
        }
        if (hasDevelopmentLease(target)) {
          kept.push({ path: target, reason: "reserved by a development task" });
          return;
        }
        // A repository-wide prune would also forget unrelated checkouts.
        git(root, ["worktree", "remove", entry.path]);
        if (
          !present &&
          listWorktrees(root).some((other) => other.path === entry.path)
        ) {
          kept.push({ path: target, reason: "still registered" });
          return;
        }
        removed.push({
          path: target,
          branch: entry.branch,
          ...(!present ? { pruned: true } : {}),
        });
      },
      (lock) =>
        kept.push({
          path: target,
          reason: "claim or cleanup in progress at " + lock,
        }),
    );
  }
  return { root, canonical, removed, kept, olderThanHours };
}

module.exports = {
  branchExists,
  cleanWorktrees,
  createWorktree,
  hasDevelopmentLease,
  hasUncommittedChanges,
  lastTouchedAt,
  listWorktrees,
  worktreesRoot,
  withWorktreeLock,
};
