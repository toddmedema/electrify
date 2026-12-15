const assert = require("node:assert/strict");
const { test } = require("node:test");
const { failureEvidence } = require("./pr-repair-evidence");

const job = "Desktop integration tests";
const run = { id: 7, run_attempt: 2 };
const title = "[tv-1080-dark] › e2e/couch.spec.ts:40:5 › shows the chart";

function evidence(locator, lines = [], testTitle = title) {
  const log = [
    "Starting Controller journeys",
    `1) ${testTitle} ──────`,
    "Error: expect(locator).toBeVisible() failed",
    `Locator: ${locator}`,
    ...lines,
    "1 failed",
    testTitle,
    "Controller journeys: FAILED",
  ]
    .map((line) => `${job}\tUNKNOWN STEP\t${line}`)
    .join("\n");
  return failureEvidence(run, log, [job]);
}

test("browser evidence binds concrete assertions to their test, phase and selector", () => {
  const chart = evidence("locator('.chart')");
  assert.deepEqual(chart.jobs[0].assertions, [
    {
      test: title,
      assertion: "Error: expect(locator).toBeVisible() failed",
      locator: "Locator: locator('.chart')",
    },
  ]);
  assert.deepEqual(chart.jobs[0].reproduce, [
    "npm run check -- --steps steam-input",
  ]);
  assert.deepEqual(
    chart.fingerprints,
    evidence("locator('.chart')", [], title.replace(":40:5", ":60:3"))
      .fingerprints,
  );
  assert.notDeepEqual(
    chart.fingerprints,
    evidence("locator('.map')").fingerprints,
  );
});

test("the same matcher and selector do not hide different expected or received values", () => {
  const fingerprints = (expected, received) =>
    evidence("getByRole('status')", [
      `Expected string: ${expected}`,
      `Received string: ${received}`,
    ]).fingerprints;
  assert.notDeepEqual(
    fingerprints("connected", "pending"),
    fingerprints("disconnected", "pending"),
  );
  assert.notDeepEqual(
    fingerprints("connected", "pending"),
    fingerprints("connected", "failed"),
  );
});

test("multi-error attempts are never shared using only the first assertion", () => {
  const out = evidence("locator('.chart')", [
    "Expected string: green",
    "Received string: red",
    "Error: expect(locator).toBeVisible() failed",
    "Locator: locator('.hover')",
  ]);
  assert.equal(out.fingerprints, undefined);
});

test("diff fingerprints retain changed values without incorporating the call log", () => {
  const diff = (value, call) =>
    evidence("locator('.chart')", [
      "- Expected  - 1",
      "+ Received  + 1",
      "",
      "-   green",
      `+   ${value}`,
      "Call log:",
      `  - ${call}`,
    ]).fingerprints;
  assert.ok(diff("red", "clicked the chart"));
  assert.deepEqual(
    diff("red", "clicked again"),
    diff("red", "clicked the chart"),
  );
  assert.notDeepEqual(
    diff("blue", "clicked again"),
    diff("red", "clicked again"),
  );
});

test("a browser failure with an unexplained failing gate is not deduplication evidence", () => {
  assert.equal(
    evidence("locator('.chart')", ["Native integration: FAILED"]).fingerprints,
    undefined,
  );
});

test("an unclassified first attempt cannot share its known retry assertion", () => {
  const log = [
    "Starting Controller journeys",
    `1) ${title}`,
    "Test timeout of 120000ms exceeded.",
    "Retry #1 ──────",
    "Error: expect(locator).toBeVisible() failed",
    "Locator: locator('.chart')",
    "1 failed",
    title,
    "Controller journeys: FAILED",
  ]
    .map((line) => `${job}\tUNKNOWN STEP\t${line}`)
    .join("\n");
  assert.equal(failureEvidence(run, log, [job]).fingerprints, undefined);
});

test("unclassified flaky output keeps a failed phase independent while passed phases can be omitted", () => {
  const map = title.replace("shows the chart", "shows the map");
  function log(phase) {
    return [
      "Starting Controller journeys",
      `1) ${title}`,
      "Error: expect(locator).toBeVisible() failed",
      "Locator: locator('.chart')",
      "1 failed",
      title,
      ...(phase === "passed"
        ? [
            "Controller journeys: FAILED",
            "Starting Shared-clock Steam renderer",
          ]
        : []),
      `2) ${map}`,
      "Test timeout of 120000ms exceeded.",
      "1 flaky",
      map,
      phase === "passed"
        ? "Shared-clock Steam renderer: passed"
        : "Controller journeys: FAILED",
    ]
      .map((line) => `${job}\tUNKNOWN STEP\t${line}`)
      .join("\n");
  }
  assert.equal(
    failureEvidence(run, log("failed"), [job]).fingerprints,
    undefined,
  );
  assert.equal(
    failureEvidence(run, log("passed"), [job]).fingerprints.length,
    1,
  );
});

test("CI evidence identifies details omitted from bounded CI diagnostics", () => {
  const log = Array.from({ length: 12 }, (_, i) => [
    job + "\tstep\t● test " + i,
    job + "\tstep\tgate " + i + ": FAILED",
  ])
    .flat()
    .join("\n");
  const [item] = failureEvidence(run, log, [job]).jobs;
  assert.equal(item.tests.length, 10);
  assert.equal(item.gates.length, 8);
  assert.deepEqual(item.omitted, { gates: 4, tests: 2 });
});

test("CI evidence flags partial and fully omitted job errors in a long summary", () => {
  const log = [
    "Build\tstep\tFAIL " + "x".repeat(6000),
    "Windows\tstep\tFAIL missing package",
  ].join("\n");
  const result = failureEvidence(run, log, ["Build", "Windows"]);
  assert.equal(result.summary.length, 6000);
  assert.deepEqual(
    result.jobs.map((item) => item.omitted?.errors),
    [1, 1],
  );
});

test("CI evidence reports assertions beyond the sample even when every title fits", () => {
  const titles = Array.from({ length: 6 }, (_, i) => title + i);
  const log = [
    "Starting Controller journeys",
    ...titles.flatMap((name, i) => [
      `${i + 1}) ${name} ──────`,
      "Error: expect(locator).toBeVisible() failed",
      "Locator: locator('.chart')",
    ]),
    "6 failed",
    ...titles,
    "Controller journeys: FAILED",
  ]
    .map((line) => `${job}\tstep\t${line}`)
    .join("\n");
  const [item] = failureEvidence(run, log, [job]).jobs;
  assert.equal(item.assertions.length, 5);
  assert.equal(item.omitted?.assertions, 1);
});
