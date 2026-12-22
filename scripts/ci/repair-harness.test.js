const assert = require("node:assert/strict");
const {
  cpSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { spawnSync } = require("node:child_process");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  assertHarnessIntact,
  commandRoot,
  writeHarnessManifest,
} = require("../dev/harness");

test("a trusted repair harness rejects changes after it is sealed", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "electrify-harness-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts/dev"), { recursive: true });
  writeFileSync(path.join(root, "scripts/dev/run.js"), "exports.ok = true\n");
  const digest = writeHarnessManifest(root);
  assertHarnessIntact(root, digest);
  writeFileSync(path.join(root, "scripts/dev/run.js"), "exports.ok = false\n");
  assert.throws(
    () => assertHarnessIntact(root, digest),
    /changed after it was trusted/,
  );
  assert.throws(
    () => commandRoot({ ELECTRIFY_REPAIR_HARNESS: root }, root),
    /outside the candidate checkout/,
  );
});

test("sealed development commands discover browser and simulation tests from the checkout", (t) => {
  const checkout = path.resolve(__dirname, "../..");
  const harness = mkdtempSync(path.join(tmpdir(), "electrify-harness-"));
  t.after(() => rmSync(harness, { recursive: true, force: true }));
  cpSync(path.join(checkout, "scripts"), path.join(harness, "scripts"), {
    recursive: true,
  });
  cpSync(
    path.join(checkout, "package.json"),
    path.join(harness, "package.json"),
  );
  const env = {
    ...process.env,
    CI: "true",
    GITHUB_ACTIONS: "true",
    npm_config_ignore_scripts: "true",
    ELECTRIFY_REPAIR_HARNESS: harness,
    ELECTRIFY_REPAIR_HARNESS_SHA: writeHarnessManifest(harness),
  };
  const run = (name, args, match) => {
    const result = spawnSync(process.execPath, args, {
      cwd: checkout,
      env,
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(
      result.status,
      0,
      `${name}: ${result.error || result.stderr.slice(0, 3000)}`,
    );
    if (match) assert.match(result.stdout, match, name);
    assertHarnessIntact(harness, env.ELECTRIFY_REPAIR_HARNESS_SHA);
  };
  for (const generator of ["run-compatibility", "generate-icon-manifest"])
    run(generator, [path.join(harness, "scripts", `${generator}.js`)]);
  run("desktop renderer verifier", [
    "-e",
    "if (typeof require(process.argv[1]).verifyBuild !== 'function') process.exit(1)",
    path.join(harness, "scripts/desktop-verify.js"),
  ]);
  const wrapper = path.join(harness, "scripts/dev/run.js");
  run(
    "production browser",
    [
      wrapper,
      "playwright",
      "test",
      "--config",
      "e2e/production.playwright.config.ts",
      "e2e/build-options.spec.ts",
      "--list",
      "--reporter=list",
    ],
    /Total: [1-9]\d* tests? in/,
  );
  run(
    "simulation Jest",
    [
      wrapper,
      "jest",
      "test",
      "--watchAll=false",
      "--runInBand",
      "--listTests",
      "--testMatch=**/src/**/*.sim.test.{ts,tsx}",
    ],
    /\.sim\.test\.tsx?\b/,
  );
});

test("sealed gate selection does not leak into standalone test fixtures", (t) => {
  const checkout = path.resolve(__dirname, "../..");
  const root = mkdtempSync(path.join(tmpdir(), "electrify-harness-fixture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const candidate = path.join(root, "candidate");
  const harness = path.join(root, "sealed");
  mkdirSync(candidate);
  cpSync(path.join(checkout, "scripts"), path.join(harness, "scripts"), {
    recursive: true,
  });
  writeFileSync(path.join(candidate, "package.json"), "{}");
  writeFileSync(
    path.join(harness, "package.json"),
    JSON.stringify({
      scripts: { "test:ci-tools": "node --test fixture.test.cjs" },
    }),
  );
  writeFileSync(
    path.join(candidate, "fixture.test.cjs"),
    `
    const { test } = require("node:test");
    const { strictEqual } = require("node:assert");
    test("standalone fixture", () => {
      strictEqual(process.env.ELECTRIFY_REPAIR_HARNESS, undefined);
      strictEqual(process.env.ELECTRIFY_REPAIR_HARNESS_SHA, undefined);
      require("node:fs").writeFileSync("fixture-ran", "yes");
    });
  `,
  );
  const sha = writeHarnessManifest(harness);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    [path.join(harness, "scripts/check.js"), "--steps", "tooling"],
    {
      cwd: candidate,
      encoding: "utf8",
      timeout: 30_000,
      env: {
        ...env,
        GITHUB_ACTIONS: "true",
        NODE_PATH: path.join(checkout, "node_modules"),
        ELECTRIFY_REPAIR_HARNESS: harness,
        ELECTRIFY_REPAIR_HARNESS_SHA: sha,
      },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    require("node:fs").readFileSync(
      path.join(candidate, "fixture-ran"),
      "utf8",
    ),
    "yes",
  );
  assertHarnessIntact(harness, sha);
});
