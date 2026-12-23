const assert = require("node:assert/strict");
const test = require("node:test");
const { execFileSync, spawnSync } = require("node:child_process");
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  appendFileSync,
  copyFileSync,
  cpSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { configuredStep, steps } = require("../check");
const { writeHarnessManifest } = require("../dev/harness");
const {
  browserEnvironment,
  browserBatches,
  verifyBrowserCases,
  browserSelection,
  grepPattern,
  parseRepairArguments,
  buildDirectories,
  requireCase,
  requireFirstAttemptPass,
  verifyVisualAssertion,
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
    "crossplay:desktop-chromium:e2e/crossplay.spec.ts:Steam hosts cross-play through TURN (simulated)",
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

test("hosted repair rejects broad suites while preserving focused and local checks", () => {
  const base = ["--base", "origin/master"];
  const browser = [
    "--case",
    `web:${wanted.project}:${wanted.file}:${wanted.title}`,
  ];
  const hosted = { ELECTRIFY_REPAIR_HARNESS: "/sealed" };
  for (const flags of [
    ["--full", ...browser],
    ["--simulation", "--suite", "src/Store.test.ts"],
    ["--gate", "tests"],
    ["--gate=simulations"],
    ["--gate", "browser,lint"],
    ["--gate", "lint", "--gate", "multiplayer"],
    ["--gate=steam-input"],
  ]) {
    assert.throws(
      () => parseRepairArguments([...base, ...flags], hosted),
      /Hosted repair uses focused checks; GitHub runs the full suite/,
    );
    assert.doesNotThrow(() => parseRepairArguments([...base, ...flags], {}));
  }
  const selected = parseRepairArguments(
    [
      ...base,
      ...browser,
      "--jest-case",
      "src/capacity.sim.test.ts:capacity restores supply",
      "--suite",
      "src/Store.test.ts",
      "--gate",
      "bundle",
      "--resume",
    ],
    hosted,
  );
  assert.deepEqual(selected.gates, [
    "types",
    "lint",
    "formatting",
    "bundle",
    "build",
  ]);
  assert.deepEqual(selected.cases, [wanted]);
  assert.equal(selected.jestCases[0].runner, "sim");
  assert.deepEqual(selected.suite, ["src/Store.test.ts"]);
  assert.equal(selected.resume, true);
  assert.doesNotThrow(() =>
    parseRepairArguments([...base, "--gate", "build"], hosted),
  );
});

test("the sealed hosted entry point rejects a broad plan before running candidate checks", (t) => {
  const checkout = path.resolve(__dirname, "../..");
  const harness = mkdtempSync(
    path.join(tmpdir(), "electrify-focused-harness-"),
  );
  t.after(() => rmSync(harness, { recursive: true, force: true }));
  cpSync(path.join(checkout, "scripts"), path.join(harness, "scripts"), {
    recursive: true,
  });
  copyFileSync(
    path.join(checkout, "package.json"),
    path.join(harness, "package.json"),
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(harness, "scripts/dev/run.js"),
      "repair",
      "--base",
      "a".repeat(40),
      "--full",
    ],
    {
      cwd: checkout,
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        ELECTRIFY_REPAIR_HARNESS: harness,
        ELECTRIFY_REPAIR_HARNESS_SHA: writeHarnessManifest(harness),
      },
      encoding: "utf8",
      timeout: 30000,
    },
  );
  assert.equal(result.status, 1, result.error?.message || result.stdout);
  assert.match(
    result.stderr,
    /Hosted repair uses focused checks; GitHub runs the full suite/,
  );
  assert.doesNotMatch(result.stdout, /Repair candidate|check:prepush/);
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

test("a browser batch keeps runner, file and project isolation and rejects any missing or retried case", () => {
  const another = { ...wanted, title: "switches between connected regions" };
  const otherProject = { ...wanted, project: "desktop-chromium" };
  const otherRunner = { ...wanted, runner: "web-all" };
  const otherFile = { ...wanted, file: "e2e/map-3d.spec.ts" };
  assert.deepEqual(
    browserBatches([wanted, otherProject, another, otherRunner, otherFile]),
    [[wanted, another], [otherProject], [otherRunner], [otherFile]],
  );
  const combined = {
    suites: [...report().suites, ...report({ title: another.title }).suites],
  };
  assert.doesNotThrow(() =>
    verifyBrowserCases(combined, [wanted, another], true),
  );
  assert.throws(
    () => verifyBrowserCases(report(), [wanted, another]),
    /missing or ambiguous/,
  );
  const retried = {
    suites: [
      ...report().suites,
      ...report({
        title: another.title,
        results: [{ retry: 1, status: "passed" }],
      }).suites,
    ],
  };
  assert.throws(
    () => verifyBrowserCases(retried, [wanted, another], true),
    /did not pass on its first attempt/,
  );
});

function repairFixture(t) {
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
  mkdirSync(path.join(root, "e2e"));
  write("e2e/web.spec.ts", "// committed assertion input\n");
  write("package-lock.json", "{}");
  write("layout", "covered");
  write(
    "package.json",
    JSON.stringify({
      scripts: {
        "check:repair": script("./repair-check"),
        "check:prepush": script("../site/check-changed"),
        "compatibility:generate": "node witness.cjs manifest",
        "check:ci": `${script("../check")} --ci`,
        typecheck: "node witness.cjs ok",
        lint: "node witness.cjs ok",
        "format:check": "node witness.cjs ok",
        build: "node witness.cjs build web",
        "desktop:build": "node witness.cjs build desktop",
        "test:e2e:ci": "node witness.cjs case web",
        "test:e2e:production": "node witness.cjs case production",
        "test:once": script("jest/bin/jest"),
        "test:sim": `${script("jest/bin/jest")} --testMatch="**/src/**/*.sim.test.{ts,tsx}"`,
        "test:steam-input": "node witness.cjs case desktop",
      },
    }),
  );
  write(
    "witness.cjs",
    `
    const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
    const assert = require("node:assert/strict");
    const [mode, renderer, ...args] = process.argv.slice(2);
    if (mode === "build") {
      const directory = process.env.BUILD_PATH || "build";
      mkdirSync(directory, { recursive: true });
      writeFileSync(directory + "/renderer", renderer);
    }
    if (mode === "manifest") {
      mkdirSync(".tmp", { recursive: true });
      writeFileSync(".tmp/manifest-ready", "ready");
    }
    if (mode === "case") {
      assert.equal(readFileSync(".tmp/manifest-ready", "utf8"), "ready");
      const web = renderer !== "desktop";
      if (renderer === "production") {
        assert.equal(process.env.ELECTRIFY_E2E_ALL_SPECS, "1");
        assert.equal(process.env.E2E_BASE_URL, "http://127.0.0.1:43919");
      }
      const directory = web ? process.env.E2E_BUILD_DIR : process.env.STEAM_INPUT_BUILD_DIR;
      const projectName = web ? "desktop-chromium" : "deck-800-light";
      const discovery = args.includes("--list");
      if (!discovery) assert.equal(readFileSync(directory + "/renderer", "utf8"), web ? "web" : "desktop");
      const grep = new RegExp(args.find((arg) => arg.startsWith("--grep=")).slice(7));
      const titles = renderer === "desktop"
        ? ["opens", "opens another panel", "unused test"]
        : ["opens", "static skip", "runtime skip", "layout", "setup fails"];
      const specs = titles.filter((title) => grep.test("e2e/" + renderer + ".spec.ts " + title));
      if (renderer === "desktop") assert.deepEqual(specs, ["opens", "opens another panel"]);
      writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE, JSON.stringify({
        suites: [{ specs: specs.map((title) => {
          const skipped = title === "static skip" || (!discovery && title === "runtime skip");
          const layout = title === "layout";
          const setupFails = title === "setup fails";
          const fails = !discovery && (setupFails || (layout && readFileSync("layout", "utf8") !== "clear"));
          const error = fails ? {
            message: setupFails ? "browser failed to start" : "Error: expect(received).toBe(expected)",
          } : undefined;
          if (fails) process.exitCode = 1;
          const steps = layout ? [{ title: "caption clears the header", error }] : [];
          return { file: renderer + ".spec.ts", title, tests: [{
            projectName,
            status: skipped ? "skipped" : fails ? "unexpected" : "expected",
            expectedStatus: skipped ? "skipped" : "passed",
            results: discovery ? [] : [{
              retry: 0, status: skipped ? "skipped" : fails ? "failed" : "passed",
              error, errors: fails ? [error] : [], steps,
              attachments: layout && !fails ? [{ name: "repair-proof:caption clears the header" }] : [],
            }],
          }] };
        }) }],
      }));
    }
  `,
  );
  write(
    "jest.config.cjs",
    `module.exports = { testEnvironment: ${JSON.stringify(require.resolve("jest-environment-node"))} }`,
  );
  mkdirSync(path.join(root, "src"));
  write("src/active.test.js", "test('runs', () => expect(true).toBe(true));");
  write("src/skipped.test.js", "test.skip('skips', () => {});");
  const regression = `
    const { readFileSync } = require('node:fs');
    describe('capacity', () => {
      test('restores supply (real)', () => {
        const reserve = readFileSync('layout', 'utf8') === 'clear' ? 20 : 0;
        expect(reserve).toBe(20);
      });
      test('restores supply (similar)', () => { throw new Error('not selected'); });
      test.skip('restores supply (skip)', () => {});
    });
  `;
  write(
    "src/capacity.test.js",
    regression.replace(
      "test('restores supply (real)', () => {",
      "test('restores supply (real)', async () => { await new Promise((resolve) => setImmediate(resolve));",
    ),
  );
  write(
    "src/capacity.sim.test.ts",
    regression.replace(
      "expect(reserve).toBe(20)",
      'expect("same setup").toMatchSnapshot(); expect(reserve).toBe(20)',
    ),
  );
  write(
    "src/broken-hook.test.js",
    `
    beforeEach(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      expect(0).toBe(20);
    });
    test('restores supply', () => {});
  `,
  );
  mkdirSync(path.join(root, "src", "__snapshots__"));
  write(
    "src/__snapshots__/capacity.sim.test.ts.snap",
    '// Jest Snapshot v1, https://goo.gl/fbAQLP\n\nexports[`capacity restores supply (real) 1`] = `"same setup"`;\n',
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
  const invoke = (base, args) =>
    spawnSync(
      process.platform === "win32" ? "npm.cmd" : "npm",
      ["run", "--silent", "check:repair", "--", "--base", base, ...args],
      {
        cwd: root,
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          ELECTRIFY_CHECK_SPLIT_BUILDS: "",
          E2E_PORT: "43919",
          E2E_BASE_URL: "http://127.0.0.1:43920",
        },
        encoding: "utf8",
        windowsHide: true,
        shell: process.platform === "win32",
      },
    );
  return { git, invoke, write, root, base: git("rev-parse", "HEAD") };
}

test("the repair CLI serves each case from the correct renderer after both builds", (t) => {
  const { git, invoke, base } = repairFixture(t);
  const cases = [
    "--case",
    "web-all:desktop-chromium:e2e/production.spec.ts:opens",
    "--case",
    "web:desktop-chromium:e2e/web.spec.ts:opens",
    "--case",
    "controller:deck-800-light:e2e/desktop.spec.ts:opens",
    "--case",
    "controller:deck-800-light:e2e/desktop.spec.ts:opens another panel",
  ];
  const result = invoke(base, cases);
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
  const stale = invoke(staleBase, cases);
  assert.equal(stale.status, 1, stale.stderr);
  assert.match(stale.stderr, /does not include the PR base/);
  assert.doesNotMatch(stale.stdout, /check:prepush/);
});

test("the repair CLI needs actual passing Jest tests in each selected suite", (t) => {
  const { invoke, base } = repairFixture(t);
  const active = ["--suite", "src/active.test.js"];
  const passed = invoke(base, active);
  assert.equal(passed.status, 0, passed.stderr || passed.error?.message);

  const skipped = invoke(base, [...active, "--suite", "src/skipped.test.js"]);
  assert.equal(skipped.status, 1, skipped.stderr);
  assert.match(skipped.stderr, /no passing tests in src\/skipped\.test\.js/i);
  assert.doesNotMatch(skipped.stdout, /Repair checks passed/);
  const directory = /^Focused check evidence written to (.+)$/m.exec(
    skipped.stdout,
  )?.[1];
  assert(directory, skipped.stdout);
  const evidence = JSON.parse(
    readFileSync(path.join(directory, "jest.json"), "utf8"),
  );
  assert.equal(
    evidence.success,
    true,
    "Jest itself accepted the skipped suite",
  );
  assert.equal(evidence.numPassedTests, 1);
  assert.equal(evidence.numPendingTests, 1);
});

test("the full repair CLI rejects wrong and skipped browser projects before broad gates", (t) => {
  const { invoke, base } = repairFixture(t);
  for (const [selector, failure, builds] of [
    ["web:wrong:e2e/web.spec.ts:opens", /matching case/, 0],
    ["web:desktop-chromium:e2e/web.spec.ts:nonexistent", /selected 0/, 0],
    [
      "web:desktop-chromium:e2e/web.spec.ts:static skip",
      /case is skipped on/,
      0,
    ],
    [
      "web:desktop-chromium:e2e/web.spec.ts:runtime skip",
      /did not pass on its first attempt/,
      1,
    ],
  ]) {
    const result = invoke(base, ["--full", "--case", selector]);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, failure);
    assert.equal(
      result.stdout.match(/> npm run check:ci/g)?.length ?? 0,
      builds,
    );
    assert.doesNotMatch(result.stderr, /Starting Types|Starting Tests/);
  }
});

