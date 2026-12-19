const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const {
  UsageError,
  parseShotArgs,
  resolveBaseUrl,
  main,
} = require("../dev/shot");

const cwd = path.resolve("checkout");
const parse = (...argv) => parseShotArgs(argv, { cwd });

test("defaults photograph scenario 108 facilities at one small desktop size", () => {
  assert.deepEqual(parse(), {
    help: false,
    route: "/?scenario=108",
    game: true,
    view: "facilities",
    viewports: [{ width: 1280, height: undefined, label: "1280" }],
    themes: ["light"],
    clip: undefined,
    fullPage: false,
    outDir: path.join(cwd, ".tmp", "shots"),
    name: "s108-facilities",
    delay: 300,
    baseUrl: undefined,
  });
});

test("lists, inline values and flags combine", () => {
  const options = parse(
    "--scenario=4",
    "--view",
    "insights",
    "--viewports",
    "1280, 390,390,360x700",
    "--theme",
    "dark,light",
    "--clip",
    ".facilityRow:has-text('Solar')",
    "--out",
    "elsewhere",
    "--delay=0",
    "--base-url",
    "http://127.0.0.1:3000",
  );
  assert.equal(options.route, "/?scenario=4");
  assert.match(
    options.name,
    /^s4-insights-facilityrow-has-text-solar-[a-f0-9]{12}$/,
  );
  assert.deepEqual(
    options.viewports.map(({ label }) => label),
    ["1280", "390", "360x700"],
  );
  assert.deepEqual(options.viewports[2], {
    width: 360,
    height: 700,
    label: "360x700",
  });
  assert.deepEqual(options.themes, ["dark", "light"]);
  assert.equal(options.clip, ".facilityRow:has-text('Solar')");
  assert.equal(options.outDir, path.join(cwd, "elsewhere"));
  assert.equal(options.delay, 0);
  assert.equal(options.baseUrl, "http://127.0.0.1:3000");
});

test("a bare route is photographed as is; naming a view starts the game from it", () => {
  const plain = parse("--url", "/manual?page=2", "--full-page");
  assert.equal(plain.route, "/manual?page=2");
  assert.equal(plain.game, false);
  assert.equal(plain.fullPage, true);
  assert.match(plain.name, /^url-manual-page-2-[a-f0-9]{12}-full$/);
  const started = parse("--url", "/?scenario=9", "--view", "build");
  assert.equal(started.game, true);
  assert.equal(started.view, "build");
  assert.match(started.name, /^url-scenario-9-[a-f0-9]{12}-build$/);
  assert.equal(parse("--name", "Before fix!").name, "before-fix");
});

test("captures of one view get different file names unless a name is given", () => {
  // Reviewers share one checkout and one output directory: a second clip or a full-page
  // capture of the same scenario and view must not replace the first one's file.
  const names = [
    parse().name,
    parse("--clip", ".facilityRow:has-text('Solar')").name,
    parse("--clip", ".facilityRow:has-text('Wind')").name,
    parse("--full-page").name,
  ];
  assert.deepEqual(
    names.map((name) => name.replace(/-[a-f0-9]{12}$/, "")),
    [
      "s108-facilities",
      "s108-facilities-facilityrow-has-text-solar",
      "s108-facilities-facilityrow-has-text-wind",
      "s108-facilities-full",
    ],
  );
  assert.equal(parse("--clip", ".x", "--name", "before").name, "before");
});

test("default names distinguish selectors and routes with the same readable slug", () => {
  for (const [option, first, second] of [
    [
      "--clip",
      ".facilityRow:has-text('Natural Gas Combined Cycle'):nth(0)",
      ".facilityRow:has-text('Natural Gas Combined Cycle'):nth(1)",
    ],
    ["--clip", ".facilityRow > .name", ".facilityRow + .name"],
    ["--url", "/manual?a=1", "/manual/a/1"],
  ]) {
    assert.notEqual(parse(option, first).name, parse(option, second).name);
    assert.equal(parse(option, first).name, parse(option, first).name);
  }
});

