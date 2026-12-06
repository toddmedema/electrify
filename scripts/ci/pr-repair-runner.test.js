const assert = require("node:assert/strict");
const { execFile, execFileSync, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir, userInfo } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const runner = require.resolve("./pr-repair-runner.cjs");

test(
  "hosted validation returns one bounded result, retains raw logs, and preserves the plan",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const root = mkdtempSync(
      path.join(tmpdir(), "electrify-hosted-validation-"),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const git = (...args) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    git("init", "--quiet", "--template=");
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
      "-m",
      "base",
    );
    const head = git("rev-parse", "HEAD");
    mkdirSync(path.join(root, "scripts/dev"), { recursive: true });
    writeFileSync(
      path.join(root, "scripts/dev/coordination.js"),
      'throw Error("Broken candidate");',
    );
    writeFileSync(
      path.join(root, "scripts/dev/run.js"),
      `
    const assert = require("node:assert/strict");
    const args = process.argv.slice(2);
    assert.deepEqual(args, ["repair", "--base", "${head}", "--gate", args[4], "--resume"]);
    console.log("discard ordinary output " + "x".repeat(6000));
    if (args[4] === "lint") {
      console.error("lint assertion failed");
      process.exitCode = 7;
    }
  `,
    );
    const call = (...args) =>
      JSON.parse(
        execFileSync(process.execPath, [runner, ...args], {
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
    const start = call("start", "--base", head, "--gate", "types");
    assert.equal(start.status, "running");
    const passed = call("result", start.run);
    assert.equal(passed.status, "passed");
    assert.equal(passed.head, head);
    assert.equal(passed.base, head);
    assert.equal(passed.excerpt, undefined);
    assert.ok(readFileSync(passed.log, "utf8").length > 6000);
    const failure = call(
      "result",
      call("start", "--base", head, "--gate", "lint").run,
    );
    assert.equal(failure.status, "failed");
    assert.match(failure.detail, /exited with 7/);
    assert.equal(failure.cleanupPending, undefined);
    assert.match(failure.excerpt, /lint assertion failed/);
    assert.ok(failure.excerpt.length <= 3000);
    assert.ok(readFileSync(failure.log, "utf8").length > 6000);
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
    const run = "repair-validation-ABCDEF";
    const directory = path.join(root, ".tmp", run);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, "validation.log"), "");
    const result = (worker) => {
      writeFileSync(
        path.join(directory, "worker.json"),
        JSON.stringify(worker),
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
  "a lost worker shuts down its surviving test supervisor",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const root = mkdtempSync(
      path.join(tmpdir(), "electrify-orphan-validation-"),
    );
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = "repair-validation-ABCDEF";
    const directory = path.join(root, ".tmp", run);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, "validation.log"), "");
    const supervisor = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      { stdio: "ignore" },
    );
    t.after(() => supervisor.kill("SIGKILL"));
    await new Promise((resolve, reject) => {
      supervisor.once("spawn", resolve);
      supervisor.once("error", reject);
    });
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
      }),
    );
    writeFileSync(
      path.join(directory, "supervisor.json"),
      JSON.stringify({
        pid: supervisor.pid,
        identity,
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
  },
);

test(
  "a dead supervisor with a surviving validation group reports pending cleanup",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "electrify-surviving-group-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));

    const child = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      {
        detached: true,
        stdio: "ignore",
      },
    );
    t.after(() => child.kill("SIGKILL"));
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });

    const run = "repair-validation-ABCDEF";
    const directory = path.join(root, ".tmp", run);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, "validation.log"), "");
    writeFileSync(
      path.join(directory, "worker.json"),
      JSON.stringify({
        pid: 1,
        identity: "lost",
        deadline: Date.now() + 10_000,
      }),
    );
    const deadPid = 999_999_999;
    writeFileSync(
      path.join(directory, "supervisor.json"),
      JSON.stringify({
        pid: deadPid,
        identity: "lost",
      }),
    );
    const heavy = path.join(
      root,
      `electrify-development-${userInfo().username}`,
      "heavy",
    );
    mkdirSync(heavy, { recursive: true });
    writeFileSync(
      path.join(heavy, "test-group.json"),
      JSON.stringify({
        token: "test-group",
        cwd: root,
        pid: deadPid,
        groupId: child.pid,
      }),
    );
    const response = await promisify(execFile)(
      process.execPath,
      [runner, "result", run],
      {
        cwd: root,
        env: { ...process.env, TMPDIR: root },
        encoding: "utf8",
        timeout: 2000,
      },
    );
    const result = JSON.parse(response.stdout);
    assert.equal(result.status, "failed");
    assert.equal(result.cleanupPending, true);
  },
);
