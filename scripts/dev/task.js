const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { readOwner, removeOwner, queueStatus } = require("./coordination");
const {
  CLAIM_PREFIX,
  checkoutIdentity,
  cleanWorktrees,
  createWorktree,
  listWorktrees,
  withWorktreeLock,
} = require("./worktrees");

function taskId(env = process.env) {
  return env.ELECTRIFY_TASK_ID || env.CODEX_THREAD_ID;
}

function claimTask(root = process.cwd(), id = taskId()) {
  const directory = path.join(root, ".tmp", "development-task");
  const current = readOwner(directory);
  if (!id) {
    if (current)
      throw new Error(
        `Checkout reserved by task ${current.task}. Use its ELECTRIFY_TASK_ID or another worktree.`,
      );
    return null;
  }
  if (current?.task === id) return current;
  // Main checkouts cannot be removed by worktree cleanup and may have a
  // read-only parent. A linked checkout has a .git file instead.
  const metadata = fs.statSync(path.join(root, ".git"), {
    throwIfNoEntry: false,
  });
  if (metadata?.isDirectory()) return publishClaim(root, id, directory);
  const original = checkoutIdentity(root);
  const validateCheckout = () => {
    if (
      !original ||
      checkoutIdentity(root) !== original ||
      (metadata && !fs.statSync(path.join(root, ".git")).isFile())
    )
      throw new Error("Checkout changed during claim");
  };
  const publish = () => {
    validateCheckout();
    return publishClaim(root, id, directory);
  };
  const busy = (lock) => {
    throw new Error(
      "Checkout claim or cleanup in progress at " +
        lock +
        ". Retry when it finishes.",
    );
  };
  return withWorktreeLock(root, publish, busy, (lock) =>
    publishClaim(root, id, directory, () => {
      // Intent is visible before checking for a cleaner. Never interpret a
      // permission error as absence, or publish in a replacement checkout.
      if (fs.lstatSync(lock, { throwIfNoEntry: false })) busy(lock);
      validateCheckout();
    }),
  );
}

function publishClaim(root, id, directory, validate) {
  const token = createHash("sha256").update(id).digest("hex");
  const owner = {
    token,
    task: id,
    cwd: root,
    startedAt: new Date().toISOString(),
  };
  const prepared = path.join(root, ".tmp", CLAIM_PREFIX + randomUUID());
  try {
    fs.mkdirSync(path.dirname(prepared));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  fs.mkdirSync(prepared);
  try {
    validate?.();
    fs.writeFileSync(
      path.join(prepared, `${token}.json`),
      JSON.stringify(owner),
    );
    fs.renameSync(prepared, directory);
    return owner;
  } catch (error) {
    if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code)) throw error;
    const claimed = readOwner(directory);
    if (claimed?.task === id) return claimed;
    throw new Error(
      `Checkout reserved by task ${claimed?.task || "another task"}. Use an isolated worktree; do not switch or edit this checkout.`,
    );
  } finally {
    fs.rmSync(prepared, { recursive: true, force: true });
  }
}

function parseWorktreeArgs(args) {
  const options = {
    branch: undefined,
    base: undefined,
    olderThanHours: 48,
    list: false,
    clean: false,
  };
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--list") {
      options.list = true;
    } else if (arg === "--clean") {
      options.clean = true;
    } else if (arg === "--branch" || arg === "--base") {
      const value = args[i + 1];
      if (!value || value.startsWith("-"))
        throw new Error(`--${arg.slice(2)} requires a value.`);
      options[arg.slice(2)] = value;
      i += 1;
    } else if (arg === "--older-than") {
      const hours = Number(args[i + 1]);
      if (!Number.isInteger(hours) || hours <= 0)
        throw new Error("--older-than requires a positive number of hours.");
      options.olderThanHours = hours;
      i += 1;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown worktree option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 1) throw new Error("Pass a single worktree name.");
  if (options.list && options.clean)
    throw new Error("Pass either --list or --clean, not both.");
  if (
    (options.list || options.clean) &&
    (positional.length || options.branch || options.base)
  )
    throw new Error(
      "--list and --clean cover every worktree; they take no name, --branch or --base.",
    );
  return { options, slug: positional[0] || "" };
}

function releaseTask(root = process.cwd(), id = taskId()) {
  const directory = path.join(root, ".tmp", "development-task");
  const current = readOwner(directory);
  if (!current) return;
  if (current.task !== id)
    throw new Error(
      `Only task ${current.task} can release this checkout. Pass that ID explicitly after confirming it is finished.`,
    );
  removeOwner(directory, current.token);
}

if (require.main === module) {
  try {
    const [action = "status", id = taskId()] = process.argv.slice(2);
    if (action === "claim") {
      if (!id) throw new Error("Pass a task ID or set ELECTRIFY_TASK_ID");
      console.error(
        `Checkout reserved for ${claimTask(process.cwd(), id).task}`,
      );
    } else if (action === "release") releaseTask(process.cwd(), id);
    else if (action === "queue")
      process.stdout.write(`${JSON.stringify(queueStatus(), null, 2)}\n`);
    else if (action === "status")
      console.error(
        readOwner(path.resolve(".tmp/development-task")) ||
          "Checkout is unclaimed",
      );
    else if (action === "worktree") {
      const { options, slug } = parseWorktreeArgs(process.argv.slice(3));
      const root = process.cwd();
      if (options.list) {
        const entries = listWorktrees(root);
        process.stdout.write(
          `${entries
            .map(
              (entry) =>
                `${entry.path}${entry.branch ? ` [${entry.branch}]` : " (detached)"}`,
            )
            .join("\n")}\n`,
        );
      } else if (options.clean) {
        const report = cleanWorktrees({
          root,
          olderThanHours: options.olderThanHours,
          now: Date.now(),
        });
        for (const { path: keptPath, reason } of report.kept)
          console.error(`Kept ${keptPath} (${reason}).`);
        for (const { path: removedPath, branch, pruned } of report.removed)
          console.error(
            `Removed ${removedPath}${branch ? ` (${branch})` : ""}${pruned ? " (pruned)" : ""}`,
          );
        for (const { path: failedPath, reason } of report.failed)
          console.error(`Could not clean ${failedPath}: ${reason}`);
        if (report.failed.length) process.exitCode = 1;
        process.stdout.write(
          `JSON:${JSON.stringify({
            removed: report.removed.length,
            kept: report.kept.length,
            failed: report.failed.length,
            olderThanHours: report.olderThanHours,
          })}\n`,
        );
      } else {
        if (!slug)
          throw new Error(
            "Pass a worktree name to create: npm run task -- worktree <slug>",
          );
        const created = createWorktree({
          root,
          slug,
          branch: options.branch,
          base: options.base,
        });
        console.error(
          created.base
            ? `Created worktree ${created.path} on new branch ${created.branch} from ${created.base}.`
            : `Created worktree ${created.path} on existing branch ${created.branch}.`,
        );
        const claimId = taskId();
        if (claimId) claimTask(created.path, claimId);
      }
    } else
      throw new Error(
        "Usage: npm run task -- [claim|release|status|queue|worktree] [task-id]",
      );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  taskId,
  claimTask,
  releaseTask,
  parseWorktreeArgs,
};
