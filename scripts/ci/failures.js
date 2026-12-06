#!/usr/bin/env node
/**
 * Summarize why a pull request's CI failed, so an agent can fix it without reading raw logs.
 *
 *   npm run ci:failures                 latest Test Code run for this branch
 *   npm run ci:failures -- 561          latest run for pull request 561
 *   npm run ci:failures -- --run 39059574529
 *
 * Prints each failed job and step, the failing gates, tests and assertion messages, and how to
 * reproduce them locally. Exits 0 when the run passed, 1 when it failed, and 2 while it runs.
 */
const { execFileSync } = require("node:child_process");

const workflow = "Test Code";
const repository = "toddmedema/electrify";

function print(line = "") {
  process.stdout.write(`${line}\n`);
}

function gh(args) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
}

// `gh run view --log-failed` prints "job<TAB>step<TAB>[timestamp ]text" per line.
function parseLine(line) {
  const [job, , ...rest] = line.split("\t");
  const text = rest
    .join("\t")
    .replace(/^﻿?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "")
    // eslint-disable-next-line no-control-regex -- strip ANSI colors from runner logs
    .replace(/\u001b\[[\d;]*m|\^\[\[[\d;]*m/g, "")
    .replace(/^##\[(notice|warning)\]/, "")
    .trimEnd();
  return { job, text };
}

function summarize(log) {
  const jobs = new Map();
  const entry = (job) => {
    if (!jobs.has(job))
      jobs.set(job, { gates: [], tests: [], flaky: [], errors: [] });
    return jobs.get(job);
  };
  const add = (list, value) => {
    if (!list.includes(value)) list.push(value);
  };
  // "failed" or "flaky" headings in a Playwright summary, followed by indented test titles.
  let section;
  let excerpt = 0;
  let previous;
  for (const line of log.split(/\r?\n/)) {
    if (!line.includes("\t")) continue;
    const { job, text } = parseLine(line);
    const found = entry(job);
    if (job !== previous) [previous, section, excerpt] = [job, undefined, 0];
    const trimmed = text.trim();
    const heading = /^\d+ (failed|flaky|skipped|passed|did not run)/.exec(
      trimmed,
    );
    if (heading) {
      [section, excerpt] = [heading[1], 0];
      continue;
    }
    if (section && /^(\[[\w-]+\] › )?e2e[\\/]\S+\.spec\.ts:\d+/.test(trimmed)) {
      const title = trimmed.replace(/\\/g, "/").replace(/ +$/, "");
      if (section === "failed") add(found.tests, title);
      if (section === "flaky") add(found.flaky, title);
      continue;
    }
    section = undefined;
    const gate = /^(.+): FAILED$/.exec(trimmed);
    if (gate) add(found.gates, gate[1]);
    else if (/^Network failure: /.test(trimmed)) add(found.errors, trimmed);
    // Jest prints "FAIL <suite>"; the bundle and benchmark gates print "FAIL <metric> ...".
    else if (
      /^[·.]*FAIL (src\/\S+\.(test|spec)\.\w+)(?: \([\d.]+ s\))?$/.test(trimmed)
    )
      add(found.tests, trimmed.match(/FAIL (\S+)/)[1]);
    else if (/^FAIL /.test(trimmed)) add(found.errors, trimmed);
    else if (/^(Shrink the bundle|Bundle size regressed)/.test(trimmed))
      add(found.errors, trimmed);
    else if (/^● (?!Console)/.test(trimmed)) add(found.tests, trimmed.slice(2));
    else if (/^✖ /.test(trimmed) && !/^✖ (failing tests|\d+)/.test(trimmed))
      add(found.tests, trimmed.slice(2));
    // Playwright repeats each failed title as "1) [project] › ..." above its error.
    if (/^\d+\) (\[|e2e)/.test(trimmed)) continue;
    if (
      /^(Error(?! Context)|TypeError|AssertionError)\b|^thrown:|^expect\(|(?:Test|Worker teardown) timeout|Timeout \d+ms exceeded/.test(
        trimmed,
      )
    )
      excerpt = 6;
    if (excerpt > 0 && trimmed && !trimmed.startsWith("##[error]")) {
      // A failed DOM matcher can print the entire application on one line.
      add(
        found.errors,
        trimmed.length > 500 ? trimmed.slice(0, 500) + "…" : trimmed,
      );
      excerpt--;
    }
    // Annotations repeat Playwright titles; keep only other runner errors, such as timeouts.
    const annotation = /^##\[error\]\s*(.*)$/.exec(trimmed);
    if (annotation && !/exit code \d+\.$|^\d+\) (\[|e2e)/.test(annotation[1]))
      add(found.errors, annotation[1]);
  }
  for (const [job, found] of jobs)
    if (
      !found.gates.length &&
      !found.tests.length &&
      !found.flaky.length &&
      !found.errors.length
    )
      jobs.delete(job);
  return jobs;
}

/**
 * Turn failed suite names into commands that preserve their coverage and renderer gates.
 * Native-window failures stay CI-only; browser retries rebuild web after desktop suites.
 */
function reproduce(tests) {
  const commands = new Set();
  const browserCommands = new Set();
  for (const test of tests) {
    if (/^src\/.*\.(test|spec)\.[jt]sx?$/.test(test)) {
      // Preserve instrumentation, coverage floors and suite interactions. An isolated
      // test:once pass is not evidence for a covered-unit failure.
      commands.add(
        `npm run check -- --steps ${test.includes(".sim.test.") ? "simulations" : "tests"}`,
      );
      continue;
    }
    const match = /^(?:\[([\w-]+)\] › )?(e2e\/[\w.-]+\.spec\.ts):(\d+)/.exec(
      test,
    );
    if (!match) continue;
    const [, project, spec, line] = match;
    if (project === "electron")
      commands.add(
        `${spec}:${line} runs only in CI (native windows); read its trace in the diagnostics artifact`,
      );
    else if (["e2e/steam-input.spec.ts", "e2e/couch.spec.ts"].includes(spec))
      commands.add("npm run check -- --steps steam-input");
    else if (["e2e/multiplayer.spec.ts", "e2e/mods.spec.ts"].includes(spec))
      commands.add("npm run check -- --steps multiplayer");
    else {
      browserCommands.add(
        `npm run test:e2e:production -- ${spec}:${line}${project ? ` --project=${project}` : ""}`,
      );
    }
  }
  // Desktop-renderer gates leave a desktop build in build/. Rebuild web after them,
  // regardless of the order in which the failed jobs/tests appeared in the log.
  return [
    ...commands,
    ...(browserCommands.size ? ["npm run build", ...browserCommands] : []),
  ];
}

function scopedRunArgs(repository, branch, head) {
  return [
    "api",
    "--method",
    "GET",
    `repos/${repository}/actions/workflows/workflow.yml/runs`,
    "-f",
    "event=pull_request",
    "-f",
    `head_sha=${head}`,
    "-f",
    `branch=${branch}`,
    "-F",
    "per_page=100",
  ];
}

function scopedRun(runs, pr, head) {
  return runs.find(
    (run) =>
      run.head_sha === head &&
      run.event === "pull_request" &&
      run.pull_requests?.some(
        (linked) =>
          String(linked.number) === String(pr) && linked.head?.sha === head,
      ),
  );
}

function snapshotRun(argv) {
  const [, pr, head] = argv;
  if (
    argv.length !== 3 ||
    !/^[1-9][0-9]*$/.test(pr) ||
    !/^[a-f0-9]{40}$/.test(head) ||
    process.env.GH_REPO !== repository
  )
    throw new Error(
      "Scoped CI triage requires Electrify, a PR number and its full head SHA",
    );
  const pull = JSON.parse(
    gh([
      "pr",
      "view",
      pr,
      "--json",
      "headRefName,headRefOid,state,isCrossRepository,isDraft",
    ]),
  );
  if (
    pull.headRefOid !== head ||
    pull.state !== "OPEN" ||
    pull.isCrossRepository !== false ||
    pull.isDraft !== false ||
    typeof pull.headRefName !== "string" ||
    !pull.headRefName
  )
    throw new Error("Scoped CI triage snapshot changed");
  const { workflow_runs } = JSON.parse(
    gh(scopedRunArgs(repository, pull.headRefName, head)),
  );
  const match = scopedRun(workflow_runs, pr, head);
  if (!Number.isSafeInteger(match?.id) || match.id < 1)
    throw new Error(
      `No ${workflow} run linked to PR #${pr} at the supplied head`,
    );
  return { id: String(match.id), head };
}

function findRun(argv) {
  const runFlag = argv.indexOf("--run");
  if (runFlag >= 0) return argv[runFlag + 1];
  if (argv[0] && !/^\d+$/.test(argv[0]))
    throw new Error("Usage: npm run ci:failures -- [pr-number | --run <id>]");
  const branch = argv[0]
    ? gh([
        "pr",
        "view",
        argv[0],
        "--json",
        "headRefName",
        "--jq",
        ".headRefName",
      ]).trim()
    : execFileSync("git", ["branch", "--show-current"], {
        encoding: "utf8",
      }).trim();
  const id = gh([
    "run",
    "list",
    "--workflow",
    workflow,
    "--branch",
    branch,
    "--limit",
    "1",
    "--json",
    "databaseId",
    "--jq",
    ".[0].databaseId",
  ]).trim();
  if (!id) throw new Error(`No ${workflow} run found for ${branch}`);
  return id;
}

// Collapse viewport/platform and source-line changes, but retain each journey's file/title.
// Count a run once even when both native workers or several viewports hit the same defect.
function summarizeHistory(runs) {
  const totals = { success: 0, failure: 0, cancelled: 0, other: 0 };
  const tests = new Map();
  const gates = new Map();
  const unclassified = [];
  const signals = {
    passedOnRetry: 0,
    failedPlaywright: 0,
    runnerAcquisition: 0,
  };
  const isPlaywright = /^(?:\[[\w-]+\] › )?e2e\//;
  for (const run of runs) {
    totals[Object.hasOwn(totals, run.conclusion) ? run.conclusion : "other"]++;
    const seenGates = new Set();
    let identifiedTest = false;
    let passedOnRetry = false;
    let failedPlaywright = false;
    for (const found of run.summary?.values() || []) {
      for (const gate of found.gates) seenGates.add(gate);
      passedOnRetry ||= found.flaky.some((title) => isPlaywright.test(title));
      failedPlaywright ||= found.tests.some((title) =>
        isPlaywright.test(title),
      );
      for (const [titles, flaky] of [
        [found.tests, false],
        [found.flaky, true],
      ]) {
        for (const title of titles) {
          const key = title
            .replace(/^\[[\w-]+\] › /, "")
            .replace(/:\d+(?::\d+)?(?= › |$)/, "");
          if (!/^(src|e2e)\//.test(key)) continue;
          identifiedTest = true;
          if (!tests.has(key))
            tests.set(key, {
              test: key,
              runs: new Set(),
              branches: new Set(),
              flakyRuns: new Set(),
              urls: new Set(),
            });
          const row = tests.get(key);
          row.runs.add(run.databaseId);
          row.branches.add(run.headBranch);
          row.urls.add(run.url);
          if (flaky) row.flakyRuns.add(run.databaseId);
        }
      }
    }
    for (const gate of seenGates) gates.set(gate, (gates.get(gate) || 0) + 1);
    if (passedOnRetry) signals.passedOnRetry++;
    if (failedPlaywright) signals.failedPlaywright++;
    if (run.runnerAcquisition) signals.runnerAcquisition++;
    if (
      run.conclusion === "failure" &&
      run.summary &&
      !seenGates.size &&
      !identifiedTest
    )
      unclassified.push(run.url);
  }
  return {
    totals,
    signals,
    unclassified,
    gates: [...gates].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    tests: [...tests.values()]
      .map((row) => ({
        ...row,
        runs: row.runs.size,
        branches: row.branches.size,
        flakyRuns: row.flakyRuns.size,
        urls: [...row.urls],
      }))
      .sort((a, b) => b.runs - a.runs || a.test.localeCompare(b.test)),
  };
}

function history(args) {
  const master = args[0] === "--master";
  const [limit = master ? "20" : "100", extra] = master ? args.slice(1) : args;
  if (
    extra !== undefined ||
    !/^\d+$/.test(limit) ||
    Number(limit) < 1 ||
    Number(limit) > 100
  )
    throw new Error("Usage: npm run ci:history -- [--master] [1-100]");
  const runs = JSON.parse(
    gh([
      "run",
      "list",
      "--workflow",
      workflow,
      ...(master
        ? ["--branch", "master", "--event", "push"]
        : ["--event", "pull_request"]),
      "--limit",
      limit,
      "--json",
      "databaseId,headBranch,conclusion,url,attempt",
    ]),
  );
  const unreadable = [];
  const missingRunnerEvidence = new Set();
  for (const run of runs) {
    if (run.conclusion !== "failure") continue;
    const selectedAttempt = [
      "run",
      "view",
      String(run.databaseId),
      "--attempt",
      String(run.attempt),
    ];
    try {
      run.summary = summarize(gh([...selectedAttempt, "--log-failed"]));
    } catch {
      unreadable.push(run.url);
    }
    if (!master) continue;
    let jobs;
    try {
      ({ jobs } = JSON.parse(gh([...selectedAttempt, "--json", "jobs"])));
    } catch {
      missingRunnerEvidence.add(run.url);
      continue;
    }
    for (const job of jobs) {
      if (job.conclusion !== "cancelled" || job.steps.length) continue;
      try {
        const { detail, annotations } = readRunnerDiagnostics(
          job,
          run.databaseId,
          run.attempt,
        );
        if (
          !detail.runner_id &&
          annotations.some(({ message }) =>
            message.includes("was not acquired by Runner"),
          )
        )
          run.runnerAcquisition = true;
      } catch {
        missingRunnerEvidence.add(run.url);
      }
    }
  }
  const result = summarizeHistory(runs);
  print(
    `Latest ${runs.length} ${master ? "master push" : "PR"} workflow runs (latest attempt per run; failure counts overlap):`,
  );
  print(JSON.stringify(result.totals));
  print(
    `  ${result.signals.passedOnRetry} failed runs with Playwright cases that passed on retry`,
  );
  print(
    `  ${result.signals.failedPlaywright} failed runs with Playwright cases that did not pass`,
  );
  if (master)
    print(
      `  ${result.signals.runnerAcquisition} failed runs with confirmed runner acquisition errors`,
    );
  print("\nFailed gates:");
  for (const [gate, count] of result.gates) print(`  ${count} runs: ${gate}`);
  print(
    "\nRecurring tests (failed runs / branches / runs with a passed retry):",
  );
  for (const row of result.tests) {
    print(`  ${row.runs} / ${row.branches} / ${row.flakyRuns}: ${row.test}`);
    for (const url of row.urls) print(`    ${url}`);
  }
  if (result.unclassified.length) {
    print(
      "\nFailed runs without a parsed test/gate (inspect their build/setup errors):",
    );
    result.unclassified.forEach((url) => print(`  ${url}`));
  }
  if (missingRunnerEvidence.size) {
    print(
      `\nUnreadable runner evidence (${missingRunnerEvidence.size}; not classified):`,
    );
    missingRunnerEvidence.forEach((url) => print(`  ${url}`));
    process.exitCode = 1;
  }
  if (unreadable.length) {
    print(`\nUnreadable failure logs (${unreadable.length}; not classified):`);
    unreadable.forEach((url) => print(`  ${url}`));
    process.exitCode = 1;
  }
}

// A job that never gets a runner has no logs; its check annotations hold the cause.
function readRunnerDiagnostics(job, id, attempt) {
  const detail = JSON.parse(
    gh(["api", `repos/{owner}/{repo}/actions/jobs/${job.databaseId}`]),
  );
  if (String(detail.run_id) !== String(id) || detail.run_attempt !== attempt)
    throw new Error("Job metadata belongs to a different run or attempt");
  const pages = JSON.parse(
    gh(["api", "--paginate", "--slurp", `${detail.check_run_url}/annotations`]),
  );
  return { detail, annotations: pages.flat() };
}

function printRunnerDiagnostics(job, id, attempt) {
  try {
    const { detail, annotations } = readRunnerDiagnostics(job, id, attempt);
    print(
      `  Runner: ${detail.runner_id ? detail.runner_name : "not assigned"} (requested: ${detail.labels.join(", ")})`,
    );
    for (const annotation of new Set(
      annotations.map(
        ({ annotation_level, message }) => `${annotation_level}: ${message}`,
      ),
    ))
      print(`  ${annotation}`);
  } catch (error) {
    print(
      `  Could not read runner diagnostics: ${error.message.split("\n")[0]}`,
    );
  }
}

function main(argv = process.argv.slice(2)) {
  if (argv[0] === "--history") return history(argv.slice(1));
  const pinned = argv[0] === "--snapshot" ? snapshotRun(argv) : null;
  const id = pinned?.id ?? findRun(argv);
  const run = JSON.parse(
    gh([
      "run",
      "view",
      id,
      "--json",
      "status,conclusion,headSha,headBranch,url,attempt,jobs",
    ]),
  );
  if (pinned && run.headSha !== pinned.head)
    throw new Error("Test Code run does not match the supplied PR head");
  print(
    `${workflow} run ${id} (attempt ${run.attempt}) on ${run.headBranch} @ ${run.headSha.slice(0, 8)}: ${run.status}${run.conclusion ? ` / ${run.conclusion}` : ""}`,
  );
  print(run.url);
  try {
    const head = pinned
      ? pinned.head
      : execFileSync("git", ["rev-parse", "HEAD"], {
          encoding: "utf8",
        }).trim();
    if (head !== run.headSha)
      print(
        `Note: local HEAD is ${head.slice(0, 8)}; this run tested a different commit.`,
      );
  } catch {
    // Not in a checkout; the summary still applies.
  }
  if (pinned && run.status !== "completed") {
    print("Scoped Test Code run is still pending.");
    process.exitCode = 2;
    return;
  }
  if (run.conclusion === "success") return;
  const unsuccessfulJobs = run.jobs.filter(
    (job) => job.status === "completed" && job.conclusion !== "success",
  );
  for (const job of unsuccessfulJobs) {
    const steps = job.steps
      .filter((step) => step.conclusion === "failure")
      .map((step) => step.name);
    const outcome =
      job.conclusion === "failure"
        ? "FAILED"
        : (job.conclusion || "unknown").toUpperCase();
    print(
      `\n${outcome} ${job.name}: ${steps.join("; ") || "(no failed step)"}`,
    );
    print(job.url);
    printRunnerDiagnostics(job, id, run.attempt);
  }
  if (run.status !== "completed") {
    const pending = run.jobs.filter((job) => job.status !== "completed");
    print(
      `\nStill running: ${pending.map((job) => job.name).join(", ")}. Wait with: gh run watch ${id} --exit-status`,
    );
    if (!unsuccessfulJobs.length) process.exit(2);
  }
  if (!unsuccessfulJobs.length) {
    print("\nNo unsuccessful completed jobs to report.");
    process.exitCode = run.status === "completed" ? 1 : 2;
    return;
  }
  // Failed logs are available only once the run, or that job, has finished.
  let log = "";
  try {
    log = gh([
      "run",
      "view",
      id,
      "--attempt",
      String(run.attempt),
      "--log-failed",
    ]);
  } catch (error) {
    print(`\nCould not read failed logs yet: ${error.message.split("\n")[0]}`);
  }
  const summary = summarize(log);
  const allTests = [];
  for (const [job, found] of summary) {
    print(`\n== ${job}`);
    if (found.gates.length) print(`Failed gates: ${found.gates.join(", ")}`);
    for (const test of found.tests) print(`  ✘ ${test}`);
    for (const test of found.flaky)
      print(`  ~ flaky (passed on retry): ${test}`);
    for (const error of found.errors.slice(0, 24)) print(`    ${error}`);
    allTests.push(...found.tests, ...found.flaky);
  }
  const commands = reproduce(allTests);
  if (commands.length) {
    print("\nReproduce locally:");
    for (const command of commands) print(`  ${command}`);
  }
  print(
    "\nFull logs: gh run view " +
      id +
      ` --attempt ${run.attempt} --log-failed. Fix the cause, run the matching local gate, push, and check again.`,
  );
  process.exitCode = 1;
}

if (require.main === module)
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = process.argv[2] === "--snapshot" ? 3 : 1;
  }
module.exports = {
  main,
  summarize,
  reproduce,
  parseLine,
  summarizeHistory,
  scopedRunArgs,
  scopedRun,
};
