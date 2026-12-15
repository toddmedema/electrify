// Installed outside the checkout by the default-branch dispatcher.
const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");

const runPattern = /^repair-validation-[A-Za-z0-9]{6}$/;
const shaPattern = /^[a-f0-9]{40}$/;
const deadlineMs = 75 * 60_000;
const validationOwner = "ELECTRIFY_REPAIR_VALIDATION_OWNER";

function runsRoot() {
  return path.join(os.tmpdir(), "electrify-repair-runs");
}

function validationToken(directory) {
  try {
    const token = fs
      .readFileSync(path.join(directory, "marker"), "utf8")
      .trim();
    if (/^[a-f0-9]{32}$/.test(token)) return token;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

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

// This is a planning guard inside the sandbox, never delivery authorization.
// Keep the agent's notes outside the checkout and out of validation arguments.
const scopePath = path.join(__dirname, "pr-repair-scope.json");
const inventoryPath = path.join(__dirname, "pr-repair-inventory.json");

function inventory(file, base) {
  const scope = JSON.parse(fs.readFileSync(scopePath, "utf8"));
  const { head, items } = scope;
  const digest = crypto
    .createHash("sha256")
    .update(JSON.stringify(scope))
    .digest("hex");
  let groups;
  if (file) {
    if (
      gitText(["rev-parse", "HEAD"]).trim() !== head ||
      gitText(["status", "--porcelain"]).trim()
    )
      throw new Error(
        "Record the inventory on the clean input head before any merge or repair.",
      );
    groups = JSON.parse(fs.readFileSync(file, "utf8"));
  } else {
    if (scope.base !== base || !fs.existsSync(inventoryPath))
      throw new Error(
        "Record an inventory for this base before starting validation.",
      );
    const saved = JSON.parse(fs.readFileSync(inventoryPath, "utf8"));
    if (
      saved.digest !== digest ||
      spawnSync("git", ["merge-base", "--is-ancestor", head, "HEAD"]).status !==
        0
    )
      throw new Error("Inventory does not match this repair snapshot.");
    groups = saved.groups;
  }
  if (!Array.isArray(groups) || !groups.length)
    throw new Error("Supply an array of inventory groups.");
  const missing = new Set(items.map((_, i) => i + 1));
  for (const group of groups) {
    if (
      !Array.isArray(group?.items) ||
      !group.items.length ||
      ![group.cause, group.callers, group.checks].every(
        (value) => typeof value === "string" && value.trim(),
      )
    )
      throw new Error(
        "Each inventory group needs item numbers, cause, callers and checks.",
      );
    for (const id of group.items)
      if (!missing.delete(id))
        throw new Error("Unknown or repeated inventory item number.");
  }
  if (missing.size)
    throw new Error("Missing inventory items: " + [...missing].join(", "));
  if (file)
    fs.writeFileSync(inventoryPath, JSON.stringify({ digest, groups }), {
      mode: 0o600,
    });
  return { items: items.length, groups: groups.length };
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
  if (args.slice(2).some((arg) => /^--reproduce(?:=|$)/.test(arg)))
    throw new Error(
      "--reproduce is red evidence only; it cannot produce a hosted validation pass.",
    );
  inventory(null, base);
  const head = spawnSync("git", ["rev-parse", "--verify", "HEAD"], {
    encoding: "utf8",
  }).stdout?.trim();
  if (!shaPattern.test(head)) throw new Error("Cannot read candidate HEAD.");

  const directory = fs.mkdtempSync(path.join(root, "repair-validation-"));
  const run = path.basename(directory);
  fs.writeFileSync(
    path.join(directory, "marker"),
    crypto.randomBytes(16).toString("hex"),
    { mode: 0o600 },
  );
  fs.writeFileSync(
    path.join(directory, "nonce"),
    crypto.randomBytes(16).toString("hex"),
    { mode: 0o600 },
  );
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
        nonce: fs.readFileSync(path.join(directory, "nonce"), "utf8"),
      }),
    );
    worker.unref();
  } finally {
    fs.closeSync(log);
  }
  return { run, status: "running", head, base };
}

