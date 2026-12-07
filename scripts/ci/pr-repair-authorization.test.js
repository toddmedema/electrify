const { test } = require("node:test");
const assert = require("node:assert/strict");
const { repairAuthorization } = require("./pr-repair-authorization");

const repository = "toddmedema/electrify";
const pr = 27;
const head = "a".repeat(40);
const otherHead = "b".repeat(40);
const todd = { type: "User", login: "toddmedema", id: 775657 };
const app = { type: "Bot", login: "repair[bot]", id: 100 };
const stranger = { type: "User", login: "someone", id: 101 };
const branch = "topic/test";
const ref = `refs/heads/${branch}`;
const push = { ref, after: head, actor: todd, activity_type: "push" };
const approval = {
  body: `/approve-repair ${head}`,
  lastEditedAt: null,
  isMinimized: false,
  authorAssociation: "COLLABORATOR",
  author: { __typename: "User", login: "maintainer", databaseId: 234 },
};

async function decide({
  author = todd,
  activity = [push],
  source = repository,
  comments = [],
  role = "maintain",
  reviewerId = 234,
  liveHead = head,
  approvalHead = head,
  pullOverrides = {},
  pages,
} = {}) {
  const checked = [];
  const pulls = {
    number: pr,
    state: "open",
    draft: false,
    user: author,
    base: { repo: { full_name: repository } },
    head: { repo: { full_name: source }, sha: liveHead, ref: branch },
    ...pullOverrides,
  };
  const authorize = repairAuthorization({
    repository,
    appSlug: "repair",
    readPull: async (number) => {
      assert.equal(number, pr);
      return pulls;
    },
    runGh: async ([cmd, route, ...args]) => {
      assert.equal(cmd, "api");
      checked.push(route);
      if (
        route ===
        `repos/${source}/activity?ref=${encodeURIComponent(ref)}&direction=desc&per_page=1`
      ) {
        if (!activity) throw new Error("unavailable");
        return JSON.stringify(activity);
      }
      if (route === "graphql") {
        assert.ok(args.includes(`pr=${pr}`));
        assert.ok(
          args.includes("owner=toddmedema") && args.includes("repo=electrify"),
        );
        const page = pages?.[args.includes("before=cursor") ? 1 : 0];
        return JSON.stringify({
          data: {
            repository: {
              pullRequest: {
                state: "OPEN",
                isDraft: false,
                headRefOid: approvalHead,
                comments: page ?? {
                  nodes: comments,
                  pageInfo: { hasPreviousPage: false },
                },
              },
            },
          },
        });
      }
      if (route.endsWith("/collaborators/former/permission"))
        throw new Error("not found");
      assert.equal(
        route,
        `repos/${repository}/collaborators/maintainer/permission`,
      );
      return JSON.stringify({
        user: { id: reviewerId },
        role_name: role,
        permission: "write",
      });
    },
  });
  return { scope: await authorize({ pr, head }), checked };
}

test("trusts authenticated PR authors and exact source branch updates by Todd and his delivery App", async () => {
  for (const [author, actor] of [
    [todd, todd],
    [app, todd],
    [todd, app],
  ]) {
    const { scope, checked } = await decide({
      author,
      activity: [{ ...push, actor }],
    });
    assert.equal(scope, "same-repository");
    assert.equal(checked.length, 1);
  }
  assert.equal((await decide({ source: "toddmedema/fork" })).scope, "fork");
});

test("an untrusted opener, impersonated actor, or missing or stale push requires approval", async () => {
  for (const options of [
    { author: stranger },
    { author: { ...todd, id: stranger.id } },
    { activity: null },
    { activity: [] },
    { activity: [{ ...push, ref: "refs/heads/elsewhere" }] },
    { activity: [{ ...push, after: otherHead }] },
    { activity: [{ ...push, actor: stranger }, push] },
    { activity: [{ ...push, actor: { ...app, type: "User" } }] },
    {
      activity: [{ ...push, actor: { ...app, login: "github-actions[bot]" } }],
    },
    { activity: [{ ...push, activity_type: "branch_deletion" }] },
  ])
    assert.equal((await decide(options)).scope, null, JSON.stringify(options));
});

test("only a fresh explicit comment for this head from a current human maintainer authorizes repair", async () => {
  const approved = { author: stranger, comments: [approval] };
  assert.equal((await decide(approved)).scope, "same-repository");
  assert.equal(
    (await decide({ ...approved, role: "admin", source: "someone/fork" }))
      .scope,
    "fork",
  );
  assert.equal(
    (await decide({ comments: [approval], activity: null })).scope,
    "same-repository",
  );
  const former = {
    ...approval,
    author: { ...approval.author, login: "former", databaseId: 567 },
  };
  assert.equal(
    (await decide({ ...approved, comments: [former, approval] })).scope,
    "same-repository",
  );
  for (const options of [
    { comments: [{ ...approval, authorAssociation: "CONTRIBUTOR" }] },
    { role: "write" },
    { reviewerId: 999 },
    { liveHead: otherHead },
    { approvalHead: otherHead },
    { pullOverrides: { state: "closed" } },
    { pullOverrides: { draft: true } },
    { pullOverrides: { number: pr + 1 } },
    { pullOverrides: { base: { repo: { full_name: "someone/else" } } } },
    { comments: [{ ...approval, body: `/approve-repair ${otherHead}` }] },
    { comments: [{ ...approval, body: "> " + approval.body }] },
    { comments: [{ ...approval, lastEditedAt: "2026-12-06T00:00:00Z" }] },
    { comments: [{ ...approval, isMinimized: true }] },
    {
      comments: [
        { ...approval, author: { ...approval.author, __typename: "Bot" } },
      ],
    },
  ])
    assert.equal(
      (await decide({ ...approved, ...options })).scope,
      null,
      JSON.stringify(options),
    );
  assert.equal(
    (
      await decide({
        ...approved,
        pages: [
          {
            nodes: [],
            pageInfo: { hasPreviousPage: true, startCursor: "cursor" },
          },
          { nodes: [approval], pageInfo: { hasPreviousPage: false } },
        ],
      })
    ).scope,
    "same-repository",
  );
});