test("marketing captures use their authored sizes and allow a staging directory", () => {
  assert.deepEqual(parse("--marketing"), {
    help: false,
    marketing: true,
    outDir: path.join(cwd, ".tmp/marketing"),
    baseUrl: undefined,
  });
  assert.equal(
    parse("--marketing", "--out", "review").outDir,
    path.join(cwd, "review"),
  );
  assert.equal(
    parse("--marketing", "--base-url", "http://localhost:3000").baseUrl,
    "http://localhost:3000",
  );
  for (const argv of [
    ["--theme", "dark"],
    ["--viewports", "390"],
    ["--clip", ".facilities"],
    ["--url", "/"],
    ["--full-page"],
  ]) {
    assert.throws(
      () => parse("--marketing", ...argv),
      /--marketing cannot be combined/,
    );
  }
});

test("mistakes name the option and are usage errors", () => {
  const rejected = [
    [["--view", "nowhere"], /--view must be one of/],
    [["--scenario", "abc"], /--scenario must be a whole number/],
    [["--viewports", "wide"], /--viewports entry "wide"/],
    [["--viewports", "100"], /--viewports width must be a whole number/],
    [["--theme", "sepia"], /--theme has unknown value "sepia"/],
    [["--clip", "x", "--full-page"], /cannot be combined/],
    [["--scenario", "1", "--url", "/"], /either --scenario or --url/],
    [["--url", "manual"], /--url must be a route/],
    [["--url", "//example.com"], /--url must be a route/],
    [["--url", "//electrify.invalid"], /--url must be a route/],
    [["--url", "/\\example.com"], /--url must be a route/],
    [["--url", "/\t/example.com"], /--url must be a route/],
    [["--url", "///"], /--url must be a route/],
    [["--clip"], /--clip needs a value/],
    [["--clip", "--full-page"], /--clip needs a value/],
    [["--full-page=yes"], /does not take a value/],
    [["--delay", "-5"], /--delay must be a whole number/],
    [["--wide"], /unknown option --wide/],
    [["loose"], /unexpected argument "loose"/],
  ];
  for (const [argv, message] of rejected)
    assert.throws(
      () => parse(...argv),
      (error) => error instanceof UsageError && message.test(error.message),
      argv.join(" "),
    );
});

