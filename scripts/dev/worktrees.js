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

function canonicalRoot(root) {
  const directory = worktreesRoot(root);
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (stat && (!stat.isDirectory() || fs.realpathSync(directory) !== directory))
    throw new Error(`Refusing redirected worktrees directory: ${directory}`);
  return directory;
}

function checkoutIdentity(directory) {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false, bigint: true });
  return stat && [stat.dev, stat.ino, stat.birthtimeNs].join("/");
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
        head: null,
        branch: null,
        detached: false,
        locked: false,
        prunable: false,
      };
    } else if (!current) {
      continue;
    } else if (key === "HEAD") {
      current.head = value;
    } else if (key === "branch") {
      current.branch = value ? value.replace(/^refs\/heads\//, "") : "";
    } else if (key === "detached") {
      current.detached = true;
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
// A sandboxed task may be unable to create anything beside its checkout, so a claim
// uses its prepared lease as an intent marker before checking the sibling again.
function withWorktreeLock(directory, action, busy, unlockable) {
  const target = physicalPath(directory);
  const lock = path.join(
    path.dirname(target),
    "." + path.basename(target) + ".electrify-lock",
  );
  try {
    fs.mkdirSync(lock);
  } catch (error) {
    if (error.code === "EEXIST" || fs.existsSync(lock)) return busy(lock);
    if (unlockable && ["EACCES", "EPERM", "EROFS"].includes(error.code))
      return unlockable(lock);
    throw error;
  }
  try {
    return action();
  } finally {
    fs.rmdirSync(lock);
  }
}

const CLAIM_PREFIX = "task-";

// Check intent before the lease. A sandboxed claimant atomically renames
// its staging directory to development-task, so one or the other is visible
// once it has observed that the sibling lock was absent.
function claimInProgress(directory) {
  try {
    return fs
      .readdirSync(path.join(directory, ".tmp"))
      .some(
        (name) =>
          name.startsWith(CLAIM_PREFIX) &&
          /^[0-9a-f-]{36}$/.test(name.slice(CLAIM_PREFIX.length)),
      );
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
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
  return (
    git(directory, ["status", "--porcelain", "--untracked-files=all"]) !== ""
  );
}

// Removing a worktree drops its HEAD, so detached commits that no branch, tag or
// remote-tracking ref holds would be left for garbage collection.
function hasUnreferencedHead(root, entry) {
  return (
    entry.detached &&
    git(root, [
      "for-each-ref",
      "--count=1",
      "--contains",
      entry.head,
      "refs/heads",
      "refs/tags",
      "refs/remotes",
    ]) === ""
  );
}

function createWorktree(options = {}) {
  const root = physicalPath(options.root || process.cwd());
  const checkout = checkoutIdentity(root);
  const metadata = fs.statSync(path.join(root, ".git"), {
    throwIfNoEntry: false,
  });
  if (!metadata) throw new Error(`${root} is not a git checkout.`);
  const slug = slugify(options.slug);
  const branch = options.branch || slug;
  const target = path.resolve(canonicalRoot(root), slug);
  if (fs.existsSync(target))
    throw new Error(
      `${target} already exists. Choose another name or remove it first.`,
    );
  const reuse = branchExists(root, branch);
  if (reuse && options.base)
    throw new Error(
      `Branch ${branch} already exists, so --base ${options.base} would be ignored. Drop --base to check it out, or choose another --branch.`,
    );
  const base = reuse ? null : options.base || "HEAD";
  const busy = (lock) => {
    throw new Error("Checkout claim or cleanup in progress at " + lock);
  };
  const create = () => {
    if (
      checkoutIdentity(root) !== checkout ||
      !fs.existsSync(path.join(root, ".git"))
    )
      throw new Error("Checkout changed during creation");
    const directory = canonicalRoot(root);
    try {
      fs.mkdirSync(directory);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    canonicalRoot(root);
    return withWorktreeLock(
      target,
      () => {
        canonicalRoot(root);
        if (fs.lstatSync(target, { throwIfNoEntry: false }))
          throw new Error(`${target} already exists.`);
        git(
          root,
          reuse
            ? ["worktree", "add", target, branch]
            : ["worktree", "add", "-b", branch, target, base],
        );
        return { root, path: target, branch, base, slug };
      },
      busy,
    );
  };
  // The main checkout cannot be removed. For a linked parent hold its
  // cleanup lock until Git has registered the new child.
  return metadata.isDirectory()
    ? create()
    : withWorktreeLock(root, create, busy);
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

// Remove canonical worktrees that are provably idle: no claim lease, no uncommitted changes, no
// commits that only its detached HEAD holds, and nothing touched in the last `olderThanHours`.
// Registered worktrees outside the canonical root and the main checkout are always kept.
// Branches are never deleted.
function cleanWorktrees(options = {}) {
  const { olderThanHours = 48, now = Date.now() } = options;
  const root = physicalPath(options.root || process.cwd());
  // From a subdirectory, another tool's `worktrees/` would pass for the canonical root.
  if (!fs.existsSync(path.join(root, ".git")))
    throw new Error(`${root} is not a git checkout.`);
  const canonical = canonicalRoot(root);
  const cutoff = now - olderThanHours * 3600 * 1000;
  const removed = [];
  const kept = [];
  const failed = [];
  // Git can remove ignored nested checkouts along with their parent. Protect
  // ancestors for this entire pass, regardless of the order Git lists them.
  const unreadable = new Set();
  function snapshot() {
    return listWorktrees(root).map((entry) => {
      try {
        const target = physicalPath(entry.path);
        return { ...entry, target, identity: checkoutIdentity(target) };
      } catch (error) {
        if (!unreadable.has(entry.path))
          failed.push({ path: entry.path, reason: error.message });
        unreadable.add(entry.path);
        // Keep lexical ancestry and the closest resolvable prefix even when
        // the registration is reached through an alias.
        let prefix = path.dirname(entry.path);
        while (path.dirname(prefix) !== prefix) {
          try {
            return {
              ...entry,
              target: path.resolve(entry.path),
              prefix: fs.realpathSync(prefix),
            };
          } catch {
            prefix = path.dirname(prefix);
          }
        }
        return { ...entry, target: path.resolve(entry.path) };
      }
    });
  }
  function hasChild(entries, target) {
    return entries.some(
      (other) =>
        containsPath(target, other.target) ||
        containsPath(target, other.path) ||
        (other.prefix &&
          (other.prefix === target || containsPath(target, other.prefix))),
    );
  }
  const entries = snapshot();
  const clean = (entry) => {
    if (unreadable.has(entry.path)) return;
    const { target } = entry;
    const keep = (reason) => kept.push({ path: target, reason });
    if (target === root) return keep("main checkout");
    if (!containsPath(canonical, target))
      return keep("not under the canonical worktrees root");
    if (entry.locked) return keep("locked by Git");
    if (hasChild(entries, target))
      return keep("contains a registered worktree");
    const present = Boolean(entry.identity);
    if (present && !fs.existsSync(path.join(target, ".git")))
      return keep("existing directory without .git");
    if (!present && !fs.existsSync(path.dirname(target)))
      return keep("cannot lock a missing parent directory");
    if (present) {
      if (hasDevelopmentLease(target))
        return keep("reserved by a development task");
      if (hasUncommittedChanges(target)) return keep("uncommitted changes");
    }
    withWorktreeLock(
      target,
      () => {
        canonicalRoot(root);
        const fresh = snapshot();
        const latest = fresh.find((other) => other.path === entry.path);
        if (unreadable.has(entry.path)) return;
        if (
          !latest ||
          latest.target !== target ||
          latest.identity !== entry.identity ||
          latest.branch !== entry.branch ||
          latest.head !== entry.head
        )
          return keep("checkout changed during cleanup");
        if (latest.locked) return keep("locked by Git");
        if (hasChild(fresh, target))
          return keep("contains a registered worktree");
        if (present && !fs.existsSync(path.join(target, ".git")))
          return keep("existing directory without .git");
        if (claimInProgress(target)) return keep("claim in progress");
        if (hasDevelopmentLease(target))
          return keep("reserved by a development task");
        if (present && lastTouchedAt(target) >= cutoff)
          return keep(`touched in the last ${olderThanHours} hours`);
        if (present && hasUncommittedChanges(target))
          return keep("uncommitted changes");
        if (hasUnreferencedHead(root, latest))
          return keep("detached HEAD has commits on no branch or tag");
        // A repository-wide prune would also forget unrelated checkouts. Git's own
        // dirty check honors status.showUntrackedFiles, so override it in case a
        // file appeared after ours.
        git(root, [
          "-c",
          "status.showUntrackedFiles=normal",
          "worktree",
          "remove",
          entry.path,
        ]);
        if (
          !present &&
          listWorktrees(root).some((other) => other.path === entry.path)
        )
          return keep("still registered");
        removed.push({
          path: target,
          branch: entry.branch,
          ...(!present ? { pruned: true } : {}),
        });
      },
      (lock) => keep("claim or cleanup in progress at " + lock),
    );
  };
  // One unreadable or unremovable checkout must not hide what was already removed.
  for (const entry of entries) {
    try {
      clean(entry);
    } catch (error) {
      failed.push({ path: entry.target, reason: error.message });
    }
  }
  return { root, canonical, removed, kept, failed, olderThanHours };
}

module.exports = {
  CLAIM_PREFIX,
  checkoutIdentity,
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
