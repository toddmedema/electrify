const { createHash } = require("node:crypto");
const {
  parseLine,
  reproduce,
  scopedRun,
  scopedRunArgs,
  summarize,
} = require("./failures");
const { verifiedRefs } = require("./pr-repair-delivery");

function redact(text) {
  return text
    .replace(/https?:\/\/[^\s<>"'`]+/gi, "[URL omitted]")
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g,
      "[token omitted]",
    );
}

function browserTitle(text) {
  const matched =
    /^(?:\d+\) )?(\[[\w-]+\] › (e2e[\\/]\S+\.spec\.ts):\d+:\d+ › .+)$/.exec(
      text,
    );
  if (!matched) return;
  const title = matched[1].replace(/\\/g, "/").replace(/ +─+$/, "").trimEnd();
  const identity = title.replace(/:\d+:\d+(?= › )/, "");
  return { title, identity };
}

// Keep an assertion with its actual test header. A generic timeout or a job name
// is insufficient evidence that a failure on two different commits is the same.
function browserFailures(log) {
  const cases = new Map();
  const phases = new Map();
  const passingPhases = new Set();
  let section;
  function save() {
    if (!section) return;
    const {
      job,
      gate,
      identity,
      assertion,
      locator,
      expected,
      received,
      source,
      diff,
    } = section;
    const key = [job, identity].join("\n");
    // Generic matchers need a selector, value or source assertion to distinguish
    // different failures in a single journey. Retry errors can be different.
    if (
      !assertion ||
      section.multipleErrors ||
      section.diffTooLong ||
      (diff && (!section.diffReceived || !section.diffChanges)) ||
      assertion.length > 500 ||
      (!locator && !expected && !source)
    ) {
      cases.set(key, { job, gate });
      return;
    }
    const evidence = [
      job,
      gate,
      identity,
      assertion,
      locator,
      expected,
      received,
      source,
      ...(diff ? [diff] : []),
    ];
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(evidence))
      .digest("hex");
    const old = cases.get(key);
    cases.set(
      key,
      old && old.fingerprint !== fingerprint
        ? { job, gate: old.gate === gate ? gate : undefined }
        : { ...section, fingerprint },
    );
  }
  for (const line of log.split(/\r?\n/)) {
    if (!line.includes("\t")) continue;
    const { job, text } = parseLine(line);
    const step = line.split("\t", 2)[1];
    const trimmed = text.trim();
    const phase = /^Starting (.+)$/.exec(trimmed)?.[1];
    if (phase) phases.set(job, phase);
    const gate = phases.get(job) ?? step;
    if (trimmed === `${gate}: passed`) passingPhases.add(`${job}\n${gate}`);
    const header = /^\d+\) /.test(trimmed) && browserTitle(trimmed);
    if (
      header ||
      (section &&
        (section.job !== job ||
          section.gate !== gate ||
          /^\d+ (failed|flaky|passed|skipped|did not run)|: (FAILED|passed)$/.test(
            trimmed,
          )))
    ) {
      save();
      section = header ? { job, gate, ...header } : undefined;
      continue;
    }
    if (!section) continue;
    if (/^Retry #\d+\b/.test(trimmed)) {
      // A hard failed case with more than one failing attempt is compared only
      // if all of those attempts report the same signature.
      const { job, gate, title, identity } = section;
      save();
      section = { job, gate, title, identity };
      continue;
    }
    const error = /^(?:Error|TimeoutError|AssertionError|TypeError):\s*\S/.test(
      trimmed,
    );
    // Playwright's locator matcher can render this as a detail of one error.
    const missingLocator = trimmed === "Error: element(s) not found";
    if (error && (!section.assertion || !missingLocator)) {
      if (section.assertion) section.multipleErrors = true;
      else section.assertion = trimmed;
      continue;
    }
    if (section.assertion) {
      if (/^- Expected(?:\s+-\s+\d+)?$/.test(trimmed)) {
        section.diff = "";
        section.inDiff = true;
      }
      if (section.inDiff) {
        if (/^(?:Call log:|at\s|[> ]*\d+\s*\|)/.test(trimmed)) {
          section.inDiff = false;
        } else if (section.diff.length + text.length > 3500) {
          section.diffTooLong = true;
          section.inDiff = false;
        } else {
          if (/^\+ Received(?:\s+\+\s+\d+)?$/.test(trimmed))
            section.diffReceived = true;
          else if (section.diffReceived && /^[+-]\s/.test(trimmed))
            section.diffChanges = true;
          section.diff += text + "\n";
          continue;
        }
      }
      if (/^Locator: /.test(trimmed)) section.locator ??= trimmed;
      if (/^Expected(?: (?:pattern|string))?: /.test(trimmed))
        section.expected ??= trimmed;
      if (/^(?:Received(?: string)?|Error): /.test(trimmed))
        section.received ??= trimmed;
      const source = /^>\s*\d+\s*\|\s*(.*)$/.exec(trimmed)?.[1];
      if (source) section.source ??= source;
    }
  }
  save();
  for (const entry of cases.values())
    if (passingPhases.has(`${entry.job}\n${entry.gate}`)) entry.passed = true;
  return cases;
}

