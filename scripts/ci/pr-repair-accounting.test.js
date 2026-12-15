const assert = require("node:assert/strict");
const test = require("node:test");
const { report } = require("./pr-repair-accounting");

function ledger(...attemptHistory) {
  return { prs: { 1: { attemptHistory } } };
}

test("only evidenced failed repairs count against an issue's quality metric", () => {
  const issue = "focus";
  const data = ledger(
    { accounting: { kind: "reviewFinding", issue } },
    {
      accounting: { kind: "repair", issue, outcome: "failed", proof: "run/1" },
    },
    {
      accounting: { kind: "repair", issue, outcome: "passed", proof: "run/2" },
    },
    { accounting: { kind: "repair", issue: "layout" } },
    { accounting: { kind: "ciRerun" }, status: "failed" },
    { accounting: { kind: "feature" } },
    { status: "failed_validation", accounting: "historical charge" },
  );
  const budget = {
    used: 7,
    max: 10,
    remaining: null,
    effectiveUsedForLimit: 10,
    countIsFloor: true,
  };
  data.prs[1].attemptBudget = budget;
  const original = structuredClone(data);
  const { totals, histories } = report(data);
  assert.deepEqual(totals, {
    reviewFinding: 1,
    repair: 3,
    measuredRepairs: 2,
    failedRepairs: 1,
    ciRerun: 1,
    feature: 1,
    unknown: 1,
  });
  assert.deepEqual(histories[1].failedByIssue, { focus: 1 });
  assert.deepEqual(histories[1].budgets[1], budget);
  assert.deepEqual(data, original);
});

test("rejects invented failures and reruns relabeled as repairs", () => {
  for (const accounting of [
    { kind: "repair", outcome: "failed", issue: "focus" },
    { kind: "repair", outcome: "failed", proof: "run/1" },
    { kind: "feature", outcome: "failed", proof: "run/1", issue: "focus" },
    { kind: "reviewFinding" },
    { kind: "other" },
  ])
    assert.throws(
      () => report(ledger({ accounting })),
      /Invalid attempt accounting/,
    );
  assert.throws(
    () =>
      report(
        ledger({
          origin: "repository_automatic_failed_job_rerun",
          accounting: { kind: "repair", issue: "focus" },
        }),
      ),
    /Invalid attempt accounting/,
  );
});

test("historical integration failures do not establish a failed repair", () => {
  const { totals } = report(
    ledger(
      { kind: "external_failed_job_rerun", run: 11, runAttempt: 2 },
      {
        origin: "repository_automatic_failed_job_rerun",
        runId: 12,
        runAttempt: 2,
      },
      {
        origin: "external_author_chat",
        kind: "externally_authored_post_opening_feature_validation_batch",
      },
      { kind: "new_valid_review_canonical_bucket_key_repair" },
      {
        kind: "same_issue_followup_Astra_cycle",
        status: "failed_integrated_JSDOM_visible_Rapid_fixture_geometry",
        failed: "expected Rapid, got Map layers",
      },
      {
        kind: "same_issue_followup_final_Astra_cycle",
        run: 13,
        runAttempt: 1,
        status: "published_as_same_issue_followup",
      },
      { status: "stopped_failed_validation_overlapped_verified_host_suspend" },
      {
        status: "failed_integrated_ring_clipping_unpublished",
        concreteFixes: ["guard"],
        proof: "browser report",
      },
    ),
  );
  assert.deepEqual(totals, {
    ciRerun: 2,
    feature: 1,
    reviewFinding: 1,
    repair: 3,
    measuredRepairs: 0,
    failedRepairs: 0,
    unknown: 1,
  });
});

test("aliases share one history while retaining distinct cycles and successor-only records", () => {
  const repair = {
    sequence: 5,
    candidate: "candidate",
    kind: "combined_repair_validation_cycle",
  };
  const rerun = { kind: "external_failed_job_rerun", run: 123, runAttempt: 2 };
  const data = {
    budgetAliases: {
      1052: { canonicalPR: 1046 },
      1053: { sourceKeys: ["1052"] },
    },
    prs: {
      1046: { attemptHistory: [{ ...repair, sequence: 4 }, repair, rerun] },
      1052: {
        attemptHistory: [
          { ...repair, published: true },
          { ...rerun, status: "success" },
        ],
      },
      1053: { attemptHistory: [{ ...rerun, runAttempt: 3 }] },
      999: { attemptHistory: [repair] },
    },
  };
  const result = report(data, ["1053", "1046"]);
  assert.deepEqual(Object.keys(result.histories), ["1046"]);
  assert.equal(result.totals.repair, 2);
  assert.equal(result.totals.ciRerun, 2);
  assert.deepEqual(report(data, ["1052"]), result);
  data.prs[1052].attemptHistory[0].accounting = { kind: "feature" };
  assert.equal(report(data).totals.feature, 1);
  data.prs[1046].attemptHistory[1].accounting = {
    kind: "repair",
    issue: "focus",
  };
  assert.throws(() => report(data), /Conflicting attempt accounting/);
  data.budgetAliases[1046] = { canonicalPR: 1053 };
  assert.throws(() => report(data), /Circular budget alias/);
});

test("a single explicit repair outcome covers copied histories in either order", () => {
  const record = {
    sequence: 4,
    kind: "repair",
    status: "failed_integrated_other_job",
    proof: "other job failed",
  };
  const accounting = {
    kind: "repair",
    issue: "focus",
    outcome: "failed",
    proof: "same focus assertion",
  };
  assert.equal(report(ledger(record)).totals.failedRepairs, 0);
  for (const pr of [1, 2]) {
    const data = ledger({ ...record });
    data.prs[2] = { attemptHistory: [{ ...record }] };
    data.budgetAliases = { 2: { canonicalPR: 1 } };
    data.prs[pr].attemptHistory[0].accounting = accounting;
    const result = report(data);
    assert.equal(result.totals.repair, 1);
    assert.deepEqual(result.histories[1].failedByIssue, { focus: 1 });
  }
});

test("matching candidates cannot collapse distinct reruns or a source repair", () => {
  const rerun = {
    candidate: "abc",
    ordinal: 1,
    kind: "external_failed_job_rerun",
    run: 123,
    runAttempt: 2,
  };
  for (const other of [
    { ...rerun, runAttempt: 3 },
    { ...rerun, run: 124 },
    { ...rerun, kind: "repair" },
  ]) {
    const data = ledger(rerun);
    data.budgetAliases = { 2: { canonicalPR: 1 } };
    data.prs[2] = { attemptHistory: [other] };
    const { totals } = report(data);
    assert.equal(totals.ciRerun, other.kind === "repair" ? 1 : 2);
    assert.equal(totals.repair, other.kind === "repair" ? 1 : 0);
  }
});