async function withServer(run) {
  const server = http.createServer((_request, response) => response.end("ok"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await run(server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function lease(directory, port, owner) {
  const folder = path.join(directory, `port-${port}`);
  fs.mkdirSync(folder, { recursive: true });
  const token = `token${port}`;
  fs.writeFileSync(
    path.join(folder, `${token}.json`),
    JSON.stringify({
      token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      ...owner,
    }),
  );
}

test("an explicit URL wins, and an unreachable one is reported", async () => {
  await withServer(async (port) => {
    const url = `http://127.0.0.1:${port}`;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "shot-explicit-"));
    const none = path.join(root, "none");
    const resolved = await resolveBaseUrl({
      flag: `${url}/`,
      env: { E2E_BASE_URL: "http://127.0.0.1:1" },
      root,
      coordinationDir: none,
    });
    assert.deepEqual(resolved, { url, source: "--base-url" });
    assert.equal(
      (
        await resolveBaseUrl({
          env: { E2E_BASE_URL: url, BASE_URL: "http://127.0.0.1:1" },
          root,
          coordinationDir: none,
        })
      ).source,
      "E2E_BASE_URL",
    );
    assert.equal(
      (
        await resolveBaseUrl({
          env: { BASE_URL: url },
          root,
          coordinationDir: none,
        })
      ).source,
      "BASE_URL",
    );
    await assert.rejects(
      resolveBaseUrl({
        env: { E2E_BASE_URL: "http://127.0.0.1:1" },
        root,
        coordinationDir: none,
        probe: async () => false,
      }),
      /cannot reach http:\/\/127\.0\.0\.1:1 \(from E2E_BASE_URL\)/,
    );
  });
});

test("an empty explicit base URL cannot fall back to another app", async () => {
  await assert.rejects(
    resolveBaseUrl({
      flag: "",
      env: { E2E_BASE_URL: "http://127.0.0.1:1234" },
      probe: async () => true,
    }),
    /--base-url is not a URL/,
  );
});

test("base URLs under a subpath are rejected before probing", async () => {
  for (const base of [
    { flag: "https://example.com/app" },
    { env: { E2E_BASE_URL: "https://example.com/app/" } },
    { env: { BASE_URL: "https://example.com/app/nested" } },
  ]) {
    let probed = false;
    await assert.rejects(
      resolveBaseUrl({
        env: {},
        ...base,
        probe: async () => {
          probed = true;
          return true;
        },
      }),
      /must use the origin root without a subpath/,
    );
    assert.equal(probed, false);
  }
});

test("only a live server reserved by this checkout is found automatically", async () => {
  await withServer(async (port) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "shot-root-"));
    const coordinationDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "shot-lease-"),
    );
    const options = { env: {}, root, coordinationDir };
    // No reservations at all: say how to start one rather than guessing a port.
    await assert.rejects(resolveBaseUrl(options), /npm start/);

    // Another checkout's server on a live port is never used.
    lease(coordinationDir, port, { cwd: path.join(root, "other") });
    await assert.rejects(resolveBaseUrl(options), /no running app found/);

    // A dead owner's leftover reservation is ignored too.
    fs.rmSync(path.join(coordinationDir, `port-${port}`), { recursive: true });
    lease(coordinationDir, port, { cwd: root, pid: 2 ** 22 + 12345 });
    await assert.rejects(resolveBaseUrl(options), /no running app found/);

    // A live reservation here that nothing listens on is skipped; the next one is used.
    fs.rmSync(path.join(coordinationDir, `port-${port}`), { recursive: true });
    lease(coordinationDir, 1, { cwd: root });
    lease(coordinationDir, port, { cwd: root, startedAt: "2000-01-01" });
    assert.deepEqual(await resolveBaseUrl(options), {
      url: `http://127.0.0.1:${port}`,
      source: "this checkout's running server",
    });
  });
});

function shotCommand(...args) {
  return spawnSync(
    process.execPath,
    [path.resolve("scripts/dev/shot.js"), ...args],
    { encoding: "utf8", windowsHide: true },
  );
}

