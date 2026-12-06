const { test } = require("node:test");
const assert = require("node:assert/strict");
const { cooldown, readyRepairs } = require("./pr-repair-feedback");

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
