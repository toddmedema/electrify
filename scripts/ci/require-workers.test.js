const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const {
  evaluate,
  fetchJobs,
  main,
  neverGotRunner,
} = require("./require-workers");

const script = path.join(__dirname, "require-workers.js");

const succeeded = Object.fromEntries(
  ["build", "platform", "cpu", "simulation", "browser", "desktop"].map(
    (name) => [name, { result: "success" }],
  ),
);
const withResult = (name, result) => ({ ...succeeded, [name]: { result } });

// The jobs API reports a hosted job that GitHub gave up on exactly like this: no runner, no steps.
const macNeverGotRunner = {
  name: "macOS ARM64 build",
  status: "completed",
  conclusion: "cancelled",
  runner_id: 0,
  runner_name: "",
  runner_group_name: "",
  labels: ["macos-15"],
  steps: [],
};
const ran = (
  name,
  conclusion = "success",
  steps = [{ name: "Set up job" }],
) => ({
  name,
  status: "completed",
  conclusion,
  runner_id: 1000014605,
  runner_name: "GitHub Actions 1000014605",
  labels: ["ubuntu-22.04"],
  steps,
});
const gateJob = {
  name: "check",
  status: "in_progress",
  conclusion: null,
  runner_id: 1000014608,
  runner_name: "GitHub Actions 1000014608",
  steps: [{ name: "Set up job" }],
};
const jobsFor =
  (...platform) =>
  () => [
    ran("Shared production builds"),
    ran("CPU tests and static checks"),
    ran("Linux x64 build"),
    ...platform,
    gateJob,
  ];
const mustNotLoadJobs = () => {
  throw new Error("the job list should not be read");
};

test("a run where every worker succeeded passes without reading the job list", () => {
  assert.deepEqual(evaluate(succeeded, mustNotLoadJobs), {
    problems: [],
    unverified: [],
  });
});

test("a missing CPU or simulation result fails the gate even when all reported workers passed", () => {
  for (const worker of ["cpu", "simulation"]) {
    const partial = { ...succeeded };
    delete partial[worker];
    assert.deepEqual(evaluate(partial, mustNotLoadJobs).problems, [
      worker + " was not reported",
    ]);
  }
});

test("a native build that never got a runner is reported but does not fail the gate", () => {
  assert.equal(neverGotRunner(macNeverGotRunner), true);
  assert.deepEqual(
    evaluate(
      withResult("platform", "cancelled"),
      jobsFor(ran("Windows x64 build"), macNeverGotRunner),
    ),
    { problems: [], unverified: ["macOS ARM64 build"] },
  );
});

test("a native build that started and was then cancelled still fails the gate", () => {
  for (const started of [
    {
      ...macNeverGotRunner,
      runner_id: 1000014700,
      runner_name: "Hosted Compute Agent",
    },
    { ...macNeverGotRunner, steps: [{ name: "Set up job" }] },
    { ...macNeverGotRunner, runner_name: "Hosted Compute Agent" },
  ]) {
    assert.equal(neverGotRunner(started), false);
    assert.deepEqual(
      evaluate(withResult("platform", "cancelled"), jobsFor(started)).problems,
      ["macOS ARM64 build finished cancelled"],
    );
  }
});

test("a cancellation that started elsewhere is not hidden by a build that never got a runner", () => {
  const cancelledMidBuild = ran("Windows x64 build", "cancelled");
  assert.deepEqual(
    evaluate(
      withResult("platform", "cancelled"),
      jobsFor(cancelledMidBuild, macNeverGotRunner),
    ),
    {
      problems: ["Windows x64 build finished cancelled"],
      unverified: ["macOS ARM64 build"],
    },
  );
});

test("a failed, timed out or unfinished native build fails the gate", () => {
  for (const conclusion of ["failure", "timed_out", null]) {
    const job = { ...ran("Linux x64 build", conclusion) };
    assert.notDeepEqual(
      evaluate(
        withResult("platform", "cancelled"),
        jobsFor(job, macNeverGotRunner),
      ).problems,
      [],
      String(conclusion),
    );
  }
});

test("only a cancelled or abandoned native build is inspected", () => {
  for (const result of ["failure", "skipped", "timed_out", ""]) {
    assert.deepEqual(
      evaluate(withResult("platform", result), mustNotLoadJobs).problems,
      [`platform finished ${result || "without a result"}`],
      result,
    );
  }
});

