const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parse } = require("yaml");
const { planForRun } = require("./test-suites");

function list(arguments_, env) {
  const result = spawnSync(
    process.execPath,
    [
      require.resolve("@playwright/test/cli"),
      "test",
      ...arguments_,
      "--list",
      "--reporter=json",
    ],
    { encoding: "utf8", maxBuffer: 20e6, env },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const cases = [];
  function walk(suites, titles = []) {
    for (const suite of suites) {
      const parents = [...titles, suite.title];
      for (const spec of suite.specs || [])
        for (const project of spec.tests)
          cases.push(
            `${project.projectName}:${spec.file}:${spec.line}:${parents.join("/")}:${spec.title}`,
          );
      walk(suite.suites || [], parents);
    }
  }
  walk(JSON.parse(result.stdout).suites);
  return cases;
}

function assertProjects(cases, title, expected) {
  const projects = new Set(
    cases
      .filter((entry) => entry.includes(title))
      .map((entry) => entry.split(":")[0]),
  );
  assert.deepEqual([...projects].sort(), [...expected].sort(), title);
}

test("production browser shards run the complete PR matrix exactly once", () => {
  const config = "--config=e2e/ci.playwright.config.ts";
  const original = list([config]).sort();
  const { shard: shards } = parse(
    fs.readFileSync(".github/workflows/workflow.yml", "utf8"),
  ).jobs.browser.strategy.matrix;
  const actual = shards
    .flatMap((shard) => {
      const plan = planForRun("browser", {
        ELECTRIFY_BROWSER_SHARD: `${shard}/${shards.length}`,
      });
      const cases = list([config, ...plan.browser[0].args]);
      assert(cases.length > 0, `Hosted shard ${shard} collected no tests`);
      return cases;
    })
    .sort();
  assert(original.length > 0);
  assert.equal(
    new Set(actual).size,
    actual.length,
    "A browser case ran in multiple shards",
  );
  assert.deepEqual(actual, original);
});

test("viewport routing keeps shared behavior and distinct browser contracts", () => {
  const desktop = "desktop-chromium";
  const phone = "mobile-390px";
  const minimum = "mobile-360px";
  const cases = list(["--config=e2e/ci.playwright.config.ts"]);

  assertProjects(cases, "first year and resumes from IndexedDB", [desktop]);
  assertProjects(
    cases,
    "dismissing an achievement notification during loading",
    [desktop, minimum],
  );
  assertProjects(cases, "locked generator survives resume", [desktop, phone]);
  assertProjects(cases, "capacity review actions remain reachable", [
    desktop,
    minimum,
  ]);
  assertProjects(cases, "a live resize switches tablet, foldable and desktop", [
    desktop,
  ]);
  assertProjects(
    cases,
    "California players can build and understand an intertie",
    [desktop, phone, minimum],
  );
  assertProjects(cases, "/data-centers.html remains readable and navigable", [
    desktop,
    minimum,
  ]);

  for (const { slug } of require("../../site/scenarios.json"))
    assert(
      cases.some(
        (entry) =>
          entry.startsWith(`${desktop}:`) &&
          entry.includes(`:${slug} is readable in light mode`),
      ),
      `missing authored scenario page: ${slug}`,
    );

  const local = list(["--config=e2e/playwright.config.ts"]);
  assertProjects(
    local,
    "short panes keep the fleet and trading controls reachable",
    [desktop, "foldable-unfolded"],
  );
  assertProjects(local, "insights header controls stay aligned", [
    desktop,
    phone,
    minimum,
    "tablet-768px",
  ]);
  assertProjects(local, "settings fill the shared menu container", [
    desktop,
    phone,
    minimum,
    "desktop-1440px",
  ]);
});

test("controller routing keeps the full journey and focused display checks", () => {
  const cases = list(["--config=e2e/steam-input.playwright.config.ts"]);
  assertProjects(
    cases,
    "semantic actions play, build, adjust pricing, inspect charts and save",
    ["deck-800-light"],
  );
  assertProjects(
    cases,
    "controller changes interface scale, keeps settings reachable",
    ["deck-800-light", "deck-720-light", "deck-720-dark", "mobile-360px"],
  );
  assertProjects(cases, "controller hints follow the active device", [
    "deck-800-light",
    "mobile-390px",
  ]);
  assertProjects(cases, "menu movement under a stationary pointer", [
    "deck-800-light",
    "docked-light",
  ]);
  for (const title of [
    "TV couch settings keep gameplay and controls readable",
    "TV maximum interface scale and screen-edge padding",
  ]) {
    assertProjects(cases, title, ["tv-1080-light", "tv-2160-dark"]);
  }
  for (const title of [
    "TV home leaves Local Co-op hidden without Steam Input",
    "TV local co-op keeps its starting-grid choice when a controller reconnects",
    "TV local co-op starts both empty grids together",
    "TV couch startup waits for delayed P2 navigation (native bindings=false)",
    "TV couch startup waits for delayed P2 navigation (native bindings=true)",
    "TV shared menu retains focus while refreshing player captures",
    "TV couch rejected controller binding retries without false ownership (native committed=false)",
    "TV couch rejected controller binding retries without false ownership (native committed=true)",
    "TV couch keeps controller input usable when one backdrop capture stalls",
  ]) {
    assertProjects(cases, title, ["tv-1080-light"]);
  }
});

function missingMultiplayerRendererEnvironment(t) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "electrify-multiplayer-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return {
    ...process.env,
    CI: "true",
    GITHUB_ACTIONS: "true",
    E2E_PORT: "0",
    ELECTRIFY_E2E_OUTPUT_DIR: path.join(directory, "results"),
    MULTIPLAYER_BUILD_DIR: path.join(directory, "build"),
  };
}