test("visual reproduction records the intended red assertion and checks it on a green revision", (t) => {
  const { git, invoke, write, base } = repairFixture(t);
  const step = "caption clears the header";
  const browser = ["--case", "web:desktop-chromium:e2e/web.spec.ts:layout"];
  const setupFailure = invoke(base, [
    "--case",
    "web:desktop-chromium:e2e/web.spec.ts:setup fails",
    "--reproduce",
    step,
  ]);
  assert.match(
    setupFailure.stderr,
    /named Playwright assertion step to fail once/,
  );
  assert.equal(setupFailure.status, 1, setupFailure.stdout);
  assert.doesNotMatch(setupFailure.stdout, /Regression reproduced/);
  const red = invoke(base, [...browser, "--reproduce", step]);
  assert.equal(red.status, 0, red.stderr || red.error?.message);
  const receipt = /^Regression reproduced at [a-f0-9]+: (.+)$/m.exec(
    red.stdout,
  )?.[1];
  assert(receipt, red.stdout);
  assert.doesNotMatch(red.stderr, /Starting Types|Starting Tests/);
  const sameHead = invoke(base, [...browser, "--visual-repro", receipt]);
  assert.equal(sameHead.status, 1);
  assert.match(sameHead.stderr, /Invalid regression proof/);

  const commit = (file) =>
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
      "change",
      file,
    );
  write("layout", "clear");
  commit("layout");
  const green = invoke(base, [...browser, "--visual-repro", receipt]);
  assert.equal(green.status, 0, green.stderr || green.error?.message);
  assert.match(green.stdout, /Repair checks passed/);

  write("e2e/web.spec.ts", "// changed assertion\n");
  commit("e2e/web.spec.ts");
  const changedTest = invoke(base, [...browser, "--visual-repro", receipt]);
  assert.equal(changedTest.status, 1);
  assert.match(changedTest.stderr, /Test inputs or runtime changed/);
  assert.doesNotMatch(changedTest.stdout, /> npm run check:ci/);

  git("reset", "--hard", "HEAD^");
  appendFileSync(path.join(path.dirname(receipt), "results.json"), " ");
  const tampered = invoke(base, [...browser, "--visual-repro", receipt]);
  assert.equal(tampered.status, 1);
  assert.match(tampered.stderr, /results do not match the proof/);
});

