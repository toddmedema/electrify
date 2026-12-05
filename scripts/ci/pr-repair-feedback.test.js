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
  baseRefOid: base,
  comments: { nodes: comments },
  reviews: { nodes: reviews },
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
  const records = [1, 2, 3, 4].map((pr) => ({ pr, head, base }));
  const logs = [];
  const pulls = {
    1: pull([notice()]),
    2: { ...pull(), headRefOid: base },
    3: pull(),
    4: null,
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
  assert.match(logs.join("\n"), /#4: scope changed/);
  assert.doesNotMatch(logs.join("\n"), /<!--|Please wait/);
});