test("usage is printed on request, and mistakes exit with 2 before any browser starts", () => {
  const help = shotCommand("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--clip <selector>/);
  const mistake = shotCommand("--view", "nowhere");
  assert.equal(mistake.status, 2);
  assert.match(mistake.stderr, /--view must be one of[\s\S]*--help/);
});

function listTests(config, filter, env = {}) {
  const result = spawnSync(
    process.execPath,
    [
      require.resolve("@playwright/test/cli"),
      "test",
      `--config=e2e/${config}`,
      "--list",
      "--reporter=json",
      filter,
    ],
    {
      encoding: "utf8",
      maxBuffer: 20e6,
      windowsHide: true,
      // This checks discovery, not renderer artifacts. Hosted CPU jobs have no desktop build;
      // runtime browser commands keep their normal production-bundle verification.
      env: {
        ...process.env,
        GITHUB_ACTIONS: "false",
        MULTIPLAYER_BUILD_DIR: "",
        STEAM_INPUT_BUILD_DIR: "",
        ELECTRIFY_SHOT: "",
        ...env,
      },
    },
  );
  assert.ifError(result.error);
  assert.ok(result.stdout.trim(), `${config}: ${result.stderr}`);
  return { status: result.status, ...JSON.parse(result.stdout) };
}

test("the runner config makes one capture per viewport and theme, named like the files", () => {
  const request = {
    ...parse("--viewports", "1280,390,500x600", "--theme", "light,dark"),
    baseURL: "http://127.0.0.1:1",
  };
  const listing = listTests("shot.playwright.config.ts", "shot\\.run", {
    ELECTRIFY_SHOT: JSON.stringify(request),
  });
  assert.equal(listing.status, 0);
  assert.deepEqual(
    listing.suites.flatMap((suite) =>
      suite.specs.flatMap((spec) => spec.tests.map((t) => t.projectName)),
    ),
    ["1280", "390", "500x600"].flatMap((viewport) =>
      ["light", "dark"].map((theme) => `${viewport}-${theme}`),
    ),
  );
  assert.deepEqual(
    [...new Set(listing.suites.map((suite) => suite.file))],
    ["shot.run.ts"],
  );
});

test("the screenshot runner is never part of an ordinary browser suite", () => {
  // It is not a *.spec.ts, so no suite selects it. If one did, it would run in every project
  // without a request to read and fail the pull request matrix.
  for (const config of [
    "playwright.config.ts",
    "ci.playwright.config.ts",
    "production.playwright.config.ts",
    "desktop.playwright.config.ts",
    "multiplayer.playwright.config.ts",
    "steam-input.playwright.config.ts",
  ]) {
    const listing = listTests(config, "(shot|marketing)\\.run");
    assert.equal(listing.status, 1, config);
    assert.deepEqual(listing.suites, [], config);
    assert.match(listing.errors[0].message, /No tests found/, config);
  }
});

test("marketing exports select seven scenes without running ordinary captures", () => {
  const listing = listTests(
    "shot.playwright.config.ts",
    "(shot|marketing)\\.run",
    {
      ELECTRIFY_SHOT: JSON.stringify({
        ...parse("--marketing"),
        baseURL: "http://127.0.0.1:1",
      }),
    },
  );
  assert.equal(listing.status, 0);
  assert.deepEqual(
    listing.suites.flatMap((suite) =>
      suite.specs.flatMap((spec) => spec.tests.map((t) => t.projectName)),
    ),
    [
      "gameplay-preview",
      "01-grid-overview-dark",
      "02-generator-planning-light",
      "03-storage-planning-dark",
      "04-customer-programs-light",
      "05-intertie-planning-dark",
      "06-reliability-forecast-light",
    ],
  );
  assert.deepEqual(
    [...new Set(listing.suites.map((suite) => suite.file))],
    ["marketing.run.ts"],
  );
});

test("local PR shots need no preview URL and default to desktop and phone", () => {
  const options = parse("--pr", "1116", "--view", "map");
  assert.equal(options.local, true);
  assert.equal(options.pr, 1116);
  assert.deepEqual(
    options.viewports.map((v) => v.width),
    [1280, 390],
  );
  assert.deepEqual(options.themes, ["dark"]);
  assert.equal(parse("--local").local, true);
  assert.throws(
    () => parse("--local", "--base-url", "http://localhost"),
    /cannot be combined/,
  );
  assert.throws(() => parse("--pr", "0"), /--pr must/);
});

test("only reviewed captures of the clean PR head are appended and failed uploads keep both files", async (t) => {
  const { attachReviewed, LocalShotError } = require("../dev/local-shot");
  // Each foreseeable failure must be a LocalShotError, which shot.js prints as one line.
  const failure = (pattern) => (error) =>
    error instanceof LocalShotError && pattern.test(error.message);
  const options = parse("--pr", "1116", "--view", "map");
  options.outDir = fs.mkdtempSync(path.join(os.tmpdir(), "shot-review-"));
  t.after(() => fs.rmSync(options.outDir, { recursive: true, force: true }));
  const files = ["1280", "390"].map((width) =>
    path.join(options.outDir, `s108-map-${width}-dark.png`),
  );
  files.forEach((file) => fs.writeFileSync(file, "fixture"));
  const edits = [];
  const run =
    (local, remote, dirty = "", fail = false) =>
    (cmd, args) => {
      if (cmd === "git") return args[0] === "rev-parse" ? local : dirty;
      if (args[1] === "view") return remote;
      edits.push(args);
      if (fail) throw new Error("partial upload");
    };
  const attach = (execute, yes = true) =>
    attachReviewed(options, "abc", execute, async (paths) => {
      assert.deepEqual(paths, files);
      return yes;
    });
  await assert.rejects(
    attach(run("abc", "abc"), false),
    failure(/Nothing attached/),
  );
  assert.ok(files.every((file) => fs.existsSync(file)));
  const kept = `Screenshots kept in ${options.outDir}.`;
  await t.test("empty captures report the retained directory", async () => {
    fs.writeFileSync(files[0], "");
    await assert.rejects(
      attach(run("abc", "abc")),
      new LocalShotError(`Empty screenshot. ${kept}`),
    );
    assert.ok(files.every((file) => fs.existsSync(file)));
  });
  fs.writeFileSync(files[0], "fixture");
  await t.test(
    "a newly dirty checkout reports the retained directory",
    async () => {
      await assert.rejects(
        attach(run("abc", "abc", "dirty")),
        new LocalShotError(`Checkout changed during capture. ${kept}`),
      );
      assert.ok(files.every((file) => fs.existsSync(file)));
    },
  );
  await assert.rejects(
    attach(run("def", "def")),
    failure(/Checkout changed.*kept in/),
  );
  await assert.rejects(
    attach(run("abc", "def")),
    failure(/PR head differs.*kept in/),
  );
  assert.equal(edits.length, 0);
  await assert.rejects(
    attach(run("abc", "abc", "", true)),
    failure(/gh pr edit failed: partial upload.*check it before retrying/),
  );
  assert.ok(files.every((file) => fs.existsSync(file)));
  await attach(run("abc", "abc"));
  assert.deepEqual(edits[1], [
    "pr",
    "edit",
    "1116",
    "--repo",
    "toddmedema/electrify",
    "--attach",
    files[0],
    "--attach",
    files[1],
  ]);
  assert.ok(files.every((file) => !fs.existsSync(file)));
  assert.ok(
    !fs.existsSync(options.outDir),
    "the empty capture directory goes too",
  );
});

test("a failed local build is one message, not a stack trace", () => {
  const { buildLocal, LocalShotError } = require("../dev/local-shot");
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "shot-nobuild-"));
  assert.throws(
    () => buildLocal(empty, path.join(empty, "out")),
    (error) =>
      error instanceof LocalShotError &&
      /Local build failed/.test(error.message),
  );
  fs.rmSync(empty, { recursive: true, force: true });
});

