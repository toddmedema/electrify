const assert = require("node:assert/strict");
const { execFile, execFileSync, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const runner = require.resolve("./pr-repair-runner.cjs");

function alive(pid) {
  try {
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      return !["Z", "X"].includes(stat.slice(stat.lastIndexOf(")") + 2)[0]);
    }
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (!["ENOENT", "ESRCH"].includes(error.code)) throw error;
    return false;
  }
}

function killFixture(pid) {
  if (alive(pid)) process.kill(pid, "SIGKILL");
}

test(
  "hosted validation returns one bounded result, retains raw logs, and preserves the plan",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const root = mkdtempSync(
      path.join(tmpdir(), "electrify-hosted-validation-"),
    );
    const descendantFile = path.join(root, "descendant-pid");
    t.after(() => {
      if (existsSync(descendantFile))
        killFixture(Number(readFileSync(descendantFile)));
      rmSync(root, { recursive: true, force: true });
    });
    const git = (...args) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    git("init", "--quiet", "--template=");
    mkdirSync(path.join(root, "scripts/dev"), { recursive: true });
    writeFileSync(
      path.join(root, "scripts/dev/harness.js"),
      readFileSync(path.join(__dirname, "../dev/harness.js")),
    );
    writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ name: "fixture", scripts: {} }),
    );
    writeFileSync(
      path.join(root, "scripts/dev/run.js"),
      `
    const assert = require("node:assert/strict");
    function main() {
      const args = process.argv.slice(2);
      const { writeFileSync } = require("node:fs");
      writeFileSync("trusted-args.json", JSON.stringify(args));
      assert.deepEqual(args.slice(0, 2), ["repair", "--base"]);
      assert.match(args[2], /^[a-f0-9]{40}$/);
      assert.equal(args[3], "--gate");
      assert.equal(args.at(-1), "--resume");
      console.log("discard ordinary output " + "x".repeat(6000));
      if (args[4] === "orphan") {
        const { spawn } = require("node:child_process");
        const descendant = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
          detached: process.platform === "linux",
          stdio: "ignore",
        });
        writeFileSync("descendant-pid", String(descendant.pid));
        process.kill(process.pid, "SIGKILL");
      }
      if (args[4] === "lint") {
        console.error("lint assertion failed");
        process.exitCode = 7;
      }
    }
    if (require.main === module) main();
    module.exports = { trustedRepairHarness: true };
  `,
    );
    const commit = (message) =>
      git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.com",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--quiet",
        "--allow-empty",
        "-am",
        message,
      );
    git("add", "scripts", "package.json");
    commit("base harness");
    const base = git("rev-parse", "HEAD");
    const helper = path.join(root, ".git", "runner.cjs");
    writeFileSync(helper, readFileSync(runner));
    const scope = {
      pr: 1,
      head: base,
      base,
      items: [{ job: "build" }, { owner: "PRRT_1" }],
    };
    const scopeFile = path.join(root, ".git", "pr-repair-scope.json");
    writeFileSync(scopeFile, JSON.stringify(scope));
    const call = (...args) =>
      JSON.parse(
        execFileSync(process.execPath, [helper, ...args], {
          cwd: root,
          env: {
            ...process.env,
            ELECTRIFY_TASK_ID: "",
            CODEX_THREAD_ID: "repair-thread-fixture",
          },
          encoding: "utf8",
          timeout: 24_000,
        }),
      );
    const plan = path.join(root, ".git", "plan.json");
    const group = {
      items: [1, 2],
      cause: "shared export",
      callers: "dev and CI",
      checks: "types",
    };
    const record = (overrides) => {
      writeFileSync(plan, JSON.stringify([{ ...group, ...overrides }]));
      return call("inventory", plan);
    };
    assert.throws(() => call("start", "--base", base), /Record an inventory/);
    assert.throws(() => record({ items: [1] }), /Missing inventory items: 2/);
    assert.throws(() => record({ items: [2, 2] }), /repeated inventory item/);
    assert.throws(() => record({ callers: " " }), /callers and checks/);
    assert.deepEqual(record({}), { items: 2, groups: 1 });
    writeFileSync(scopeFile, JSON.stringify({ ...scope, pr: 2 }));
    assert.throws(() => call("start", "--base", base), /does not match/);
    writeFileSync(scopeFile, JSON.stringify(scope));
    writeFileSync(
      path.join(root, "scripts/dev/run.js"),
      "require('node:fs').writeFileSync('candidate-ran','1'); process.exit(0);\n",
    );
    assert.throws(() => record({}), /clean input head/);
    git("add", "scripts/dev/run.js");
    commit("candidate harness");
    const head = git("rev-parse", "HEAD");
    assert.throws(() => record({}), /clean input head/);
    for (const repeated of [["--base", base], [`--base=${base}`]])
      assert.throws(
        () => call("start", "--base", base, "--gate", "types", ...repeated),
        /first --base argument/,
      );
    for (const red of [
      ["--reproduce", "layout stays visible"],
      ["--reproduce=layout stays visible"],
    ])
      assert.throws(
        () => call("start", "--base", base, ...red),
        /red evidence only.*cannot produce a hosted validation pass/,
      );
    const start = call("start", "--base", base, "--gate", "types");
    t.after(() =>
      rmSync(path.join(tmpdir(), "electrify-repair-runs", start.run), {
        recursive: true,
        force: true,
      }),
    );
    assert.equal(start.status, "running");
    const passed = call("result", start.run);
    assert.equal(passed.status, "passed");
    assert.equal(passed.head, head);
    assert.equal(passed.base, base);
    assert.equal(existsSync(path.join(root, "candidate-ran")), false);
    assert.deepEqual(
      JSON.parse(readFileSync(path.join(root, "trusted-args.json"), "utf8")),
      ["repair", "--base", base, "--gate", "types", "--resume"],
    );
    assert.equal(passed.excerpt, undefined);
    assert.ok(readFileSync(passed.log, "utf8").length > 6000);
    const failure = call(
      "result",
      call("start", "--base", base, "--gate", "lint").run,
    );
    assert.equal(failure.status, "failed");
    assert.match(failure.detail, /exited with 7/);
    assert.match(failure.excerpt, /lint assertion failed/);
    assert.ok(failure.excerpt.length <= 3000);
    assert.ok(readFileSync(failure.log, "utf8").length > 6000);
    const interrupted = call(
      "result",
      call("start", "--base", base, "--gate", "orphan").run,
    );
    assert.equal(interrupted.status, "failed");
    assert.match(interrupted.detail, /exited with SIGKILL/);
    assert.equal(interrupted.cleanupPending, undefined);
    assert.equal(
      alive(Number(readFileSync(descendantFile))),
      false,
      "a failed result must wait for the descendant, even after the supervisor dies",
    );
  },
);
test(
  "a dead worker, a reused PID and an expired lease each terminate the wait",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "electrify-lost-validation-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = "repair-validation-DEAD01";
    const directory = path.join(tmpdir(), "electrify-repair-runs", run);
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, "validation.log"), "");
    const nonce = "ab".repeat(16);
    const result = (worker) => {
      writeFileSync(
        path.join(directory, "worker.json"),
        JSON.stringify({ nonce, ...worker }),
      );
      return JSON.parse(
        execFileSync(process.execPath, [runner, "result", run], {
          cwd: root,
          encoding: "utf8",
          timeout: 2000,
        }),
      ).status;
    };
    assert.equal(
      result({ pid: 1, identity: "gone", deadline: Date.now() + 10000 }),
      "failed",
    );
    assert.equal(
      result({
        pid: process.pid,
        identity: "not-the-worker",
        deadline: Date.now() + 10000,
      }),
      "failed",
    );
    assert.equal(
      result({
        pid: process.pid,
        identity: "not-the-worker",
        deadline: Date.now() - 100,
      }),
      "timed_out",
    );
  },
);