function testedMerge(log, failed, pr) {
  const checkouts = new Map();
  for (const line of log.split(/\r?\n/)) {
    const { job, text } = parseLine(line);
    if (!failed.includes(job)) continue;
    const checkout = /^Electrify CI checkout: ([a-f0-9]{40})$/.exec(text)?.[1];
    const legacy =
      /^\[command\].*\bgit\b .*\bfetch .* \+([a-f0-9]{40}):refs\/remotes\/pull\/(\d+)\/merge$/.exec(
        text,
      );
    const sha =
      checkout ?? (legacy?.[2] === String(pr) ? legacy[1] : undefined);
    if (!sha) continue;
    if (!checkouts.has(job)) checkouts.set(job, new Set());
    checkouts.get(job).add(sha);
  }
  const revisions = new Set(
    [...checkouts.values()].flatMap((shas) => [...shas]),
  );
  if (checkouts.size === failed.length && revisions.size === 1)
    return [...revisions][0];
}

function finishedFailure(run) {
  return (
    run?.status === "completed" &&
    run.conclusion === "failure" &&
    Number.isSafeInteger(run.id) &&
    run.id > 0 &&
    Number.isSafeInteger(run.run_attempt) &&
    run.run_attempt > 0
  );
}

async function failedLog(repository, runGh, run) {
  return runGh([
    "run",
    "view",
    String(run.id),
    "--repo",
    repository,
    "--attempt",
    String(run.run_attempt),
    "--log-failed",
  ]);
}

function failureEvidence(run, log, failed) {
  const cases = browserFailures(log);
  const jobs = [];
  const fingerprintSet = new Set();
  let complete = failed.length > 0;
  for (const [job, { gates, tests, flaky, errors }] of summarize(log)) {
    if (!failed.includes(job)) continue;
    const identify = (title) => {
      const parsed = browserTitle(title);
      return parsed && cases.get([job, parsed.identity].join("\n"));
    };
    const failures = [
      ...new Set([
        ...tests,
        ...flaky.filter((title) => !identify(title)?.passed),
      ]),
    ];
    const matched = failures.map(identify);
    const identified = matched.filter((entry) => entry?.fingerprint);
    const browserJob =
      /^(Desktop integration tests|Production browser tests \(\d+\))$/.test(
        job,
      );
    complete &&=
      browserJob &&
      failures.length > 0 &&
      identified.length === failures.length &&
      // A native or unclassified failing gate needs independent evidence.
      gates.every((gate) => identified.some((entry) => entry.gate === gate)) &&
      !errors.some((line) =>
        /^(?:Network failure:|Process completed|The operation was canceled|Job was stopped)/.test(
          line,
        ),
      );
    for (const found of identified) fingerprintSet.add(found.fingerprint);
    jobs.push({
      job,
      gates,
      tests: failures,
      assertions: identified.map(({ title, assertion, locator }) => ({
        test: title,
        assertion: redact(assertion),
        ...(locator ? { locator: redact(locator).slice(0, 350) } : {}),
      })),
      reproduce: reproduce(failures),
      errors,
    });
  }
  if (!jobs.length) return;
  let summary = "";
  const omittedErrors = new Map();
  for (const { job, errors } of jobs) {
    if (!errors.length) continue;
    const lines = [job, ...errors];
    for (const [index, line] of lines.entries()) {
      const next = (summary ? "\n" : "") + redact(line);
      const available = 6000 - summary.length;
      summary += next.slice(0, available);
      if (next.length > available) {
        omittedErrors.set(job, lines.length - Math.max(1, index));
        break;
      }
    }
  }
  return {
    run: run.id,
    attempt: run.run_attempt,
    summary,
    jobs: jobs
      .slice(0, 8)
      .map(({ job, gates, tests, assertions, reproduce: commands }) => ({
        job,
        ...(gates.length > 8 ||
        tests.length > 10 ||
        assertions.length > 5 ||
        omittedErrors.has(job)
          ? {
              omitted: {
                gates: Math.max(0, gates.length - 8),
                tests: Math.max(0, tests.length - 10),
                ...(assertions.length > 5 && {
                  assertions: assertions.length - 5,
                }),
                ...(omittedErrors.has(job) && {
                  errors: omittedErrors.get(job),
                }),
              },
            }
          : {}),
        gates: gates.slice(0, 8).map((gate) => redact(gate).slice(0, 350)),
        tests: tests.slice(0, 10).map((test) => redact(test).slice(0, 350)),
        assertions: assertions.slice(0, 5).map((entry) => ({
          ...entry,
          test: redact(entry.test).slice(0, 350),
        })),
        reproduce: commands.slice(0, 5),
      })),
    // At most seven hashes fit in one session metadata entry.
    ...(complete &&
    jobs.length === failed.length &&
    fingerprintSet.size > 0 &&
    fingerprintSet.size <= 7
      ? { fingerprints: [...fingerprintSet].sort() }
      : {}),
  };
}

