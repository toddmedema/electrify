const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  codeRabbitResolver,
  cooldown,
  readyRepairs,
} = require("./pr-repair-feedback");

const head = "a".repeat(40);
const base = "b".repeat(40);
const now = Date.parse("2026-12-05T10:00:00Z");
const when = (seconds) => new Date(now + seconds * 1000).toISOString();
const bot = { __typename: "Bot", login: "coderabbitai[bot]" };
const notice = (
  author = bot,
  updatedAt = when(-10),
  duration = "6 minutes and 43 seconds",
) => ({
  author,
  updatedAt,
  body: `<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->\nPlease wait **${duration}** before requesting another review.`,
});
const pull = (comments = [], reviews = []) => ({
  state: "OPEN",
  isDraft: false,
  isCrossRepository: false,
  headRefOid: head,
  baseRefOid: "c".repeat(40),
  baseRef: { target: { oid: base } },
  comments: { nodes: comments },
  reviews: { nodes: reviews },
  id: "pr_node",
});

test("honors a bounded authenticated CodeRabbit cooldown; no generic skipped/review comment counts", () => {
  assert.equal(cooldown(pull([notice()]), head, now), now + 393_000);
  assert.equal(
    cooldown(pull([notice(bot, when(-10), "3 hours")]), head, now),
    now + 3590_000,
  );
  assert.equal(
    cooldown(pull([notice(bot, when(-400))]), head, now),
    now + 3000,
  );
  assert.equal(cooldown(pull([notice(bot, when(-450))]), head, now), null);
  assert.equal(
    cooldown(pull([notice({ ...bot, __typename: "User" })]), head, now),
    null,
  );
  assert.equal(
    cooldown(pull([notice({ ...bot, login: "not-coderabbitai" })]), head, now),
    null,
  );
  assert.equal(
    cooldown(pull([notice(bot, when(-1), "unknown")]), head, now),
    null,
  );
  assert.equal(
    cooldown(pull([{ ...notice(), body: "Review skipped" }]), head, now),
    null,
  );
});

test("a newer verified CodeRabbit review clears cooldown only for the exact head", () => {
  const review = { author: bot, submittedAt: when(-5), commit: { oid: head } };
  assert.equal(cooldown(pull([notice()], [review]), head, now), null);
  assert.equal(
    cooldown(
      pull([notice()], [{ ...review, commit: { oid: base } }]),
      head,
      now,
    ),
    now + 393_000,
  );
  assert.equal(
    cooldown(
      pull([notice()], [{ ...review, author: { ...bot, __typename: "User" } }]),
      head,
      now,
    ),
    now + 393_000,
  );
});

