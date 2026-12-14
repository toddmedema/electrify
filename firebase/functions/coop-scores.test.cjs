const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCoopScores } = require("./coop-scores.cjs");

function setup() {
  const boards = new Map();
  return createCoopScores({
    collection: () => ({
      doc: (key) => {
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
        get: ({ entries, account }) =>
          Promise.resolve({
            exists: entries.has(account),
            data: () => entries.get(account),
          }),
        set: ({ entries, account }, score) => entries.set(account, score),
      }),
  });
}

test("co-op boards rank team bests and isolate location, difficulty, and roster size", async () => {
  const scores = setup();
  const board = { locationId: "SF", difficulty: "Manager", playerCount: 2 };
  const companyNames = ["Valley", "North"];
  await scores(
    "scores/submit",
    { account: "first" },
    { ...board, score: 10, companies: companyNames },
  );
  await scores(
    "scores/submit",
    { account: "first" },
    { ...board, score: -5, companies: ["Old", "Run"] },
  );
  await scores(
    "scores/submit",
    { account: "second" },
    { ...board, score: 42, companies: ["Harbor", "West"] },
  );
  const actor = { account: "reader" };
  assert.deepEqual(await scores("scores/read", actor, board), [
    { score: 42, companies: ["Harbor", "West"] },
    { score: 10, companies: companyNames },
  ]);
  for (const change of [
    { locationId: "Sacramento" },
    { difficulty: "VP" },
    { playerCount: 3 },
    { playerCount: 4 },
  ]) {
    assert.deepEqual(
      await scores("scores/read", actor, { ...board, ...change }),
      [],
    );
  }
  await scores(
    "scores/submit",
    { account: "first" },
    { ...board, score: 70, companies: companyNames },
  );
  assert.deepEqual(await scores("scores/read", actor, board), [
    { score: 70, companies: companyNames },
    { score: 42, companies: ["Harbor", "West"] },
  ]);
});

test("co-op score submission requires a bounded, whole score and one company per seat", async () => {
  const scores = setup();
  const actor = { account: "first" };
  const board = { locationId: "SF", difficulty: "Manager", playerCount: 2 };
  const entry = { ...board, score: 50, companies: ["West", "North"] };
  for (const change of [
    { companies: ["West"] },
    { companies: ["West", ""] },
    { score: 1.5 },
    { playerCount: 5 },
    { difficulty: "Other" },
  ]) {
    await assert.rejects(
      scores("scores/submit", actor, { ...entry, ...change }),
      { status: 400 },
    );
  }
  assert.deepEqual(await scores("scores/read", actor, board), []);
});
