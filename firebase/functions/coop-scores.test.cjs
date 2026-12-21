const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCoopScores } = require("./coop-scores.cjs");

const board = {
  locationId: "SF",
  difficulty: "Manager",
  playerCount: 2,
  ownership: "Public",
  durationMonths: 60,
};
const match = { roomId: "room", matchId: "match" };
const { scoreStore } = require("../../scripts/testing/coop-score-store");
const setup = (room = {}) =>
  createCoopScores(scoreStore(new Map([[match.roomId, room]])));

function confirmed(account, score, companies, rule = board) {
  return {
    locked: true,
    epoch: "epoch",
    leaseUntil: Date.now() + 60000,
    expiresAt: Date.now() + 60000,
    hostId: "host",
    members: [{ id: "host", account, binding: "binding", active: true }],
    head: {
      epoch: "epoch",
      matchId: match.matchId,
      ranking: { ...rule, score, companies },
    },
  };
}
test("preserves historical records but never writes another custom result", async () => {
  const actor = { account: "host", binding: "binding" };
  const companies = ["North", "Bay"];
  const db = scoreStore(
    new Map([[match.roomId, confirmed("host", 50, companies)]]),
  );
  const existing = { score: 42, companies: ["Old", "Team"] };
  const boardKey = "SF:Manager:2:Public:60";
  await db.runTransaction(async (transaction) => {
    transaction.set(
      db
        .collection("coopScoreBoardsV2")
        .doc(boardKey)
        .collection("scores")
        .doc(actor.account),
      existing,
    );
  });
  const scores = createCoopScores(db);
  const submission = { ...board, ...match, score: 50, companies };
  await scores("scores/submit", actor, submission);
  await scores("scores/submit", actor, submission);
  assert.deepEqual(await scores("scores/read", actor, board), [existing]);
});
test("rejects nonhosts, unfinished games, invalid and inconsistent submissions", async () => {
  const companies = ["North", "Bay"];
  const room = confirmed("host", 50, companies);
  const scores = setup(room);
  const submit = (change = {}, account = "host") =>
    scores(
      "scores/submit",
      { account, binding: "binding" },
      { ...match, ...board, score: 50, companies, ...change },
    );
  await assert.rejects(submit({}, "guest"), { status: 403 });
  for (const change of [
    { companies: ["West"] },
    { companies: ["West", ""] },
    { score: 1.5 },
    { playerCount: 5 },
    { difficulty: "Other" },
    { ownership: "Other" },
    { durationMonths: 0 },
  ])
    await assert.rejects(submit(change), { status: 400 });
  for (const change of [
    { score: 51 },
    { companies: ["Bay", "North"] },
    { ownership: "Investor" },
    { durationMonths: 12 },
    { matchId: "another" },
  ])
    await assert.rejects(submit(change), { status: 409 });
  delete room.head.ranking;
  await assert.rejects(submit(), { status: 409 });
  assert.deepEqual(await scores("scores/read", {}, board), []);
});

test("an expired lease cannot submit, and a renewed client can finish normally", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const companies = ["North", "Bay"];
  const room = confirmed("host", 70, companies);
  const scores = setup(room);
  const actor = { account: "host", binding: "binding" };
  const submit = () =>
    scores("scores/submit", actor, {
      ...board,
      ...match,
      companies,
      score: 70,
    });
  room.leaseUntil = Date.now();
  await assert.rejects(submit(), { status: 409 });
  assert.deepEqual(await scores("scores/read", actor, board), []);
  room.leaseUntil = Date.now() + 1;
  await submit();
  assert.deepEqual(await scores("scores/read", actor, board), []);
});
