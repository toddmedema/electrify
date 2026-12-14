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
function setup(room = {}) {
  const boards = new Map();
  return createCoopScores({
    collection: (name) => ({
      doc: (key) => {
        if (name === "coopRooms") return { room };
        const entries = boards.get(key) ?? new Map();
        boards.set(key, entries);
        return {
          collection: () => ({
            doc: (account) => ({ entries, account }),
            orderBy: (field, direction) => ({
              limit: (limit) => ({
                get: async () => {
                  assert.equal(direction, "desc");
                  return {
                    docs: [...entries.values()]
                      .sort((a, b) => b[field] - a[field])
                      .slice(0, limit)
                      .map((entry) => ({ data: () => entry })),
                  };
                },
              }),
            }),
          }),
        };
      },
    }),
    runTransaction: (apply) =>
      apply({
        get: ({ entries, account, room }) =>
          room
            ? { exists: true, data: () => ({ room }) }
            : Promise.resolve({
                exists: entries.has(account),
                data: () => entries.get(account),
              }),
        set: ({ entries, account }, score) => entries.set(account, score),
      }),
  });
}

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
  await submit("second", 42, ["Harbor", "West"]);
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
    { ownership: "Investor" },
    { durationMonths: 12 },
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
