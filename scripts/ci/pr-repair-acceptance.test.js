const { test } = require("node:test");
const assert = require("node:assert/strict");
const { acceptanceReader } = require("./pr-repair-acceptance");

const repository = "toddmedema/electrify";
const [head, base, tested, merge] = ["a", "b", "c", "d"].map((c) =>
  c.repeat(40),
);

// GitHub's answers for a delivered PR whose required CI ran before master moved.
function reader(mergeStateStatus) {
  const pull = {
    number: 7,
    state: "OPEN",
    isDraft: false,
    isCrossRepository: false,
    mergeable: "MERGEABLE",
    mergeStateStatus,
    autoMergeRequest: { enabledAt: "2026-12-23T00:00:00Z" },
    headRefOid: head,
    baseRef: { target: { oid: base } },
    commits: { nodes: [] },
  };
  const object = {
    oid: head,
    statusCheckRollup: {
      contexts: {
        pageInfo: { hasNextPage: false },
        nodes: [
          {
            __typename: "CheckRun",
            name: "check",
            isRequired: true,
            status: "COMPLETED",
            conclusion: "SUCCESS",
            detailsUrl: `https://github.com/${repository}/actions/runs/1/job/2`,
            checkSuite: {
              app: { slug: "github-actions" },
              workflowRun: {
                event: "pull_request",
                file: { path: ".github/workflows/workflow.yml" },
              },
            },
          },
        ],
      },
    },
  };
  const runGh = async (args) => {
    if (args[0] === "run")
      return `check\tUNKNOWN STEP\t2026-12-23T07:00:56.0174277Z [command]/usr/bin/git fetch origin +${merge}:refs/remotes/pull/7/merge`;
    if (args[1] === "graphql")
      return JSON.stringify({
        data: { repository: { pullRequest: pull, object } },
      });
    return JSON.stringify({
      sha: merge,
      parents: [{ sha: tested }, { sha: head }],
    });
  };
  return acceptanceReader(
    repository,
    runGh,
    () => pull,
  )({ pr: 7, head, base }, head);
}

test("only GitHub's own BEHIND or BLOCKED state asks for more than waiting", async () => {
  // An old tested base doesn't stop a merge unless branch rules say so, and a
  // failing optional check (UNSTABLE) doesn't block one either.
  for (const status of ["CLEAN", "UNSTABLE"]) {
    const live = await reader(status);
    assert.equal(live.testedBase, tested);
    assert.equal(live.behind, false, status);
    assert.equal(live.blocked, false, status);
  }
  assert.equal((await reader("BEHIND")).behind, true);
  assert.equal((await reader("BLOCKED")).blocked, true);
});