function ciEvidenceReader(repository, readPullRequest, runGh) {
  return async (repair) => {
    const { head, pr, failed } = repair;
    const { headRef, baseRef } = verifiedRefs(
      await readPullRequest(pr),
      repository,
      repair,
    );
    const branch = headRef.slice("refs/heads/".length);
    const { workflow_runs } = JSON.parse(
      await runGh(scopedRunArgs(repository, branch, head)),
    );
    const run = scopedRun(workflow_runs, pr, head);
    if (!finishedFailure(run) || run.head_branch !== branch) return;
    const log = await failedLog(repository, runGh, run);
    const evidence = failureEvidence(run, log, failed);
    if (!evidence) return;
    const { fingerprints, ...diagnostics } = evidence;
    const merge = fingerprints && testedMerge(log, failed, pr);
    // The run's PR links can describe a later base, especially after reruns.
    // Read the actual checkout's immutable parents before deferring any PR.
    if (merge) {
      try {
        const { sha, parents } = JSON.parse(
          await runGh(["api", `repos/${repository}/git/commits/${merge}`]),
        );
        if (sha === merge && parents?.length === 2 && parents[1].sha === head) {
          diagnostics.testedBase = parents[0].sha;
          if (diagnostics.testedBase === repair.base)
            diagnostics.fingerprints = fingerprints;
        }
      } catch {
        // Missing revision proof still permits scoped diagnostic evidence.
      }
    }
    return { ...diagnostics, baseBranch: baseRef.slice("refs/heads/".length) };
  };
}

function ciBaselineReader(repository, runGh) {
  return async (base, branch) => {
    const { workflow_runs } = JSON.parse(
      await runGh([
        "api",
        "--method",
        "GET",
        `repos/${repository}/actions/workflows/workflow.yml/runs`,
        "-f",
        "event=push",
        "-f",
        `head_sha=${base}`,
        "-f",
        `branch=${branch}`,
        "-F",
        "per_page=30",
      ]),
    );
    const run = workflow_runs.find(
      (entry) =>
        entry.event === "push" &&
        entry.head_sha === base &&
        entry.head_branch === branch &&
        entry.status === "completed",
    );
    if (!run) return;
    const fingerprints = finishedFailure(run)
      ? [...browserFailures(await failedLog(repository, runGh, run)).values()]
          .map(({ fingerprint }) => fingerprint)
          .filter(Boolean)
      : [];
    return {
      run: run.id,
      attempt: run.run_attempt,
      conclusion: run.conclusion,
      fingerprints,
    };
  };
}

module.exports = {
  browserFailures,
  testedMerge,
  failureEvidence,
  ciEvidenceReader,
  ciBaselineReader,
};