test("the needs context calls a build that never got a runner abandoned", () => {
  // Copied from the check job's log on a pull request run where the macOS job never started.
  const needs = {
    build: { result: "success", outputs: {} },
    platform: { result: "abandoned", outputs: {} },
    cpu: { result: "success", outputs: {} },
    simulation: { result: "success", outputs: {} },
    browser: { result: "success", outputs: {} },
    desktop: { result: "success", outputs: {} },
  };
  assert.deepEqual(evaluate(needs, jobsFor(macNeverGotRunner)), {
    problems: [],
    unverified: ["macOS ARM64 build"],
  });
  assert.deepEqual(
    evaluate(needs, jobsFor(ran("macOS ARM64 build", "cancelled"))).problems,
    ["macOS ARM64 build finished cancelled"],
  );
  assert.deepEqual(evaluate(needs, jobsFor()).problems, [
    "platform was abandoned, but no job explains it",
  ]);
});

test("no other worker is forgiven for never getting a runner", () => {
  for (const worker of ["build", "cpu", "simulation", "browser", "desktop"])
    for (const result of ["cancelled", "abandoned", "failure", "skipped"]) {
      assert.deepEqual(
        evaluate(withResult(worker, result), () => [macNeverGotRunner])
          .problems,
        [`${worker} finished ${result}`],
        `${worker}: ${result}`,
      );
    }
});

test("the gate fails closed when the job list is missing, partial or does not explain the cancellation", () => {
  const cancelled = withResult("platform", "cancelled");
  assert.deepEqual(evaluate(cancelled, jobsFor()).problems, [
    "platform was cancelled, but no job explains it",
  ]);
  assert.deepEqual(
    evaluate(cancelled, () => {
      throw new Error("HTTP 502");
    }).problems,
    ["platform was cancelled and its jobs could not be inspected: HTTP 502"],
  );
  assert.deepEqual(evaluate({}, mustNotLoadJobs).problems, [
    "no workers were reported",
  ]);
});

test("the job list is the latest execution of this run, and a partial list is refused", () => {
  const env = { GITHUB_REPOSITORY: "owner/repo", GITHUB_RUN_ID: "42" };
  const calls = [];
  const list = (body) => (command, args) => {
    calls.push([command, ...args]);
    return JSON.stringify(body);
  };
  assert.deepEqual(
    fetchJobs(env, list({ total_count: 1, jobs: [macNeverGotRunner] })),
    [macNeverGotRunner],
  );
  assert.deepEqual(calls, [
    [
      "gh",
      "api",
      "repos/owner/repo/actions/runs/42/jobs?filter=latest&per_page=100",
    ],
  ]);
  assert.throws(
    () => fetchJobs(env, list({ total_count: 150, jobs: [macNeverGotRunner] })),
    /1 of 150 jobs were listed/,
  );
  assert.throws(
    () => fetchJobs({ GITHUB_REPOSITORY: "owner/repo" }, mustNotLoadJobs),
    /GITHUB_RUN_ID are required/,
  );
});

test("the command reports the verdict as annotations and a step summary", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "require-workers-"));
  try {
    const run = (needs, extra = {}) => {
      const summary = path.join(dir, "summary.md");
      fs.rmSync(summary, { force: true });
      const result = spawnSync(process.execPath, [script], {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          NEEDS: JSON.stringify(needs),
          GITHUB_STEP_SUMMARY: summary,
          ...extra,
        },
      });
      return {
        status: result.status,
        out: result.stdout,
        summary: fs.existsSync(summary) ? fs.readFileSync(summary, "utf8") : "",
      };
    };
    const passed = run(succeeded);
    assert.equal(passed.status, 0);
    assert.equal(passed.out, "");

    // A cancelled native build with no way to inspect it must fail, never pass silently.
    const unknown = run(withResult("platform", "cancelled"));
    assert.equal(unknown.status, 1);
    assert.match(
      unknown.out,
      /^::error title=Worker not verified::platform was cancelled and its jobs could not be inspected/,
    );
    assert.match(unknown.summary, /Workers did not all succeed/);

    const failed = run(withResult("cpu", "failure"));
    assert.equal(failed.status, 1);
    assert.match(failed.out, /cpu finished failure/);

    const garbled = run(succeeded, { NEEDS: "not json" });
    assert.equal(garbled.status, 1);
    assert.match(garbled.out, /NEEDS is not the JSON/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a forgiven build is a warning with a summary, not an error", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "require-workers-"));
  try {
    const summary = path.join(dir, "summary.md");
    const lines = [];
    const code = main(
      {
        NEEDS: JSON.stringify(withResult("platform", "cancelled")),
        GITHUB_STEP_SUMMARY: summary,
      },
      (line) => lines.push(line),
      () => [ran("Linux x64 build"), macNeverGotRunner, gateJob],
    );
    assert.equal(code, 0);
    assert.equal(lines.length, 1);
    assert.match(
      lines[0],
      /^::warning title=Not verified::macOS ARM64 build never got a runner/,
    );
    assert.match(
      fs.readFileSync(summary, "utf8"),
      /macOS ARM64 build never got a runner from GitHub/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
