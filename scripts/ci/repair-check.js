const { execFileSync, spawnSync } = require("node:child_process");
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
} = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const {
  configuredStep,
  parseCheckArguments,
  steps,
  workerCount,
} = require("../check");
const { assertHarnessIntact } = require("../dev/harness");

// Use check:ci’s separate renderer directories even when the repair runs on CI.
function buildDirectories() {
  const step = (id) =>
    configuredStep(
      steps.find((entry) => entry.id === id),
      false,
    );
  return {
    web: step("build").env?.BUILD_PATH || "build",
    desktop: step("desktop-build").env?.BUILD_PATH || "build",
  };
}

const runners = {
  web: {
    script: "test:e2e:ci",
    build: "build",
    env: (dirs) => ({ E2E_BUILD_DIR: dirs.web }),
  },
  "web-all": {
    script: "test:e2e:production",
    build: "build",
    env: (dirs) => ({
      E2E_BUILD_DIR: dirs.web,
      ELECTRIFY_E2E_ALL_SPECS: "1",
      // The production config still starts its own server on this port.
      E2E_BASE_URL: `http://127.0.0.1:${process.env.E2E_PORT || "3100"}`,
    }),
  },
  controller: {
    script: "test:steam-input",
    build: "desktop-build",
    env: (dirs) => ({ STEAM_INPUT_BUILD_DIR: dirs.desktop }),
  },
  multiplayer: {
    script: "test:multiplayer",
    build: "desktop-build",
    env: (dirs) => ({ MULTIPLAYER_BUILD_DIR: dirs.desktop }),
  },
  crossplay: {
    script: "test:crossplay",
    build: "desktop-build",
    env: (dirs) => ({
      CROSSPLAY_BUILD_DIR: dirs.desktop,
      CROSSPLAY_WEB_ONLY: "",
    }),
  },
  "crossplay-web": {
    script: "test:crossplay",
    build: "build",
    env: (dirs) => ({
      CROSSPLAY_BUILD_DIR: dirs.web,
      CROSSPLAY_WEB_ONLY: "1",
    }),
  },
};

function browserEnvironment(name) {
  return {
    // Match the check gate: forbid-only, trace weight, and CI-only skips.
    CI: "true",
    E2E_BASE_URL: "",
    ELECTRIFY_E2E_ALL_SPECS: "",
    ...runners[name].env(buildDirectories()),
  };
}

const usage = `Usage: npm run check:repair -- --base <PR-base-ref>
       [--suite <Jest-test-file>] [--gate <check-step>]
       [--case '<runner>:<project>:<e2e/spec.ts>:<exact title>']
       [--simulation] [--full] [--resume]

Repeat --suite, --gate and --case as needed. Select at least one affected check.
Runners: ${Object.keys(runners).join(", ")}.`;

function parseRepairArguments(args) {
  if (args.length === 1 && args[0] === "--help") return { mode: "help" };
  const { values } = parseArgs({
    args,
    options: {
      base: { type: "string" },
      suite: { type: "string", multiple: true, default: [] },
      gate: { type: "string", multiple: true, default: [] },
      case: { type: "string", multiple: true, default: [] },
      simulation: { type: "boolean" },
      full: { type: "boolean" },
      resume: { type: "boolean" },
    },
  });
  const selected =
    values.suite.length ||
    values.gate.length ||
    values.case.length ||
    values.full;
  if (!values.base?.trim() || !selected) {
    if (values.base?.trim() && values.simulation && !selected)
      throw new Error(
        "--simulation only adds npm run sim -- --all. Also select a suite, gate, case, or --full.\n" +
          usage,
      );
    throw new Error(usage);
  }
  const suite = values.suite.map((file) => {
    const normalized = path.posix.normalize(file);
    if (!/^src\/[\w./-]+\.(test|spec)\.[jt]sx?$/.test(normalized))
      throw new Error(`Use a Jest test file under src/ for --suite: ${file}`);
    return normalized;
  });
  const cases = values.case.map((selector) => {
    const match = /^([\w-]+):([\w-]+):(e2e\/[\w./-]+\.spec\.ts):(.+)$/.exec(
      selector,
    );
    if (!match || !Object.hasOwn(runners, match[1]))
      throw new Error(`Invalid browser case: ${selector}\n${usage}`);
    const [, runner, project, file, title] = match;
    return { runner, project, file, title };
  });
  const uniqueCases = [
    ...new Map(
      cases.map((wanted) => [JSON.stringify(wanted), wanted]),
    ).values(),
  ];
  const gates = [
    ...new Set([
      "types",
      "lint",
      "formatting",
      ...values.gate,
      ...cases.map(({ runner }) => runners[runner].build),
    ]),
  ];
  const check = parseCheckArguments(["--steps", gates.join(",")]);
  return {
    ...values,
    mode: "check",
    needsPort: !!(values.full || cases.length || check.needsPort),
    suite,
    cases: uniqueCases,
    gates,
  };
}