function linuxDescendants(directory) {
  const token = validationToken(directory);
  if (!token) return new Map();
  const marker = `${validationOwner}=${token}`;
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

function readResult(directory, run, nonce) {
  try {
    const saved = JSON.parse(
      fs.readFileSync(path.join(directory, "result.json"), "utf8"),
    );
    if (saved?.nonce !== nonce || saved.run !== run) return null;
    return saved;
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    return null;
  }
}

function workerAlive(pid, identity) {
  return Boolean(identity) && processIdentity(pid) === identity;
}

function resultWait(waitMs) {
  const override = Number(process.env.ELECTRIFY_REPAIR_RESULT_WAIT_MS);
  if (Number.isFinite(override) && override >= 0 && override <= waitMs)
    return override;
  return waitMs;
}

async function settle(directory, run, nonce, timedOut) {
  const saved = readResult(directory, run, nonce);
  if (saved) {
    if (saved.cleanupPending && (await stopOrphan(directory))) {
      delete saved.cleanupPending;
      publish(directory, saved);
    }
    return saved;
  }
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

async function result(directory, run, waitMs) {
  if (!fs.existsSync(path.join(directory, "validation.log")))
    throw new Error("Unknown repair validation run.");
  const record = JSON.parse(
    fs.readFileSync(path.join(directory, "worker.json"), "utf8"),
  );
  const { pid, identity, deadline, nonce } = record;
  if (!Number.isSafeInteger(deadline) || !/^[a-f0-9]{32}$/.test(nonce || ""))
    throw new Error("Invalid repair validation deadline.");
  const until = Date.now() + resultWait(waitMs);
  for (;;) {
    const alive = workerAlive(pid, identity);
    if (!alive) return settle(directory, run, nonce, Date.now() >= deadline);
    if (Date.now() >= deadline) {
      await stopOrphan(directory);
      return settle(directory, run, nonce, true);
    }
    const remaining = until - Date.now();
    if (remaining <= 0) return { run, status: "running" };
    await wait(Math.min(500, remaining));
  }
}

function gitText(args) {
  const result = spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error(
      `Cannot read the trusted repair harness (${args[0]} exited ${result.status ?? "unavailable"}).`,
    );
  return result.stdout;
}

function removeHarness(directory) {
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
}

function materializeHarness(base) {
  if (!shaPattern.test(base))
    throw new Error("Repair validation requires the full PR base commit.");
  if (gitText(["replace", "-l"]).trim())
    throw new Error(
      "Refusing repair validation while git replace refs are present.",
    );
  const resolved = gitText([
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${base}^{commit}`,
  ]).trim();
  if (resolved !== base)
    throw new Error("Repair validation requires the full PR base commit.");
  const destination = fs.mkdtempSync(
    path.join(os.tmpdir(), "electrify-repair-harness-"),
  );
  const archive = spawnSync(
    "git",
    ["archive", "--format=tar", base, "scripts", "package.json"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const extracted =
    archive.status === 0 &&
    spawnSync("tar", ["-x", "-C", destination], { input: archive.stdout })
      .status === 0;
  const entry = path.join(destination, "scripts", "dev", "run.js");
  const library = path.join(destination, "scripts", "dev", "harness.js");
  if (!extracted || !fs.existsSync(entry) || !fs.existsSync(library)) {
    removeHarness(destination);
    throw new Error(
      "The PR base has no trusted repair harness. Integrate a current base before validating.",
    );
  }
  const trusted = spawnSync(
    process.execPath,
    [
      "-e",
      "if (require(process.argv[1]).trustedRepairHarness !== true) process.exit(2)",
      entry,
    ],
    { encoding: "utf8" },
  );
  if (trusted.status !== 0) {
    removeHarness(destination);
    throw new Error(
      "The PR base harness cannot supervise repair validation. Integrate a current base before validating.",
    );
  }
  const manifest = spawnSync(
    process.execPath,
    [
      "-e",
      "const { writeHarnessManifest } = require(process.argv[1]); process.stdout.write(writeHarnessManifest(process.argv[2]));",
      library,
      destination,
    ],
    { encoding: "utf8" },
  );
  if (manifest.status !== 0 || !/^[a-f0-9]{64}$/.test(manifest.stdout || "")) {
    removeHarness(destination);
    throw new Error("Cannot seal the trusted repair harness.");
  }
  return { directory: destination, entry, manifestSha: manifest.stdout };
}

function validate(directory, run, head, args) {
  const log = path.join(directory, "validation.log");
  const base = args[1];
  const started = Date.now();
  let timedOut = false;
  let child;
  let harnessDir;
  const nonce = fs.readFileSync(path.join(directory, "nonce"), "utf8").trim();
  const token = validationToken(directory);
  if (!/^[a-f0-9]{32}$/.test(nonce) || !token)
    throw new Error("Invalid repair validation record.");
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
      nonce,
      status,
      head,
      base,
      elapsedSeconds: Math.round((Date.now() - started) / 1000),
      log,
      ...(status === "passed" ? {} : { detail, excerpt: logTail(log) }),
    });
    removeHarness(harnessDir);
  }
  try {
    const npm = spawnSync("which", ["npm"], {
      encoding: "utf8",
    }).stdout?.trim();
    if (!npm) throw new Error("Cannot locate npm in the hosted toolchain.");
    const harness = materializeHarness(base);
    harnessDir = harness.directory;
    // The candidate checkout supplies the game under test. Pass and fail follow
    // the base commit's harness, and that process never learns this result path.
    child = spawn(
      process.execPath,
      [
        harness.entry,
        "repair",
        ...args,
        ...(args.includes("--resume") ? [] : ["--resume"]),
      ],
      {
        detached: process.platform !== "win32",
        env: {
          ...process.env,
          [validationOwner]: token,
          ELECTRIFY_REPAIR_HARNESS: harness.directory,
          ELECTRIFY_REPAIR_HARNESS_SHA: harness.manifestSha,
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
    child.once("error", (error) => finish("failed", error.message));
    child.once("exit", (code, signal) => {
      const actual = spawnSync("git", ["rev-parse", "--verify", "HEAD"], {
        encoding: "utf8",
      }).stdout?.trim();
      if (timedOut)
        finish("timed_out", "Repair validation reached 75 minutes.");
      else if (code !== 0)
        finish("failed", `Validation exited with ${signal || code}.`);
      else if (actual !== head)
        finish("failed", "Candidate changed after validation started.");
      else finish("passed");
    });
  } catch (error) {
    void finish("failed", error.message);
  }
}

async function main([command, run, ...args]) {
  const root = runsRoot();
  if (command === "inventory" && run && !args.length) {
    process.stdout.write(JSON.stringify(inventory(run)) + "\n");
    return;
  }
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