test("a green case cannot skip the named visual assertion", () => {
  const attempt = {
    retry: 0,
    status: "passed",
    steps: [{ title: "caption clears the header" }],
  };
  assert.throws(
    () =>
      verifyVisualAssertion(
        { results: [attempt] },
        "caption clears the header",
        false,
      ),
    /named Playwright assertion step to run and pass/,
  );
});

test("focused Jest suites and exact cases fail before any broad gates", (t) => {
  const { invoke, base } = repairFixture(t);
  for (const [flags, pattern] of [
    [["--suite", "src/skipped.test.js"], /no passing tests/],
    [
      ["--jest-case", "src/capacity.test.js:capacity does not exist"],
      /exactly one Jest case to run and pass/,
    ],
    [
      [
        "--jest-case",
        "src/capacity.sim.test.ts:capacity restores supply (skip)",
      ],
      /exactly one Jest case to run and pass/,
    ],
  ]) {
    const result = invoke(base, ["--full", ...flags]);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, pattern);
    assert.doesNotMatch(result.stdout, /> npm run check:ci/);
  }
});

test("the repair CLI records exact red and green for both Jest profiles", (t) => {
  const { git, invoke, write, root, base } = repairFixture(t);
  const fixture = (file) => [
    "--jest-case",
    `${file}:capacity restores supply (real)`,
  ];
  const pattern = /^Regression reproduced at [a-f0-9]+: (.+)$/m;
  const redProof = "--reproduce";
  const bug = "Received: 0";
  for (const [args, line] of [
    [["--jest-case", "src/broken-hook.test.js:restores supply"], bug],
    [fixture("src/capacity.test.js"), "unrelated assertion"],
  ]) {
    const rejected = invoke(base, [...args, redProof, line]);
    assert.equal(rejected.status, 1);
    assert.match(
      rejected.stderr,
      /fail in its test body with the selected assertion/,
    );
    assert.doesNotMatch(rejected.stdout, pattern);
  }

  const inputs = ["src/capacity.test.js", "src/capacity.sim.test.ts"];
  const receipts = inputs.map((file, index) => {
    const red = invoke(base, [...fixture(file), redProof, bug]);
    assert.equal(red.status, 0, red.stderr || red.error?.message);
    assert.match(
      red.stdout,
      index ? /> npm run test:sim/ : /> npm run test:once/,
    );
    assert.doesNotMatch(red.stdout, /> npm run check:ci/);
    const receipt = pattern.exec(red.stdout)?.[1];
    assert(receipt, red.stdout);
    return receipt;
  });

  const commit = (file) =>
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
      "change",
      file,
    );
  write("layout", "clear");
  commit("layout");
  const green = invoke(
    base,
    inputs.flatMap((file, index) => [
      ...fixture(file),
      "--proof",
      receipts[index],
    ]),
  );
  assert.equal(green.status, 0, green.stderr || green.error?.message);
  const gate = green.stdout.indexOf("> npm run check:ci");
  assert(gate > green.stdout.indexOf("> npm run test:once"));
  assert(gate > green.stdout.indexOf("> npm run test:sim"));
  assert.match(green.stdout, /Repair checks passed/);

  // The managed harness is materialized outside the candidate tree without
  // candidate dependencies. Its verifier must not load an async-source parser.
  const harness = mkdtempSync(
    path.join(tmpdir(), "electrify-async-proof-harness-"),
  );
  t.after(() => rmSync(harness, { recursive: true, force: true }));
  for (const [directory, file] of [
    ["ci", "repair-check.js"],
    ["dev", "harness.js"],
    ["dev", "trusted-script.js"],
  ]) {
    const parent = path.join(harness, "scripts", directory);
    mkdirSync(parent, { recursive: true });
    copyFileSync(
      path.join(__dirname, "..", directory, file),
      path.join(parent, file),
    );
  }
  // This tests the evidence verifier only. The check runner has its own
  // toolchain and dependency lookup, which are unrelated to async receipts.
  writeFileSync(
    path.join(harness, "scripts", "check.js"),
    "module.exports = {};",
  );

  const managed = (reportPath, file, red = "") =>
    spawnSync(
      process.execPath,
      [
        "-e",
        `const [runner, report, file, red] = process.argv.slice(1);
          const { verifyJestCase } = require(runner);
          verifyJestCase(JSON.parse(require("node:fs").readFileSync(report,"utf8")),
            {file, title: "capacity restores supply (real)"}, red);`,
        path.join(harness, "scripts", "ci", "repair-check.js"),
        reportPath,
        file,
        red,
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          NODE_PATH: "",
          ELECTRIFY_REPAIR_HARNESS: harness,
        },
        encoding: "utf8",
      },
    );
  const managedAsync = managed(
    path.join(path.dirname(receipts[0]), "results.json"),
    inputs[0],
    bug,
  );
  assert.equal(managedAsync.status, 1, managedAsync.stderr);
  assert.match(
    managedAsync.stderr,
    /async Jest proof needs local source inspection/,
  );
  const managedSync = managed(
    path.join(path.dirname(receipts[1]), "results.json"),
    inputs[1],
    bug,
  );
  assert.equal(managedSync.status, 0, managedSync.stderr);
  const evidence = /^Focused check evidence written to (.+)$/m.exec(
    green.stdout,
  )?.[1];
  assert(evidence, green.stdout);
  const managedGreen = managed(
    path.join(evidence, "jest-1", "results.json"),
    inputs[0],
  );
  assert.equal(managedGreen.status, 0, managedGreen.stderr);

  const snapshot = "src/__snapshots__/capacity.sim.test.ts.snap";
  write(snapshot, "// altered expected output");
  commit(snapshot);
  const changed = invoke(base, [...fixture(inputs[1]), "--proof", receipts[1]]);
  assert.equal(changed.status, 1);
  assert.match(changed.stderr, /Test inputs or runtime changed/);
  assert.doesNotMatch(changed.stdout, /> npm run check:ci/);
});
