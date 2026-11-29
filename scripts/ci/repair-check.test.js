const assert = require("node:assert/strict");
const test = require("node:test");
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { configuredStep, steps } = require("../check");
const {
  browserEnvironment,
  browserSelection,
  grepPattern,
  parseRepairArguments,
  buildDirectories,
  requireCase,
  requireFirstAttemptPass,
} = require("./repair-check");

const wanted = {
  runner: "web",
  file: "e2e/regional-map.spec.ts",
  project: "mobile-390px",
  title: "a new custom grid starts on the 3D map for the selected city",
};

function report({
  title = wanted.title,
  projectName = wanted.project,
  status = "expected",
  expectedStatus = "passed",
  results = [{ retry: 0, status: "passed" }],
} = {}) {
  return {
    suites: [
      {
        specs: [],
        suites: [
          {
            specs: [
              {
                file: "regional-map.spec.ts",
                title,
                tests: [{ projectName, status, expectedStatus, results }],
              },
            ],
          },
        ],
      },
    ],
  };
}

test("a repair requires an explicit target base and an affected check", () => {
  assert.throws(
    () => parseRepairArguments(["--suite", "src/Store.test.ts"]),
    /Usage/,
  );
  assert.throws(
    () => parseRepairArguments(["--base", "origin/master"]),
    /Usage/,
  );
  assert.throws(
    () => parseRepairArguments(["--base", "origin/master", "--simulation"]),
    /--simulation only adds/,
  );
  assert.throws(
    () =>
      parseRepairArguments([
        "--base",
        "origin/master",
        "--suite",
        "src/../scripts/ci/repair-check.test.js",
      ]),
    /under src/,
  );
  assert.throws(
    () => parseRepairArguments(["--base", "origin/master", "--gate", "green"]),
    /Unknown check step/,
  );
  assert.throws(
    () =>
      parseRepairArguments([
        "--base",
        "origin/master",
        "--case",
        "native:electron:e2e/desktop.spec.ts:Start",
      ]),
    /Invalid browser case/,
  );
});

test("browser repairs select the required renderer builds alongside static gates", () => {
  const parsed = parseRepairArguments([
    "--base",
    "origin/codex/3d-only-workspace",
    "--case",
    `web:${wanted.project}:${wanted.file}:${wanted.title}`,
    "--case",
    "controller:deck-800-light:e2e/steam-input.spec.ts:Deck: opens Fleet",
    "--case",
    "crossplay:desktop-chromium:e2e/crossplay.spec.ts:simulated relay lets Steam host cross-play",
    "--suite",
    "src/desktop/Input.test.tsx",
    "--resume",
  ]);
  assert.deepEqual(parsed.gates, [
    "types",
    "lint",
    "formatting",
    "build",
    "desktop-build",
  ]);
  assert.deepEqual(parsed.cases[0], wanted);
  assert.equal(parsed.cases[1].title, "Deck: opens Fleet");
  assert.deepEqual(parsed.suite, ["src/desktop/Input.test.tsx"]);
});

test("discovery rejects the wrong title, wrong viewport, no tests and an ambiguous selection", () => {
  assert.doesNotThrow(() => requireCase(report({ results: [] }), wanted));
  assert.throws(
    () => requireCase(report({ title: "opens the map" }), wanted),
    /selected 1: mobile-390px \/ e2e\/regional-map\.spec\.ts \/ opens the map/,
  );
  assert.throws(
    () => requireCase(report({ projectName: "desktop-chromium" }), wanted),
    /matching case/,
  );
  assert.throws(() => requireCase({ suites: [] }, wanted), /selected 0/);
  const one = report();
  assert.throws(
    () => requireCase({ suites: [...one.suites, ...one.suites] }, wanted),
    /selected 2/,
  );
});

test("focused cases serve the renderer directories check:ci just built", () => {
  const step = (id) =>
    configuredStep(
      steps.find((entry) => entry.id === id),
      false,
    );
  const builds = buildDirectories();
  const web = browserEnvironment("web");
  assert.equal(web.CI, "true");
  assert.equal(web.E2E_BASE_URL, "");
  assert.equal(web.ELECTRIFY_E2E_ALL_SPECS, "");
  assert.equal(web.E2E_BUILD_DIR, step("browser").env.E2E_BUILD_DIR);
  assert.equal(
    browserEnvironment("controller").STEAM_INPUT_BUILD_DIR,
    step("steam-input").env.STEAM_INPUT_BUILD_DIR,
  );
  assert.equal(
    browserEnvironment("multiplayer").MULTIPLAYER_BUILD_DIR,
    step("multiplayer").env.MULTIPLAYER_BUILD_DIR,
  );
  const all = browserEnvironment("web-all");
  assert.equal(all.ELECTRIFY_E2E_ALL_SPECS, "1");
  assert.equal(all.E2E_BUILD_DIR, builds.web);
  assert.equal(
    browserEnvironment("crossplay").CROSSPLAY_BUILD_DIR,
    builds.desktop,
  );
  assert.equal(browserEnvironment("crossplay").CROSSPLAY_WEB_ONLY, "");
  assert.equal(
    browserEnvironment("crossplay-web").CROSSPLAY_BUILD_DIR,
    builds.web,
  );
  assert.equal(browserEnvironment("crossplay-web").CROSSPLAY_WEB_ONLY, "1");
});

