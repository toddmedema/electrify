const assert = require("node:assert/strict");
const { test } = require("node:test");
const { followThrough, requiredStatus } = require("./pr-repair-follow-through");

const repository = "toddmedema/electrify";
const base = "a".repeat(40);
const delivered = "b".repeat(40);
const newer = "c".repeat(40);
const merge = "d".repeat(40);
const now = Date.parse("2026-12-05T10:00:00Z");
const aggregate = {
  __typename: "CheckRun",
  isRequired: true,
  name: "check",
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
  const openaiReads = [];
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
        return {
          sessions: [
            "sess_pending",
            "sess_blocked",
            "sess_delivered",
            "sess_older",
          ],
        };
      },
    },
    async openai(route, options) {
      assert.equal(options, undefined, "checkpoint inspection is read-only");
      openaiReads.push(route);
      const id = route.split("/")[3];
      if (!route.includes("/turns"))
        return {
          id,
          status: id === "sess_pending" ? "running" : "idle",
          metadata: {
            workflow: "electrify-pr-repair-v1",
            repository,
            pr: "7",
            head: base,
          },
        };
      if (!route.includes("/items"))
        return { data: [{ id: "test_turn", status: "completed" }] };
      return {
        data: [
          {
            type: "message",
            role: "assistant",
            phase: "final_answer",
            status: "completed",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  status: id === "sess_blocked" ? "validated" : "repaired",
                  commit: delivered,
                  summary: "private marker should not be printed",
                }),
              },
            ],
          },
        ],
      };
    },
  };
  return { args, githubReads, stateReads, openaiReads };
}

test("reports the latest pushed receipt, not active or locally validated work, and never treats green as merged", async () => {
  const { args, githubReads, stateReads, openaiReads } = fixture();
  const summary = await followThrough(args);
  assert.match(summary, /required CI \*\*green\*\*; PR \*\*open\*\*/);
  assert.match(summary, new RegExp(delivered));
  assert.doesNotMatch(summary, /private marker|merged|sess_/);
  assert.equal(githubReads.length, 2);
  assert.deepEqual(stateReads, [7]);
  assert.ok(!openaiReads.some((route) => route.includes("sess_older")));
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

test("a cross-PR receipt cannot cause a check lookup or expose API error details", async () => {
  const { args, githubReads } = fixture();
  args.openai = async () => ({
    id: "sess_pending",
    metadata: {
      workflow: "electrify-pr-repair-v1",
      repository,
      pr: "123",
      head: base,
    },
  });
  const summary = await followThrough(args);
  assert.match(summary, /#7: could not verify repair follow-through/);
  assert.doesNotMatch(summary, /sess_pending|123/);
  assert.equal(githubReads.length, 1);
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
