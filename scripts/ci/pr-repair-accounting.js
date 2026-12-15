// Read-only report for the maintenance poller's ledger. Its total-attempt
// ceiling and hosted session limits are independent of these quality metrics.
const { readFileSync } = require("node:fs");
const { isDeepStrictEqual } = require("node:util");

function counts() {
  return {
    ciRerun: 0,
    feature: 0,
    reviewFinding: 0,
    repair: 0,
    unknown: 0,
    measuredRepairs: 0,
    failedRepairs: 0,
  };
}

const present = (value) => typeof value === "string" && value.trim().length > 0;

function classify(entry) {
  const { accounting, kind, origin } = entry;
  const rerun = [origin, kind].some((value) =>
    /(^|_)failed_job_rerun$/.test(value),
  );
  // Older records sometimes used accounting for free-form notes.
  if (accounting !== undefined && typeof accounting !== "string") {
    const { kind, issue, outcome = "unknown", proof } = accounting ?? {};
    if (
      !["ciRerun", "feature", "reviewFinding", "repair", "unknown"].includes(
        kind,
      ) ||
      (rerun && kind !== "ciRerun") ||
      (["reviewFinding", "repair"].includes(kind) && !present(issue)) ||
      !["failed", "passed", "unknown"].includes(outcome) ||
      (outcome !== "unknown" && (kind !== "repair" || !present(proof)))
    )
      throw new Error(
        "Invalid attempt accounting: measured outcomes require a repair, issue and proof",
      );
    return { kind, issue, outcome };
  }

  // A run ID can also describe validation of a source change. A failed
  // gate, stop or subsequent push alone doesn't prove that a repair failed.
  if (rerun) return { kind: "ciRerun" };
  if (
    origin === "external_author_chat" &&
    (/_feature_(extension|validation)_/.test(kind) ||
      entry.distinctExternalProductTaskAfterPriorCIRecovery === true)
  )
    return { kind: "feature" };
  if (/^new_valid_review_/.test(kind)) return { kind: "reviewFinding" };
  if (
    /(^|_)(repair|repairs|same_issue_followup)(_|$)/.test(kind) ||
    (Array.isArray(entry.concreteFixes) && entry.concreteFixes.length)
  ) {
    return { kind: "repair", outcome: "unknown", issue: entry.issue };
  }
  return { kind: "unknown" };
}

function owner(pr, aliases, seen = new Set()) {
  if (seen.has(pr)) throw new Error("Circular budget alias for #" + pr);
  seen.add(pr);
  const alias = Object.hasOwn(aliases, pr) && aliases[pr];
  if (!alias) return pr;
  const source =
    alias.canonicalPR ??
    (alias.sourceKeys?.length === 1 && alias.sourceKeys[0]);
  if (!/^[1-9]\d*$/.test(source))
    throw new Error("Ambiguous budget alias for #" + pr);
  return owner(String(source), aliases, seen);
}

function sameAttempt(a, b) {
  const ordinal = (record) =>
    record.ordinal ?? record.sequence ?? record.number ?? record.attempt;
  const run = (record) => record.runId ?? record.run;
  if (
    isDeepStrictEqual(
      { ...a, accounting: undefined },
      { ...b, accounting: undefined },
    )
  )
    return true;
  const left = classify(a).kind;
  const right = classify(b).kind;
  if (left === "ciRerun" || right === "ciRerun") {
    // A single commit can have multiple workflow runs and retries.
    return (
      left === right &&
      run(a) != null &&
      run(a) === run(b) &&
      a.runAttempt != null &&
      a.runAttempt === b.runAttempt
    );
  }
  return (
    a.candidate &&
    a.candidate === b.candidate &&
    ordinal(a) != null &&
    ordinal(a) === ordinal(b)
  );
}

function report({ prs, budgetAliases = {} }, selected = []) {
  const wanted = new Set(
    selected.map((pr) => owner(String(pr), budgetAliases)),
  );
  const groups = Object.groupBy(Object.keys(prs), (pr) =>
    owner(pr, budgetAliases),
  );
  for (const pr of wanted)
    if (!groups[pr]) throw new Error("Missing PR #" + pr);
  const totals = counts();
  const histories = {};
  for (const [pr, members] of Object.entries(groups)) {
    if (wanted.size && !wanted.has(pr)) continue;
    const records = [];
    const budgets = {};
    const summary = counts();
    const failedByIssue = new Map();
    const attempts = [];
    // Compare only across aliases. Two cycles on one candidate in the
    // owner's history remain distinct even if the records are identical.
    for (const member of members.sort(
      (a, b) => Number(b === pr) - Number(a === pr),
    )) {
      const { attemptHistory = [], attemptBudget = {} } = prs[member];
      const { used, effectiveUsedForLimit, max, countIsFloor, remaining } =
        attemptBudget;
      budgets[member] = {
        used,
        effectiveUsedForLimit,
        max,
        countIsFloor,
        remaining,
      };
      const prior = records.slice();
      for (const [index, record] of attemptHistory.entries()) {
        const activity = classify(record);
        const copy = prior.findIndex(({ record: other }) =>
          sameAttempt(other, record),
        );
        const attempt = { pr: member, index, ...activity };
        if (copy < 0) {
          records.push({ record, attempt });
          continue;
        }
        const [existing] = prior.splice(copy, 1);
        // An alias can carry a newer annotation than the original history.
        if (typeof record.accounting === "object") {
          if (
            typeof existing.record.accounting === "object" &&
            !isDeepStrictEqual(activity, classify(existing.record))
          ) {
            throw new Error(
              "Conflicting attempt accounting for #" +
                member +
                " at index " +
                index,
            );
          }
          existing.record = record;
          existing.attempt = attempt;
        }
      }
    }
    for (const { attempt } of records) {
      attempts.push(attempt);
      summary[attempt.kind]++;
      if (attempt.outcome === "failed" || attempt.outcome === "passed")
        summary.measuredRepairs++;
      if (attempt.outcome === "failed") {
        summary.failedRepairs++;
        failedByIssue.set(
          attempt.issue,
          (failedByIssue.get(attempt.issue) ?? 0) + 1,
        );
      }
    }
    for (const key of Object.keys(totals)) totals[key] += summary[key];
    histories[pr] = {
      budgets,
      summary,
      failedByIssue: Object.fromEntries(failedByIssue),
      attempts,
    };
  }
  return { totals, histories };
}

if (require.main === module) {
  const [file, ...selected] = process.argv.slice(2);
  if (!file)
    throw new Error(
      "Usage: node scripts/ci/pr-repair-accounting.js ledger.json [PR ...]",
    );
  process.stdout.write(
    JSON.stringify(
      report(JSON.parse(readFileSync(file, "utf8")), selected),
      null,
      2,
    ) + "\n",
  );
}

module.exports = { report };