function reportedCases(suites) {
  return suites.flatMap((suite) => [
    ...suite.specs.flatMap((spec) =>
      spec.tests.map((test) => ({ spec, test })),
    ),
    ...reportedCases(suite.suites ?? []),
  ]);
}

function sameCase(entry, wanted) {
  return (
    `e2e/${entry.spec.file}` === wanted.file &&
    entry.spec.title === wanted.title &&
    entry.test.projectName === wanted.project
  );
}

function requireCase(report, wanted) {
  const cases = reportedCases(report.suites ?? []);
  if (cases.length !== 1 || !sameCase(cases[0], wanted)) {
    const found = cases
      .slice(0, 3)
      .map(
        ({ spec, test }) =>
          `${test.projectName} / e2e/${spec.file} / ${spec.title}`,
      )
      .join("; ");
    throw new Error(
      `Expected exactly one matching case for ${wanted.project} / ${wanted.file} / ${wanted.title}; selected ${cases.length}${found ? `: ${found}` : ""}.`,
    );
  }
  return cases[0].test;
}

function assertFirstAttemptPass(test, title) {
  if (
    test.expectedStatus !== "passed" ||
    test.status !== "expected" ||
    test.results.length !== 1 ||
    test.results[0].retry !== 0 ||
    test.results[0].status !== "passed"
  )
    throw new Error(
      `The selected case did not pass on its first attempt: ${title}`,
    );
}

function verifyBrowserCases(report, wanted, passed = false) {
  if (wanted.length === 1) {
    const [selected] = wanted;
    const test = requireCase(report, selected);
    if (passed) assertFirstAttemptPass(test, selected.title);
    return;
  }
  const cases = reportedCases(report.suites ?? []);
  const missing = wanted.filter(
    (selected) =>
      cases.filter((entry) => sameCase(entry, selected)).length !== 1,
  );
  if (cases.length !== wanted.length || missing.length)
    throw new Error(
      `Expected ${wanted.length} exact browser cases, selected ${cases.length}; missing or ambiguous: ${missing.map(({ title }) => title).join(", ") || "none"}.`,
    );
  if (passed)
    for (const { spec, test } of cases)
      assertFirstAttemptPass(test, spec.title);
}

function requireFirstAttemptPass(report, wanted) {
  verifyBrowserCases(report, [wanted], true);
}

function print(message) {
  process.stdout.write(`${message}\n`);
}

function commandWords(body) {
  if (typeof body !== "string" || !body.trim())
    throw new Error("Repair script is missing from the trusted package.");
  const words = [];
  let current = "";
  let quote = "";
  for (const char of body) {
    if (quote) {
      if (char === quote) quote = "";
      else current += char;
    } else if (char === "'" || char === '"') quote = char;
    else if (/\s/.test(char)) {
      if (current) words.push(current);
      current = "";
    } else current += char;
  }
  if (quote) throw new Error("Repair script has an unfinished quote.");
  if (current) words.push(current);
  return words;
}

function trustedNode(script, args) {
  const harness = process.env.ELECTRIFY_REPAIR_HARNESS;
  if (!harness) return null;
  const root = path.resolve(harness);
  assertHarnessIntact(root, process.env.ELECTRIFY_REPAIR_HARNESS_SHA);
  const scripts = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  ).scripts;
  const words = commandWords(scripts?.[script]);
  const [command, file, ...rest] = words;
  if (
    command !== "node" ||
    !file ||
    path.isAbsolute(file) ||
    file.split(/[\\/]/).includes("..")
  )
    throw new Error(`Repair cannot run ${script} from the candidate checkout.`);
  return [path.join(root, file), ...rest, ...args];
}

