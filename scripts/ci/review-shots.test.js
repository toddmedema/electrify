const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { parse } = require("yaml");
const { prepare, verifyRun } = require("./review-shots");
const { parseShotArgs } = require("../dev/shot");

const REPO = "toddmedema/electrify";
const SHA = "3545a8182f86e4459fc8195ac051e968a66c4569";
// The fields of GET /repos/{repo}/actions/runs/{id} that the check reads.
const run = (overrides = {}) => ({
  id: 42,
  path: ".github/workflows/workflow.yml",
  event: "pull_request",
  head_sha: SHA,
  head_branch: "codex/shot-fallback",
  repository: { full_name: REPO },
  head_repository: { full_name: REPO },
  ...overrides,
});

test("a single renderer defaults to desktop and phone", () => {
  const { builds, args } = prepare({ after: 42, url: "/" });
  assert.deepEqual(builds, { after: 42 });
  const shot = parseShotArgs(args);
  assert.equal(shot.game, false);
  assert.deepEqual(
    shot.viewports.map((v) => v.width),
    [1280, 390],
  );
});

test("both renderers use the same scenario, themes and literal selector", () => {
  const clip = 'button:has-text("Build")';
  const { builds, args } = prepare({
    before: 12,
    after: 42,
    scenario: 103,
    view: "map",
    theme: "light,dark",
    clip,
  });
  assert.deepEqual(builds, { before: 12, after: 42 });
  const shot = parseShotArgs(args);
  assert.equal(shot.route, "/?scenario=103");
  assert.equal(shot.view, "map");
  assert.equal(shot.clip, clip);
  assert.deepEqual(shot.themes, ["light", "dark"]);
});

test("reject invalid builds and keep the origin, output and capture count under runner control", () => {
  for (const bad of [
    {},
    { after: 0 },
    { after: "1\nbefore=2" },
    { before: 42, after: 42 },
    { after: 42, before: -1 },
    { after: 42, out: "../public" },
    { after: 42, "base-url": "https://example.com" },
    { after: 42, url: "//example.com" },
    { after: 42, view: "missing" },
    { after: 42, viewports: "360,390,768,1280", theme: "light,dark" },
  ])
    assert.throws(() => prepare(bad), Error, JSON.stringify(bad));
});

test("only Test Code runs built from this repository are rendered", () => {
  assert.deepEqual(verifyRun("after", 42, run(), REPO), {
    run: 42,
    sha: SHA,
    branch: "codex/shot-fallback",
    event: "pull_request",
  });
  // A run listed with a ref suffix, and a repository name in another case, are the same sources.
  verifyRun(
    "after",
    42,
    run({
      path: ".github/workflows/workflow.yml@refs/heads/master",
      head_repository: { full_name: REPO.toUpperCase() },
    }),
    REPO,
  );
});

test("refuse runs from forks, other workflows, another run ID or no commit", () => {
  const rejected = {
    "a fork's pull request": run({
      head_repository: { full_name: "someone/electrify" },
    }),
    "a deleted fork": run({ head_repository: null }),
    "another workflow": run({ path: ".github/workflows/agent-wake.yml" }),
    "a path that only ends like the workflow": run({
      path: ".github/workflows/workflow.yml.evil",
    }),
    "a different run": run({ id: 43 }),
    "no commit": run({ head_sha: "main" }),
    "no run at all": null,
  };
  for (const [what, value] of Object.entries(rejected))
    assert.throws(() => verifyRun("after", 42, value, REPO), Error, what);
});

test("the workflow gives the request and the token only to the steps that read them", () => {
  const text = fs.readFileSync(".github/workflows/review-shots.yml", "utf8");
  const workflow = parse(text);
  const job = workflow.jobs.capture;
  assert.deepEqual(workflow.permissions, { contents: "read", actions: "read" });
  assert.deepEqual(Object.keys(workflow.on).sort(), [
    "workflow_call",
    "workflow_dispatch",
  ]);
  for (const trigger of Object.values(workflow.on))
    assert.equal(trigger.inputs.request.required, true);
  assert.ok(!/secrets\./.test(text));
  assert.ok(!("SHOT_REQUEST" in job.env), "the request belongs to two steps");
  assert.ok(!JSON.stringify(job.env).includes("token"));
  const withToken = job.steps.filter((step) =>
    JSON.stringify(step).includes("github.token"),
  );
  assert.deepEqual(
    withToken.map((step) => step.id || step.uses.split("@")[0]),
    ["builds", "actions/download-artifact", "actions/download-artifact"],
  );
  assert.equal(
    job.steps.find((step) => step.uses?.startsWith("actions/checkout"))?.with[
      "persist-credentials"
    ],
    false,
  );
});

test("upload a completed PNG even if the second capture fails, unless cancelled", () => {
  const { steps } = parse(
    fs.readFileSync(".github/workflows/review-shots.yml", "utf8"),
  ).jobs.capture;
  const capture = steps.findIndex(
    (step) => step.run === "node scripts/ci/review-shots.js capture",
  );
  assert.ok(capture >= 0);
  assert.ok(!steps[capture]["continue-on-error"]);
  const upload = steps[capture + 1];
  assert.ok(upload.uses.startsWith("actions/upload-artifact@"));
  assert.equal(upload.with.path, ".tmp/review-shots/");
  assert.equal(upload.with["if-no-files-found"], "error");
  assert.equal(
    upload.if,
    "!cancelled() && hashFiles('.tmp/review-shots/*.png') != ''",
    "the default success() skips the first PNG after a failed comparison",
  );
});