test("local capture resolves built pages and assets without serving files outside the build", async (t) => {
  const { shotAsset } = await import("../../e2e/shot-asset.ts");
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "shot-build-")),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "build");
  fs.mkdirSync(path.join(root, "invite"), { recursive: true });
  const files = ["index.html", "invite/index.html", "app.js", "a b.svg"];
  for (const file of files) fs.writeFileSync(path.join(root, file), "fixture");
  fs.writeFileSync(path.join(dir, "outside"), "private");
  const asset = (route) =>
    shotAsset(root, new URL(route, "https://electrify.invalid"));
  for (const [index, route] of [
    "/?scenario=103",
    "/invite/",
    "/app.js?v=2",
    "/a%20b.svg",
  ].entries())
    assert.deepEqual(await asset(route), {
      path: path.join(root, files[index]),
    });
  assert.deepEqual(await asset("/missing.js"), { status: 404 });
  assert.deepEqual(await asset("/..%2foutside"), { status: 403 });
});

test("a dirty checkout ends --pr with one message, not a stack trace", async (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "shot-dirty-"));
  const before = process.cwd();
  t.after(() => {
    process.chdir(before);
    fs.rmSync(repo, { recursive: true, force: true });
  });
  const git = (...args) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd: repo,
    });
  git("init", "-q");
  fs.writeFileSync(path.join(repo, "tracked"), "x");
  git("add", "tracked");
  git("commit", "-qm", "init");
  fs.writeFileSync(path.join(repo, "untracked"), "x");
  process.chdir(repo);
  const lines = [];
  t.mock.method(console, "error", (...args) => lines.push(args.join(" ")));
  const status = await main(["--pr", "1118", "--view", "map"], {
    interactive: true,
  });
  assert.equal(status, 1);
  assert.equal(
    lines.join("\n"),
    "shot: Commit changes before --pr or use --local for a working copy.",
  );
  assert.doesNotMatch(lines.join("\n"), /\n\s+at /);
});
