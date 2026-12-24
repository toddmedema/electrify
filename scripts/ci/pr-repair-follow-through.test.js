const assert = require("node:assert/strict");
const { test } = require("node:test");
const { followThrough, requiredStatus } = require("./pr-repair-follow-through");

const repository = "toddmedema/electrify";
const delivered = "b".repeat(40);
const newer = "c".repeat(40);
const merge = "d".repeat(40);
const now = Date.parse("2026-12-05T10:00:00Z");
const aggregate = {
  __typename: "CheckRun",
  isRequired: true,
  name: "check",
  detailsUrl: `https://github.com/${repository}/actions/runs/123/job/456`,
  status: "COMPLETED",
  conclusion: "SUCCESS",
  checkSuite: {
    app: { slug: "github-actions" },
    workflowRun: {
      event: "pull_request",
      file: { path: ".github/workflows/workflow.yml" },
    },
  },
};
const githubCommit = (
  nodes,
  { oid = delivered, hasNextPage = false } = {},
) => ({
  oid,
  statusCheckRollup: { contexts: { pageInfo: { hasNextPage }, nodes } },
});

test("only a complete exact-head required check rollup with the Actions aggregate can turn green", () => {
  assert.equal(requiredStatus(githubCommit([aggregate]), delivered), "green");
  for (const commit of [
    githubCommit([aggregate], { oid: newer }),
    githubCommit([aggregate], { hasNextPage: true }),
    githubCommit([]),
    githubCommit([{ ...aggregate, isRequired: false }]),
    githubCommit([
      { ...aggregate, checkSuite: { app: { slug: "another-app" } } },
    ]),
    githubCommit([aggregate, null]),
    githubCommit([
      {
        ...aggregate,
        checkSuite: {
          ...aggregate.checkSuite,
          workflowRun: {
            event: "pull_request",
            file: { path: ".github/workflows/not-test-code.yml" },
          },
        },
      },
    ]),
    githubCommit([aggregate, aggregate]),
  ])
    assert.equal(requiredStatus(commit, delivered), "unknown");
  assert.equal(
    requiredStatus(
      githubCommit([{ ...aggregate, status: "IN_PROGRESS", conclusion: null }]),
      delivered,
    ),
    "pending",
  );
  assert.equal(
    requiredStatus(
      githubCommit([{ ...aggregate, conclusion: "SKIPPED" }]),
      delivered,
    ),
    "red",
  );
  assert.equal(
    requiredStatus(
      githubCommit([
        {
          ...aggregate,
          name: "Shared production builds",
          isRequired: false,
          status: "IN_PROGRESS",
          conclusion: null,
        },
      ]),
      delivered,
    ),
    "pending",
  );
  const requiredBot = {
    __typename: "StatusContext",
    context: "Review",
    isRequired: true,
  };
  assert.equal(
    requiredStatus(
      githubCommit([aggregate, { ...requiredBot, state: "PENDING" }]),
      delivered,
    ),
    "pending",
  );
  assert.equal(
    requiredStatus(
      githubCommit([aggregate, { ...requiredBot, state: "FAILURE" }]),
      delivered,
    ),
    "red",
  );
  assert.equal(
    requiredStatus(
      githubCommit([aggregate, { ...requiredBot, state: "SUCCESS" }]),
      delivered,
    ),
    "green",
  );
});

function fixture({
  pr = { state: "OPEN", headRefOid: delivered, mergedAt: null },
  commit = githubCommit([aggregate]),
} = {}) {
  const githubReads = [];
  const stateReads = [];
  const entry = (number, full_name, updatedAt = now) => ({
    number,
    head: { repo: { full_name } },
    updated_at: new Date(updatedAt).toISOString(),
  });
  const args = {
    repository,
    now,
    github(args) {
      githubReads.push(args);
      assert.equal(args[0], "api");
      if (args[1] === "--method") {
        assert.equal(args[2], "GET");
        assert.ok(args.includes("state=all"));
        assert.ok(args.includes("per_page=20"));
        return [
          entry(7, repository),
          entry(8, "untrusted/fork"),
          entry(9, repository, now - 15 * 86_400_000),
        ];
      }
      assert.equal(args[1], "graphql");
      assert.ok(args.includes("pr=7"));
      assert.ok(args.includes(`sha=${delivered}`));
      assert.ok(!args.some((arg) => arg.includes("mutation")));
      return {
        data: {
          repository: {
            pullRequest: { number: 7, isCrossRepository: false, ...pr },
            object: commit,
          },
        },
      };
    },
    state: {
      async read(number) {
        stateReads.push(number);
        return { lastDelivered: delivered };
      },
    },
  };
  return { args, githubReads, stateReads };
}

test("reports the latest pushed receipt, not active or locally validated work, and never treats green as merged", async () => {
  const { args, githubReads, stateReads } = fixture();
  const summary = await followThrough(args);
  assert.match(summary, /required CI \*\*green\*\*; PR \*\*open\*\*/);
  assert.match(summary, new RegExp(delivered));
  assert.doesNotMatch(summary, /private marker|merged|sess_/);
  assert.equal(githubReads.length, 2);
  assert.deepEqual(stateReads, [7]);
});

