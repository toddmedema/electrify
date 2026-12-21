const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCoopScores } = require("./coop-scores.cjs");

const board = {
  mode: "standard",
  locationId: "SF",
  difficulty: "Manager",
  playerCount: 2,
  ownership: "Investor",
  durationMonths: 240,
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
test("team bests require confirmed host results and isolate all board rules", async () => {
  const room = {};
  const scores = setup(room);
  const submit = async (account, score, companies) => {
    Object.assign(room, confirmed(account, score, companies));
    const payload = { ...board, ...match, score, companies };
    const actor = { account, binding: "binding" };
    await scores("scores/submit", actor, payload);
    await scores("scores/submit", actor, payload);
  };
  await submit("first", 10, ["Valley", "North"]);
  await submit("first", -5, ["Old", "Run"]);
  assert.deepEqual(room.teamPlacement, { matchId: match.matchId, rank: null });
  await submit("second", 42, ["Harbor", "West"]);
  assert.deepEqual(room.teamPlacement, { matchId: match.matchId, rank: 1 });
  const read = (changes = {}) =>
    scores("scores/read", { account: "reader" }, { ...board, ...changes });
  assert.deepEqual(await read(), [
    { score: 42, companies: ["Harbor", "West"] },
    { score: 10, companies: ["Valley", "North"] },
  ]);
  for (const changes of [
    { locationId: "LA" },
    { playerCount: 3 },
    { playerCount: 4 },
    { difficulty: "VP" },
  ])
    assert.deepEqual(await read(changes), []);
  await submit("first", 70, ["Valley", "North"]);
  assert.deepEqual(await read(), [
    { score: 70, companies: ["Valley", "North"] },
    { score: 42, companies: ["Harbor", "West"] },
  ]);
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
    { ownership: "Public" },
    { durationMonths: 12 },
    { durationMonths: 0 },
  ])
    await assert.rejects(submit(change), { status: 400 });
  for (const change of [
    { score: 51 },
    { companies: ["Bay", "North"] },
    { matchId: "another" },
  ])
    await assert.rejects(submit(change), { status: 409 });
  delete room.head.ranking;
  await assert.rejects(submit(), { status: 409 });
  assert.deepEqual(await scores("scores/read", {}, board), []);
});

test("overlapping wins from two rooms keep the same host's best score", async () => {
  const companies = ["North", "Bay"];
  const rooms = new Map([
    ["first", confirmed("host", 70, companies)],
    ["second", confirmed("host", 10, companies)],
  ]);
  const scores = createCoopScores(scoreStore(rooms));
  const actor = { account: "host", binding: "binding" };
  const submit = (roomId, score) =>
    scores("scores/submit", actor, {
      ...board,
      ...match,
      roomId,
      score,
      companies,
    });
  await Promise.all([submit("first", 70), submit("second", 10)]);
  assert.deepEqual(await scores("scores/read", actor, board), [
    { score: 70, companies },
  ]);
});

test("an expired lease cannot publish, and renewal allows a retry", async (t) => {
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
  assert.deepEqual(await scores("scores/read", actor, board), [
    { companies, score: 70 },
  ]);
});

test("only Standard can add to the new board; legacy history is left alone", async () => {
  const actor = { account: "host", binding: "binding" };
  const companies = ["North", "Bay"];
  const room = confirmed("host", 50, companies);
  const db = scoreStore(new Map([[match.roomId, room]]));
  const history = db
    .collection("coopScoreBoardsV2")
    .doc("SF:Manager:2:Investor:240")
    .collection("scores");
  await db.runTransaction(async (tx) =>
    tx.set(history.doc(actor.account), { score: 900, companies }),
  );
  const scores = createCoopScores(db);
  const payload = { ...match, ...board, score: 50, companies };
  const { mode: _mode, ...legacy } = payload;
  await assert.rejects(scores("scores/submit", actor, legacy), {
    status: 409,
  });
  await assert.rejects(
    scores("scores/submit", actor, { ...payload, mode: "custom" }),
    {
      status: 409,
    },
  );
  delete room.head.ranking.mode;
  await assert.rejects(scores("scores/submit", actor, payload), {
    status: 409,
  });
  room.head.ranking.mode = "standard";
  assert.deepEqual(await scores("scores/read", actor, board), []);
  await scores("scores/submit", actor, payload);
  assert.deepEqual(await scores("scores/read", actor, board), [
    { score: 50, companies },
  ]);
  const historical = await history.orderBy("score", "desc").limit(10).get();
  assert.deepEqual(
    historical.docs.map((doc) => doc.data()),
    [{ score: 900, companies }],
  );
});