test("multiplayer routing keeps compact UI coverage and runs shared protocol checks once", (t) => {
  const cases = list(
    ["--config=e2e/multiplayer.playwright.config.ts"],
    missingMultiplayerRendererEnvironment(t),
  );
  for (const title of [
    "V2 restores the confirmed save with the original host",
    "V2 rejects stale guest authority and reconnects to the original host",
  ]) {
    assertProjects(cases, title, ["desktop-chromium"]);
  }
  for (const title of [
    "regional co-op rejects an isolated city",
    "online companies build their own starting grids",
  ]) {
    assertProjects(cases, title, ["desktop-chromium", "mobile-360px"]);
  }
  for (const title of [
    "V2 routes an expired multiplayer session through the confirmed save",
    "12x multiplayer speed controls respond while video chat is encoding",
  ]) {
    assertProjects(cases, title, ["desktop-chromium", "mobile-390px"]);
  }
});

test("multiplayer execution still rejects a missing desktop renderer", (t) => {
  const result = spawnSync(
    process.execPath,
    [
      require.resolve("@playwright/test/cli"),
      "test",
      "--config=e2e/multiplayer.playwright.config.ts",
      "--project=desktop-chromium",
      "--grep=online companies build their own starting grids",
      "--reporter=line",
    ],
    {
      encoding: "utf8",
      env: missingMultiplayerRendererEnvironment(t),
      timeout: 20000,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(
    result.stderr,
    /Multiplayer tests need a verified desktop renderer[^\n]*asset-manifest\.json/,
  );
});

test("native sharding preserves every packaged desktop case with one worker per isolated runner", (t) => {
  const { discover, plan } = require("./desktop-tests");
  const parent = path.resolve(".tmp", "native-plan-tests");
  fs.mkdirSync(parent, { recursive: true });
  const temporary = fs.mkdtempSync(path.join(parent, "plan-"));
  t.after(() => {
    assert(temporary.startsWith(parent + path.sep));
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  const config = "--config=e2e/desktop.playwright.config.ts";
  assert(list([config]).length > 0);
  const original = discover();
  const actual = [1, 2]
    .flatMap((shard) =>
      discover(plan(shard, 2, path.join(temporary, String(shard)))),
    )
    .sort();
  assert(original.length > 0);
  assert.equal(new Set(actual).size, actual.length);
  assert.deepEqual(actual, original);
});