test("tracks actual merges separately when the merged head differs from the delivered commit", async () => {
  const { args } = fixture({
    commit: githubCommit([aggregate], { oid: newer }),
    pr: {
      state: "MERGED",
      mergedAt: "2026-12-04T14:00:00Z",
      headRefOid: newer,
      mergeCommit: { oid: merge },
    },
  });
  assert.match(
    await followThrough(args),
    new RegExp(
      `required CI \\*\\*unknown\\*\\*; PR \\*\\*merged as \`${merge}\` \\(different head\\)\\*\\*`,
    ),
  );
});

test("a green commit not seen on the PR cannot be reported as a verified delivery", async () => {
  const unconfirmed = fixture({ pr: { state: "OPEN", headRefOid: newer } });
  assert.match(
    await followThrough(unconfirmed.args),
    /unconfirmed repair checkpoint .*required CI \*\*unknown\*\*; PR \*\*open \(head differs\)\*\*/,
  );
  const confirmed = fixture({
    pr: {
      state: "OPEN",
      headRefOid: newer,
      commits: { nodes: [{ commit: { oid: delivered } }] },
    },
  });
  assert.match(
    await followThrough(confirmed.args),
    /delivered .*required CI \*\*green\*\*; PR \*\*open \(repair superseded by newer head\)\*\*/,
  );
});

test("an attempted or validated but unverified repair is not a delivery", async () => {
  const { args, githubReads } = fixture();
  args.state.read = async () => ({
    sessions: ["sess_x"],
    deliveryAttempt: "sess_x",
  });
  assert.match(await followThrough(args), /No verified deliveries/);
  assert.equal(githubReads.length, 1);
});

test("an unavailable GitHub membership check never claims a delivery", async () => {
  const { args } = fixture();
  const github = args.github;
  args.github = (params) => {
    if (params[1] === "graphql") throw new Error("private error");
    return github(params);
  };
  const summary = await followThrough(args);
  assert.match(summary, /#7 unconfirmed repair checkpoint .*could not verify/);
  assert.doesNotMatch(summary, /delivered|private error/i);
});

test("keeps completed entries when the reporting budget expires", async () => {
  const { args, stateReads } = fixture();
  const controller = new AbortController();
  const github = args.github;
  args.signal = controller.signal;
  args.github = (params) => {
    const result = github(params);
    if (params[1] === "graphql") controller.abort();
    return result;
  };
  const summary = await followThrough(args);
  assert.match(summary, /#7 delivered .*required CI \*\*green/);
  assert.match(summary, /time limit before checking every PR/);
  assert.deepEqual(stateReads, [7]);
});

test("only GitHub's merge timestamp and commit confirm the delivered head merged", async () => {
  const pr = {
    state: "MERGED",
    headRefOid: delivered,
    mergedAt: "2026-12-04T14:00:00Z",
    mergeCommit: { oid: merge },
  };
  for (const missing of [{ mergedAt: null }, { mergeCommit: null }])
    assert.doesNotMatch(
      await followThrough(fixture({ pr: { ...pr, ...missing } }).args),
      /merged as/,
    );
  assert.match(
    await followThrough(fixture({ pr }).args),
    new RegExp("merged as `" + merge + "` \\(delivered head\\)"),
  );
});

test("accepted delivery completion needs the tested base, exact required CI and GitHub merge receipt", async () => {
  const base = "a".repeat(40);
  const pr = {
    state: "MERGED",
    mergedAt: "2026-12-04T14:00:00Z",
    headRefOid: delivered,
    mergeCommit: { oid: merge, parents: { nodes: [{ oid: base }] } },
  };
  const report = async (
    change = {},
    commit = githubCommit([aggregate]),
    tested = base,
    second = delivered,
    actual = pr,
  ) => {
    const { args } = fixture({ pr: actual, commit });
    args.runGh = async (argv) =>
      argv[0] === "run"
        ? `check\tUNKNOWN STEP\t2026-12-23T07:00:56.0174277Z [command]/usr/bin/git -c protocol.version=2 fetch --depth=1 origin +${newer}:refs/remotes/pull/7/merge`
        : JSON.stringify({
            sha: newer,
            parents: [{ sha: tested }, { sha: second }],
          });
    args.state.read = async () => ({
      lastDelivered: delivered,
      acceptance: { status: "accepted", head: delivered, base, ...change },
    });
    return followThrough(args);
  };
  assert.match(await report(), /Verified accepted delivery through merge/);
  for (const change of [{ status: "rejected" }, { head: newer }])
    assert.doesNotMatch(await report(change), /Verified accepted/);
  assert.doesNotMatch(await report({}, githubCommit([])), /Verified accepted/);
  assert.match(await report({ base: newer }), /Verified accepted/);
  assert.match(await report({}, undefined, newer), /Integration: stale/);
  for (const missing of [
    { state: "OPEN", headRefOid: delivered },
    { ...pr, mergeCommit: { oid: merge } },
  ]) {
    const result = await report({}, undefined, base, delivered, missing);
    assert.match(result, /Integration: unconfirmed/);
    assert.doesNotMatch(result, /Verified accepted/);
  }
  assert.match(
    await report({}, undefined, base, newer),
    /Integration: unconfirmed/,
  );
  pr.mergeCommit.parents = { nodes: [] };
  const missingBase = await report();
  assert.match(missingBase, /Integration: unconfirmed/);
  assert.doesNotMatch(missingBase, /Verified accepted/);
});
