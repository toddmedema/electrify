// Installed outside the checkout by the default-branch dispatcher.
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");

const runPattern = /^repair-validation-[A-Za-z0-9]{6}$/;
const shaPattern = /^[a-f0-9]{40}$/;
const deadlineMs = 75 * 60_000;
const validationOwner = "ELECTRIFY_REPAIR_VALIDATION_OWNER";

function processIdentity(pid) {
  if (!Number.isSafeInteger(pid) || pid < 2) return;
  if (process.platform === "linux") {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (!["Z", "X"].includes(fields[0])) return fields[19];
    } catch (error) {
      if (!["ENOENT", "ESRCH"].includes(error.code)) throw error;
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
  const temporary = path.join(directory, `result-${process.pid}.tmp`);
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
  if (
    !base ||
    !shaPattern.test(base) ||
    args.slice(2).some((arg) => /^--base(?:=|$)/.test(arg))
  )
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

function linuxDescendants(directory) {
  const marker = `${validationOwner}=${directory}`;
  const live = new Map();
  // The repository supervisor and some browser tools create separate groups.
  // Their exec environments carry the run's unique marker across reparenting.
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    try {
      const identity = processIdentity(pid);
      if (!identity) continue;
      const environment = fs.readFileSync(`/proc/${pid}/environ`, "utf8");
      if (environment.split("\0").includes(marker)) live.set(pid, identity);
    } catch (error) {
      if (!["ENOENT", "ESRCH", "EACCES", "EPERM"].includes(error.code))
        throw error;
    }
  }
  return live;
}

function signalProcess(pid, signal) {
  try {
    process.kill(pid, signal);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

async function stopOrphan(directory) {
  try {
    let supervisor = {};
    try {
      supervisor = JSON.parse(
        fs.readFileSync(path.join(directory, "supervisor.json"), "utf8"),
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const { pid, identity, group } = supervisor;
    const remaining = () => {
      if (process.platform === "linux") {
        const live = linuxDescendants(directory);
        if (identity && processIdentity(pid) === identity)
          live.set(pid, identity);
        return [...live].filter(
          ([id, started]) => processIdentity(id) === started,
        );
      }
      const current = processIdentity(pid);
      if (
        group &&
        Number.isSafeInteger(pid) &&
        pid > 1 &&
        (!current || current === identity) &&
        signalProcess(-pid, 0)
      )
        return [[-pid, identity]];
      return identity && current === identity ? [[pid, identity]] : [];
    };
    for (const signal of ["SIGTERM", "SIGKILL"]) {
      const live = remaining();
      if (!live.length) return true;
      for (const [target, started] of live) {
        if (target < 0 || processIdentity(target) === started)
          signalProcess(target, signal);
      }
      const until = Date.now() + 5_000;
      while (remaining().length && Date.now() < until) await wait(100);
    }
    return remaining().length === 0;
  } catch {
    return false;
  }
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
      const saved = JSON.parse(fs.readFileSync(resultPath, "utf8"));
      if (saved.cleanupPending && (await stopOrphan(directory))) {
        delete saved.cleanupPending;
        publish(directory, saved);
      }
      return saved;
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
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        [validationOwner]: directory,
        npm_execpath: npm,
        ELECTRIFY_TASK_ID:
          process.env.ELECTRIFY_TASK_ID ||
          process.env.CODEX_THREAD_ID ||
          "hosted-pr-repair",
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
        group: process.platform !== "win32",
      }),
    );
  let cleanup;
  const clean = () => (cleanup ??= stopOrphan(directory));
  const timeout = setTimeout(() => {
    timedOut = true;
    void clean();
  }, deadlineMs);
  async function finish(status, detail) {
    clearTimeout(timeout);
    const stopped = await clean();
    if (!stopped && status === "passed") {
      status = "failed";
      detail = "Validation descendants have not stopped.";
    }
    publish(directory, {
      ...(!stopped ? { cleanupPending: true } : {}),
      run,
      status,
      head,
      base,
      elapsedSeconds: Math.round((Date.now() - started) / 1000),
      log,
      ...(status === "passed" ? {} : { detail, excerpt: logTail(log) }),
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