test(
  "a lost worker shuts down its surviving test supervisor and descendant",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const root = mkdtempSync(
      path.join(tmpdir(), "electrify-orphan-validation-"),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = "repair-validation-ORPH01";
    const directory = path.join(tmpdir(), "electrify-repair-runs", run);
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const token = "cd".repeat(16);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, "marker"), token);
    writeFileSync(path.join(directory, "validation.log"), "");
    const supervisor = spawn(
      process.execPath,
      [
        "-e",
        `
        const { spawn } = require("node:child_process");
        const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
          stdio: "ignore",
          detached: process.platform === "linux",
        });
        child.once("spawn", () => process.send(child.pid));
        setInterval(() => {}, 1000);
      `,
      ],
      {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        detached: true,
        env: { ...process.env, ELECTRIFY_REPAIR_VALIDATION_OWNER: token },
      },
    );
    t.after(() => supervisor.kill("SIGKILL"));
    const descendant = await new Promise((resolve, reject) => {
      supervisor.once("message", resolve);
      supervisor.once("error", reject);
    });
    assert.ok(alive(descendant));
    t.after(() => killFixture(descendant));
    const identity =
      process.platform === "linux"
        ? (() => {
            const stat = readFileSync(`/proc/${supervisor.pid}/stat`, "utf8");
            return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
          })()
        : "alive";
    writeFileSync(
      path.join(directory, "worker.json"),
      JSON.stringify({
        pid: 1,
        identity: "lost",
        deadline: Date.now() + 10000,
        nonce: "ef".repeat(16),
      }),
    );
    writeFileSync(
      path.join(directory, "supervisor.json"),
      JSON.stringify({
        pid: supervisor.pid,
        identity,
        group: true,
      }),
    );
    const exited = new Promise((resolve) =>
      supervisor.once("exit", (code, signal) => resolve(signal)),
    );
    const response = await promisify(execFile)(
      process.execPath,
      [runner, "result", run],
      {
        cwd: root,
        encoding: "utf8",
        timeout: 16000,
      },
    );
    const result = JSON.parse(response.stdout);
    assert.equal(result.status, "failed");
    assert.equal(result.cleanupPending, undefined);
    assert.equal(await exited, "SIGTERM");
    assert.equal(alive(descendant), false);
  },
);