test("browser selection is one file and the exact leaf title", () => {
  const [filePattern, project, grep] = browserSelection(wanted);
  const file = new RegExp(filePattern, "i");
  assert.equal(project, `--project=${wanted.project}`);
  assert.match("/repo/e2e/regional-map.spec.ts", file);
  assert.doesNotMatch("/repo/note2e/regional-map.spec.ts", file);
  assert.doesNotMatch("/repo/e2e/regional-map.spec.ts.snap", file);

  const title =
    "semantic actions play, build, adjust pricing, inspect charts and save at 125% interface scale";
  const exact = new RegExp(grepPattern(title), "i");
  assert.equal(grep, `--grep=${grepPattern(wanted.title)}`);
  assert.match(`deck-800-light steam-input.spec.ts ${title}`, exact);
  assert.match(`file.spec.ts Describe ${title} @controller`, exact);
  assert.doesNotMatch(`file.spec.ts ${title} extra`, exact);
  assert.doesNotMatch("file.spec.ts save", exact);

  const shorter = new RegExp(grepPattern("save"), "i");
  assert.match("file.spec.ts save", shorter);
  assert.match("file.spec.ts save @mobile", shorter);
  assert.doesNotMatch("file.spec.ts save the game", shorter);
  const grouped = new RegExp(grepPattern("Close (button)"), "i");
  assert.match("file.spec.ts Close (button)", grouped);
  assert.doesNotMatch("file.spec.ts Close button", grouped);
});

test("browser evidence requires an actual first-attempt pass of the requested case", () => {
  assert.doesNotThrow(() => requireFirstAttemptPass(report(), wanted));
  for (const outcome of [
    { status: "skipped", results: [] },
    { status: "skipped", results: [{ retry: 0, status: "skipped" }] },
    { status: "unexpected", results: [{ retry: 0, status: "timedOut" }] },
    { expectedStatus: "failed", results: [{ retry: 0, status: "failed" }] },
    {
      status: "flaky",
      results: [
        { retry: 0, status: "failed" },
        { retry: 1, status: "passed" },
      ],
    },
  ]) {
    assert.throws(
      () => requireFirstAttemptPass(report(outcome), wanted),
      /did not pass on its first attempt/,
    );
  }
});

test("the repair CLI serves each case from the correct renderer after both builds", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "electrify-repair-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (name, contents) =>
    writeFileSync(path.join(root, name), contents);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
    }).trim();
  const script = (file) => `node "${require.resolve(file)}"`;
  write(".gitignore", ".tmp/\nbuild/\n");
  write(
    "package.json",
    JSON.stringify({
      scripts: {
        "check:repair": script("./repair-check"),
        "check:prepush": script("../site/check-changed"),
        "check:ci": `${script("../check")} --ci`,
        typecheck: "node witness.cjs ok",
        lint: "node witness.cjs ok",
        "format:check": "node witness.cjs ok",
        build: "node witness.cjs build web",
        "desktop:build": "node witness.cjs build desktop",
        "test:e2e:ci": "node witness.cjs case web",
        "test:steam-input": "node witness.cjs case desktop",
      },
    }),
  );
  write(
    "witness.cjs",
    `
    const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
    const assert = require("node:assert/strict");
    const [mode, renderer, ...arguments] = process.argv.slice(2);
    if (mode === "build") {
      const directory = process.env.BUILD_PATH || "build";
      mkdirSync(directory, { recursive: true });
      writeFileSync(directory + "/renderer", renderer);
    }
    if (mode === "case") {
      const web = renderer === "web";
      const directory = web ? process.env.E2E_BUILD_DIR : process.env.STEAM_INPUT_BUILD_DIR;
      const projectName = web ? "desktop-chromium" : "deck-800-light";
      const discovery = arguments.includes("--list");
      if (!discovery) assert.equal(readFileSync(directory + "/renderer", "utf8"), renderer);
      writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE, JSON.stringify({
        suites: [{ specs: [{ file: renderer + ".spec.ts", title: "opens", tests: [{
          projectName, status: "expected", expectedStatus: "passed",
          results: discovery ? [] : [{ retry: 0, status: "passed" }],
        }] }] }],
      }));
    }
  `,
  );
  git("init", "--quiet", "--template=");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "base",
  );
  const invoke = (base) =>
    spawnSync(
      process.platform === "win32" ? "npm.cmd" : "npm",
      [
        "run",
        "--silent",
        "check:repair",
        "--",
        "--base",
        base,
        "--case",
        "web:desktop-chromium:e2e/web.spec.ts:opens",
        "--case",
        "controller:deck-800-light:e2e/desktop.spec.ts:opens",
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          ELECTRIFY_CHECK_SPLIT_BUILDS: "",
        },
        encoding: "utf8",
        windowsHide: true,
        shell: process.platform === "win32",
      },
    );
  const base = git("rev-parse", "HEAD");
  const result = invoke(base);
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stdout, /Repair checks passed/);

  const staleBase = git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.com",
    "commit-tree",
    "HEAD^{tree}",
    "-p",
    base,
    "-m",
    "advanced base",
  );
  const stale = invoke(staleBase);
  assert.equal(stale.status, 1, stale.stderr);
  assert.match(stale.stderr, /does not include the PR base/);
  assert.doesNotMatch(stale.stdout, /check:prepush/);
});