test("a cooldown or changed scope prevents its dispatch without blocking unrelated PRs", () => {
  const records = [1, 2, 3, 4, 5].map((pr) => ({
    pr,
    head,
    base,
    failed: ["check"],
  }));
  const logs = [];
  const pulls = {
    1: pull([notice()]),
    2: { ...pull(), headRefOid: base },
    3: pull(),
    4: null,
    5: { ...pull(), baseRef: { target: { oid: "d".repeat(40) } } },
  };
  const ready = readyRepairs(records, (pr) => pulls[pr], {
    now,
    log: (text) => logs.push(text),
  });
  assert.deepEqual(
    ready.map(({ pr }) => pr),
    [3],
  );
  assert.match(logs.join("\n"), /#1: CodeRabbit cooldown until/);
  assert.match(logs.join("\n"), /#2: scope changed/);
  assert.match(logs.join("\n"), /#4: GitHub feedback state unavailable/);
  assert.doesNotMatch(logs.join("\n"), /<!--|Please wait/);
});

test("passes through only still-unresolved in-scope thread IDs and drops a feedback-only no-op", () => {
  const reviewThreads = [
    { id: "resolved", isResolved: true, pullRequest: { id: "pr_node" } },
    { id: "unresolved", isResolved: false, pullRequest: { id: "pr_node" } },
    { id: "otherPr", isResolved: false, pullRequest: { id: "other" } },
  ];
  const records = [
    {
      pr: 1,
      head,
      base,
      failed: [],
      threadIds: ["resolved"],
      ownerThreadIds: ["otherPr"],
    },
    { pr: 2, head, base, failed: ["check"], threadIds: ["resolved"] },
    {
      pr: 3,
      head,
      base,
      failed: [],
      threadIds: ["otherPr"],
      ownerThreadIds: ["unresolved"],
    },
  ];
  const ready = readyRepairs(records, () => ({ ...pull(), reviewThreads }), {
    now,
    log() {},
  });
  assert.deepEqual(
    ready.map(({ pr, threadIds, ownerThreadIds }) => ({
      pr,
      threadIds,
      ownerThreadIds,
    })),
    [
      { pr: 2, threadIds: [], ownerThreadIds: [] },
      { pr: 3, threadIds: [], ownerThreadIds: ["unresolved"] },
    ],
  );
});

test("supplies only authenticated CodeRabbit text from the exact scoped PR", () => {
  const comment = { author: bot, body: "A".repeat(4000), updatedAt: when(0) };
  const thread = (id, author = bot, pr = "pr_node", isResolved = false) => ({
    id,
    isResolved,
    path: "src/example.js",
    originalLine: 12,
    pullRequest: { id: pr },
    comments: { nodes: [{ ...comment, author }] },
  });
  const reviewThreads = [
    thread("PRRT_bot"),
    thread("PRRT_human", { ...bot, __typename: "User" }),
    thread("PRRT_foreign", bot, "other"),
    thread("PRRT_closed", bot, "pr_node", true),
  ];
  const record = {
    pr: 27,
    head,
    base,
    failed: ["check"],
    threadIds: reviewThreads.map(({ id }) => id),
  };
  const [ready] = readyRepairs([record], () => ({ ...pull(), reviewThreads }), {
    now,
  });
  assert.deepEqual(ready.reviewThreads, [
    {
      id: "PRRT_bot",
      path: "src/example.js",
      line: 12,
      updatedAt: comment.updatedAt,
      body: "A".repeat(3500),
    },
  ]);
});

test("only a still-open bot thread on the delivered head may be resolved", () => {
  const ids = [
    "valid",
    "human",
    "edited",
    "advanced",
    "foreign",
    "other_pr",
    "closed",
  ];
  const targets = ids.map((id) => ({ id, updatedAt: when(0) }));
  const pullRequest = {
    state: "OPEN",
    number: 27,
    isCrossRepository: false,
    isDraft: false,
    repository: { nameWithOwner: "owner/repo" },
    headRefOid: head,
  };
  const mutations = [];
  const resolve = codeRabbitResolver("owner/repo", (args) => {
    const id = args.at(-1).slice("thread=".length);
    if (args[2].includes("mutation")) {
      mutations.push(id);
      return {
        data: { resolveReviewThread: { thread: { id, isResolved: true } } },
      };
    }
    return {
      data: {
        node: {
          id,
          isResolved: id === "closed",
          pullRequest: {
            ...pullRequest,
            number: id === "other_pr" ? 43 : pullRequest.number,
            headRefOid: id === "advanced" ? base : head,
            repository:
              id === "foreign"
                ? { nameWithOwner: "other/repo" }
                : pullRequest.repository,
          },
          comments: {
            nodes: [
              {
                author: id === "human" ? { ...bot, __typename: "User" } : bot,
                updatedAt: when(id === "edited" ? 1 : 0),
              },
            ],
          },
        },
      },
    };
  });
  assert.equal(resolve({ pr: 27, commit: head, threads: targets }), 1);
  assert.deepEqual(mutations, ["valid"]);
});

test("checks every page of the recent comment window and defers an incomplete window", () => {
  const { readSnapshot } = require("./pr-repair-feedback");
  const other = {
    user: { type: "User", login: "somebody" },
    updated_at: when(-5),
    body: "comment",
  };
  const seen = [];
  const snapshot = readSnapshot(
    "owner/repo",
    1,
    [],
    (args) => {
      if (args[0] === "graphql")
        return { data: { repository: { pullRequest: pull() }, nodes: [] } };
      assert.ok(args.includes("repos/owner/repo/issues/1/comments"));
      assert.ok(args.includes(`since=${when(-3600)}`));
      seen.push(args.at(-1));
      return args.includes("page=1")
        ? Array(25).fill(other)
        : [
            {
              user: { type: "Bot", login: bot.login },
              updated_at: when(-10),
              body: notice().body,
            },
          ];
    },
    () => now,
  );
  assert.deepEqual(seen, ["page=1", "page=2"]);
  assert.equal(cooldown(snapshot, head, now), now + 393000);
  assert.equal(
    readSnapshot(
      "owner/repo",
      1,
      [],
      () => Array(25).fill(other),
      () => now,
    ),
    null,
  );
});

test("uses the time after each PR fetch, including a notice posted during the read", () => {
  let current = now;
  const ready = readyRepairs(
    [{ pr: 1, head, base, failed: ["check"] }],
    () => {
      current += 2000;
      return pull([
        {
          ...notice(bot, when(1)),
          body: "<!-- coderabbit-ai-generated:v1 -->\nReview rate limited. More included reviews will be available in 13 minutes.",
        },
      ]);
    },
    { now: () => current, log() {} },
  );
  assert.deepEqual(ready, []);
});

test("a fork with current actionable feedback reaches the dispatcher for authorization", () => {
  const record = { pr: 27, head, base, failed: ["check"] };
  const ready = readyRepairs([record], () => ({
    ...pull(),
    isCrossRepository: true,
  }));
  assert.deepEqual(
    ready.map((entry) => entry.pr),
    [27],
  );
});