test(
  "a result written while the worker is alive is not a pass",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const run = "repair-validation-ALIVE1";
    const directory = path.join(tmpdir(), "electrify-repair-runs", run);
    mkdirSync(directory, { recursive: true });
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const nonce = "12".repeat(16);
    const sleeper = spawn(process.execPath, [
      "-e",
      "setInterval(() => {}, 1000)",
    ]);
    t.after(() => killFixture(sleeper.pid));
    const identity =
      process.platform === "linux"
        ? (() => {
            const stat = readFileSync(`/proc/${sleeper.pid}/stat`, "utf8");
            return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
          })()
        : "alive";
    writeFileSync(path.join(directory, "validation.log"), "");
    writeFileSync(
      path.join(directory, "worker.json"),
      JSON.stringify({
        pid: sleeper.pid,
        identity,
        deadline: Date.now() + 60_000,
        nonce,
      }),
    );
    writeFileSync(
      path.join(directory, "result.json"),
      JSON.stringify({ run, status: "passed", nonce }),
    );
    const status = JSON.parse(
      execFileSync(process.execPath, [runner, "result", run], {
        encoding: "utf8",
        env: { ...process.env, ELECTRIFY_REPAIR_RESULT_WAIT_MS: "200" },
        timeout: 5000,
      }),
    );
    assert.equal(status.status, "running");
  },
);

test(
  "a result with the wrong nonce is not a pass",
  { skip: process.platform === "win32" },
  (t) => {
    const run = "repair-validation-NONCE1";
    const directory = path.join(tmpdir(), "electrify-repair-runs", run);
    mkdirSync(directory, { recursive: true });
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(path.join(directory, "validation.log"), "");
    writeFileSync(
      path.join(directory, "worker.json"),
      JSON.stringify({
        pid: 1,
        identity: "gone",
        deadline: Date.now() + 60_000,
        nonce: "34".repeat(16),
      }),
    );
    writeFileSync(
      path.join(directory, "result.json"),
      JSON.stringify({
        run,
        status: "passed",
        nonce: "56".repeat(16),
      }),
    );
    const status = JSON.parse(
      execFileSync(process.execPath, [runner, "result", run], {
        encoding: "utf8",
        timeout: 5000,
      }),
    );
    assert.equal(status.status, "failed");
  },
);
