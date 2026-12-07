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
      path.join(root, "scripts/dev/run.js"),
      `
    const assert = require("node:assert/strict");
    const args = process.argv.slice(2);
    assert.deepEqual(args, ["repair", "--base", "${head}", "--gate", args[4], "--resume"]);
    console.log("discard ordinary output " + "x".repeat(6000));
    if (args[4] === "orphan") {
      const { spawn } = require("node:child_process");
      const { writeFileSync } = require("node:fs");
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
    for (const repeated of [["--base", head], [`--base=${head}`]])
      assert.throws(
        () => call("start", "--base", head, "--gate", "types", ...repeated),
        /first --base argument/,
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
    assert.match(failure.excerpt, /lint assertion failed/);
    assert.ok(failure.excerpt.length <= 3000);
    assert.ok(readFileSync(failure.log, "utf8").length > 6000);
    const interrupted = call(
      "result",
      call("start", "--base", head, "--gate", "orphan").run,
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
  "a lost worker shuts down its surviving test supervisor and descendant",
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
        env: { ...process.env, ELECTRIFY_REPAIR_VALIDATION_OWNER: directory },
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