function npm(script, args = [], env = {}) {
  const trusted = trustedNode(script, args);
  print(
    `\n> npm run ${script}${args.length ? " -- " : ""}${args.map((arg) => JSON.stringify(arg)).join(" ")}`,
  );
  const result = spawnSync(
    process.execPath,
    trusted || [
      process.env.npm_execpath,
      "run",
      script,
      ...(args.length ? ["--", ...args] : []),
    ],
    {
      stdio: "inherit",
      env: { ...process.env, ...env },
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${script} failed (${result.signal ?? result.status}).`);
}

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  }).trim();
}

function cleanCandidate(baseRef) {
  if (git("status", "--porcelain", "--untracked-files=normal"))
    throw new Error(
      "Commit the repair and use a clean worktree before validating it.",
    );
  const head = git("rev-parse", "HEAD");
  const base = git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${baseRef}^{commit}`,
  );
  return { head, base };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Playwright greps the file, describes, title, and tags joined by spaces.
// Anchor the leaf title so "save" does not also run "save the game".
// Option tags are appended after the title, so a trailing @tag is allowed.
// requireCase still rejects a different title that only adds that tag.
function grepPattern(title) {
  return `(?:^|\\s)${escapeRegex(title)}(?:\\s@\\S+)*$`;
}

function browserSelection(wanted) {
  return [
    `(?:^|[/\\\\])${escapeRegex(wanted.file)}$`,
    `--project=${wanted.project}`,
    `--grep=${grepPattern(wanted.title)}`,
  ];
}

function browserBatches(cases) {
  const batches = new Map();
  for (const wanted of cases) {
    const { runner, project, file } = wanted;
    const key = JSON.stringify([runner, project, file]);
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(wanted);
  }
  return [...batches.values()];
}

function runBrowserBatch(wanted, directory) {
  mkdirSync(directory);
  const [{ runner, project, file }] = wanted;
  print(
    `\nChecking ${runner} / ${project} / ${file}: ${wanted.map(({ title }) => title).join(", ")}`,
  );
  const { script } = runners[runner];
  const selection = browserSelection(wanted[0]);
  selection[2] = `--grep=${wanted.map(({ title }) => `(?:${grepPattern(title)})`).join("|")}`;
  const listReport = path.join(directory, "selection.json");
  const runReport = path.join(directory, "results.json");
  const browserEnv = browserEnvironment(runner);
  npm(script, [...selection, "--list", "--reporter=json"], {
    ...browserEnv,
    PLAYWRIGHT_JSON_OUTPUT_FILE: listReport,
  });
  verifyBrowserCases(JSON.parse(readFileSync(listReport, "utf8")), wanted);

  const reporter = runner.startsWith("web")
    ? "list,json,./e2e/expected-error.reporter.ts"
    : "list,json";
  npm(
    script,
    [
      ...selection,
      "--retries=0",
      "--workers=1",
      `--output=${path.join(directory, "artifacts")}`,
      `--reporter=${reporter}`,
    ],
    { ...browserEnv, PLAYWRIGHT_JSON_OUTPUT_FILE: runReport },
  );
  verifyBrowserCases(JSON.parse(readFileSync(runReport, "utf8")), wanted, true);
}

function runJestSuites(suites, reports) {
  const output = path.join(reports, "jest.json");
  npm("test:once", [
    "--runTestsByPath",
    ...suites,
    `--maxWorkers=${workerCount(process.env)}`,
    "--json",
    `--outputFile=${output}`,
  ]);
  const report = JSON.parse(readFileSync(output, "utf8"));
  if (report.success !== true)
    throw new Error(`Jest reported a failure in ${output}.`);
  const passing = new Set(
    report.testResults
      .filter(
        ({ status, assertionResults }) =>
          status === "passed" &&
          assertionResults.some((test) => test.status === "passed"),
      )
      .map(({ name }) => realpathSync(name)),
  );
  for (const suite of suites) {
    if (!passing.has(realpathSync(suite)))
      throw new Error(`Jest ran no passing tests in ${suite}. See ${output}.`);
  }
}

function main(args) {
  const options = parseRepairArguments(args);
  if (options.mode === "help") {
    print(usage);
    return;
  }
  const { head, base } = cleanCandidate(options.base);
  try {
    git("merge-base", "--is-ancestor", base, head);
  } catch (error) {
    if (error.status !== 1) throw error;
    throw new Error(
      `The candidate does not include the PR base ${options.base}. Integrate the base before validating.`,
    );
  }
  print(`Repair candidate ${head}\nPR base ${options.base} at ${base}`);
  npm("check:prepush", [base]);
  const checkArgs = options.full ? [] : ["--steps", options.gates.join(",")];
  if (options.resume) checkArgs.push("--resume");
  npm("check:ci", checkArgs, { ELECTRIFY_CHECK_SPLIT_BUILDS: "1" });
  let reports;
  if (options.suite.length || options.cases.length) {
    const root = path.resolve(".tmp");
    mkdirSync(root, { recursive: true });
    reports = mkdtempSync(path.join(root, "repair-"));
    print(`Focused check evidence written to ${reports}`);
  }
  if (options.suite.length) runJestSuites(options.suite, reports);
  if (options.simulation) npm("sim", ["--all"]);
  for (const [index, wanted] of browserBatches(options.cases).entries())
    runBrowserBatch(wanted, path.join(reports, String(index + 1)));
  const current = cleanCandidate(options.base);
  if (current.head !== head || current.base !== base)
    throw new Error(
      "The candidate or PR base changed during validation. Rerun on the revision to be pushed.",
    );
  print(`\nRepair checks passed for ${head} against ${base}.`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  parseRepairArguments,
  requireCase,
  requireFirstAttemptPass,
  browserEnvironment,
  browserBatches,
  browserSelection,
  verifyBrowserCases,
  grepPattern,
  buildDirectories,
};
