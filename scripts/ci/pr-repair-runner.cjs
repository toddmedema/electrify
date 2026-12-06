// Installed outside the checkout by the default-branch dispatcher.
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");

const runPattern = /^repair-validation-[A-Za-z0-9]{6}$/;
const shaPattern = /^[a-f0-9]{40}$/;
const deadlineMs = 75 * 60_000;

function processIdentity(pid) {
  if (!Number.isSafeInteger(pid) || pid < 2) return;
  if (process.platform === "linux") {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (!["Z", "X"].includes(fields[0])) return fields[19];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  } else {
    // The hosted worker runs on Linux. Keep the CLI usable in local POSIX fixtures.
    try {
      process.kill(pid, 0);
      return "alive";
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
}

function publish(directory, result) {
  const temporary = path.join(directory, "result.tmp");
  fs.writeFileSync(temporary, JSON.stringify(result));
  fs.renameSync(temporary, path.join(directory, "result.json"));
}

function logTail(log, bytes = 3_000) {
  const file = fs.openSync(log, "r");
  try {
    const size = fs.fstatSync(file).size;
    const buffer = Buffer.alloc(Math.min(size, bytes));
    fs.readSync(file, buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString("utf8").trim();
  } finally {
    fs.closeSync(file);
  }
}

async function start(root, self, args) {
  const base = args[0] === "--base" && args[1];
  if (!base || !shaPattern.test(base) || args.slice(2).includes("--base"))
    throw new Error(
      "Supply the full PR base SHA as the first --base argument.",
    );
  const head = spawnSync("git", ["rev-parse", "--verify", "HEAD"], {
    encoding: "utf8",
  }).stdout?.trim();
  if (!shaPattern.test(head)) throw new Error("Cannot read candidate HEAD.");

  const directory = fs.mkdtempSync(path.join(root, "repair-validation-"));
  const run = path.basename(directory);
  const log = fs.openSync(path.join(directory, "validation.log"), "wx");
  try {
    const tini = spawnSync("which", ["tini"], {
      encoding: "utf8",
    }).stdout?.trim();
    const workerArgs = [self, "worker", run, head, ...args];
    const worker = spawn(
      tini || process.execPath,
      tini ? ["-s", "--", process.execPath, ...workerArgs] : workerArgs,
      {
        detached: true,
        stdio: ["ignore", log, log],
      },
    );
    await new Promise((resolve, reject) => {
      worker.once("spawn", resolve);
      worker.once("error", reject);
    });
    fs.writeFileSync(
      path.join(directory, "worker.json"),
      JSON.stringify({
        pid: worker.pid,
        identity: processIdentity(worker.pid),
        deadline: Date.now() + deadlineMs + 15_000,
      }),
    );
    worker.unref();
  } finally {
    fs.closeSync(log);
  }
  return { run, status: "running", head, base };
}

function hasValidationLease(pid) {
  try {
    // Hosted sessions get the default branch's coordination reader beside this
    // worker. A failed candidate can have a broken coordination implementation.
    const { queueStatus } =
      __dirname === "/workspace"
        ? require("./pr-repair-coordination.cjs")
        : require("../dev/coordination");
    const checkout = fs.realpathSync(process.cwd());
    return queueStatus().holders.some(
      (owner) => owner.pid === pid && fs.realpathSync(owner.cwd) === checkout,
    );
  } catch {
    // Unreadable lease data must preserve the original failure and block retry.
    return true;
  }
}

async function stopOrphan(directory) {
  let supervisor;
  try {
    supervisor = JSON.parse(
      fs.readFileSync(path.join(directory, "supervisor.json"), "utf8"),
    );
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }

  const { pid, identity } = supervisor;
  const alive = () => !!identity && processIdentity(pid) === identity;
  if (alive()) {
    try {
      // The repository's supervisor stops and reaps the whole test group.
      process.kill(pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
    const until = Date.now() + 12_000;
    while (alive()) {
      if (Date.now() >= until) return false;
      await wait(100);
    }
  }
  // A dead supervisor may have left a detached test group in its lease.
  return !hasValidationLease(pid);
}

async function result(directory, run, waitMs) {
  if (!fs.existsSync(path.join(directory, "validation.log")))
    throw new Error("Unknown repair validation run.");
  const { pid, identity, deadline } = JSON.parse(
    fs.readFileSync(path.join(directory, "worker.json"), "utf8"),
  );
  if (!Number.isSafeInteger(deadline))
    throw new Error("Invalid repair validation deadline.");
  const until = Date.now() + waitMs;
  const resultPath = path.join(directory, "result.json");
  for (;;) {
    try {
      return JSON.parse(fs.readFileSync(resultPath, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (
      Date.now() >= deadline ||
      !identity ||
      processIdentity(pid) !== identity
    ) {
      if (fs.existsSync(resultPath)) continue;
      const timedOut = Date.now() >= deadline;
      const stopped = await stopOrphan(directory);
      return {
        ...(!stopped ? { cleanupPending: true } : {}),
        run,
        status: timedOut ? "timed_out" : "failed",
        detail: timedOut
          ? "Repair validation reached its deadline."
          : "Validation worker stopped before publishing a result.",
        log: path.join(directory, "validation.log"),
      };
    }
    const remaining = until - Date.now();
    if (remaining <= 0) return { run, status: "running" };
    await wait(Math.min(500, remaining));
  }
}

function validate(directory, run, head, args) {
  const log = path.join(directory, "validation.log");
  const base = args[1];
  const started = Date.now();
  let timedOut = false;
  const npm = spawnSync("which", ["npm"], { encoding: "utf8" }).stdout?.trim();
  if (!npm) throw new Error("Cannot locate npm in the hosted toolchain.");
  // Signal the repository supervisor directly so it can stop its entire test group.
  const child = spawn(
    process.execPath,
    [
      "scripts/dev/run.js",
      "repair",
      ...args,
      ...(args.includes("--resume") ? [] : ["--resume"]),
    ],
    {
      env: {
        ...process.env,
        npm_execpath: npm,
        ELECTRIFY_CHECK_WORKERS: process.env.ELECTRIFY_CHECK_WORKERS || "2",
      },
      stdio: "inherit",
    },
  );
  if (child.pid)
    fs.writeFileSync(
      path.join(directory, "supervisor.json"),
      JSON.stringify({
        pid: child.pid,
        identity: processIdentity(child.pid),
      }),
    );
  const timeout = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
  }, deadlineMs);
  function finish(status, detail) {
    clearTimeout(timeout);
    publish(directory, {
      run,
      status,
      head,
      base,
      elapsedSeconds: Math.round((Date.now() - started) / 1000),
      log,
      ...(status === "passed"
        ? {}
        : {
            detail,
            excerpt: logTail(log),
            ...(child.pid && hasValidationLease(child.pid)
              ? { cleanupPending: true }
              : {}),
          }),
    });
  }
  child.once("error", (error) => finish("failed", error.message));
  child.once("exit", (code, signal) => {
    const actual = spawnSync("git", ["rev-parse", "--verify", "HEAD"], {
      encoding: "utf8",
    }).stdout?.trim();
    if (timedOut) finish("timed_out", "Repair validation reached 75 minutes.");
    else if (code !== 0)
      finish("failed", `Validation exited with ${signal || code}.`);
    else if (actual !== head)
      finish("failed", "Candidate changed after validation started.");
    else finish("passed");
  });
}

async function main([command, run, ...args]) {
  const root = path.resolve(".tmp");
  if (command === "start") {
    fs.mkdirSync(root, { recursive: true });
    const status = await start(root, __filename, [run, ...args]);
    process.stdout.write(`${JSON.stringify(status)}\n`);
    return;
  }
  if (!runPattern.test(run)) throw new Error("Use a repair validation run ID.");
  const directory = path.join(root, run);
  if (command === "worker") {
    const [head, ...plan] = args;
    validate(directory, run, head, plan);
  } else if (command === "result" && !args.length) {
    const status = await result(directory, run, 20_000);
    process.stdout.write(`${JSON.stringify(status)}\n`);
  } else {
    throw new Error(
      "Use start --base <SHA> <check:repair flags> or result <run ID>.",
    );
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
