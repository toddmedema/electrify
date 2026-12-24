const assert = require("node:assert/strict");
const { after, before, beforeEach, test } = require("node:test");
const { readFileSync } = require("node:fs");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getCountFromServer,
  query,
  where,
  setDoc,
  setLogLevel,
} = require("firebase/firestore");
setLogLevel("silent");
const catalog = require("../src/achievements/AchievementCatalog.json");
let environment;
const empty = () => ({ version: 1, earned: [], tutorials: [], wins: [] });
const progress = () => ({
  ...empty(),
  earned: ["FIRST_SPARK"],
  tutorials: [0],
});
const ref = (uid = "alice", owner = uid, id = "current") =>
  doc(
    (uid
      ? environment.authenticatedContext(uid)
      : environment.unauthenticatedContext()
    ).firestore(),
    "users",
    owner,
    "achievementProgress",
    id,
  );
before(async () => {
  environment = await initializeTestEnvironment({
    projectId: "demo-electrify-achievements",
    firestore: {
      rules: readFileSync("firebase/firestore.rules", "utf8"),
      host: "127.0.0.1",
      port: 9383,
    },
  });
});
beforeEach(async () => environment.clearFirestore());
after(async () => environment?.cleanup());

test("only the signed-in owner can read or write private achievement history", async () => {
  await assertSucceeds(setDoc(ref(), progress()));
  await assertSucceeds(getDoc(ref()));
  await assertFails(getDoc(ref("bob", "alice")));
  await assertFails(getDoc(ref(null, "alice")));
  await assertFails(setDoc(ref("bob", "alice"), progress()));
  await assertFails(setDoc(ref(null, "alice"), progress()));
  await assertFails(deleteDoc(ref()));
  await assertFails(
    getDocs(
      collection(
        environment.authenticatedContext("alice").firestore(),
        "users",
        "alice",
        "achievementProgress",
      ),
    ),
  );
  await assertFails(setDoc(ref("alice", "alice", "other"), progress()));
});

test("the catalog, tutorial and scenario difficulty lists accept the full bounded history", async () => {
  const tutorials = [0, 1, 2, 4, 3, 5, 112];
  const wins = catalog
    .filter((entry) => entry.scenarioId >= 100)
    .flatMap(({ scenarioId }) =>
      ["Intern", "Employee", "Manager", "VP", "CEO"].map(
        (difficulty) => `${scenarioId}:${difficulty}`,
      ),
    );
  await assertSucceeds(
    setDoc(ref(), {
      version: 1,
      earned: catalog.map(({ id }) => id),
      tutorials,
      wins,
    }),
  );
});

test("malformed and oversized records are rejected", async () => {
  for (const patch of [
    { version: 2 },
    { earned: ["UNKNOWN"] },
    { earned: ["FIRST_SPARK", "FIRST_SPARK"] },
    { earned: Array(36).fill("FIRST_SPARK") },
    { tutorials: [113] },
    { tutorials: [0, 0] },
    { wins: ["101:Unknown"] },
    { wins: ["0:CEO"] },
    { wins: ["101:CEO", "101:CEO"] },
    { extra: true },
    { tutorials: "0" },
    { version: "1" },
  ])
    await assertFails(setDoc(ref(), { ...empty(), ...patch }));
  await assertFails(setDoc(ref(), { version: 1, earned: [] }));
});

test("updates can union new awards but cannot erase any earned evidence", async () => {
  await assertSucceeds(setDoc(ref(), { ...progress(), wins: ["101:Intern"] }));
  await assertFails(setDoc(ref(), { ...empty(), wins: ["101:Intern"] }));
  await assertFails(setDoc(ref(), progress()));
  await assertFails(
    setDoc(ref(), { ...progress(), tutorials: [], wins: ["101:Intern"] }),
  );
  await assertSucceeds(
    setDoc(ref(), {
      ...progress(),
      earned: ["FIRST_SPARK", "OUT_OF_JUICE"],
      tutorials: [0, 1],
      wins: ["101:Intern", "102:CEO"],
    }),
  );
});

test("current competitive scores require completion and the three numeric categories", async () => {
  const db = environment.authenticatedContext("alice").firestore();
  const score = {
    uid: "alice",
    scenarioId: 101,
    difficulty: "CEO",
    scoreVersion: 2,
    outcome: "completed",
    score: 95,
    scoreBreakdown: { service: 80, financial: 20, environmental: -5 },
  };
  await assertSucceeds(setDoc(doc(db, "scores", "completed"), score));
  for (const [index, patch] of [
    { extra: "unsupported metadata" },
    { outcome: "bankrupt" },
    { outcome: "fired" },
    { outcome: null },
    { scoreVersion: 3 },
    { scoreVersion: "2" },
    { score: "95" },
    { scoreBreakdown: { service: 80, financial: 20 } },
    { scoreBreakdown: { ...score.scoreBreakdown, customers: 3 } },
    { scoreBreakdown: { ...score.scoreBreakdown, financial: "20" } },
  ].entries())
    await assertFails(
      setDoc(doc(db, "scores", `invalid-${index}`), { ...score, ...patch }),
    );
  await assertFails(
    setDoc(doc(db, "scores", "no-outcome"), {
      uid: "alice",
      scoreVersion: 2,
      score: 95,
      scoreBreakdown: score.scoreBreakdown,
    }),
  );
  // Old clients keep their archived formula; the current board filters these rows out.
  await assertSucceeds(
    setDoc(doc(db, "scores", "legacy"), { uid: "alice", score: 100 }),
  );
});

test("v3 starts authorized scenario seasons without changing the v2 rows", async () => {
  const db = environment.authenticatedContext("alice").firestore();
  const guest = environment.unauthenticatedContext().firestore();
  for (const scenarioId of [108, 111, 116]) {
    const score = {
      uid: "alice",
      scenarioId,
      difficulty: "CEO",
      scoreVersion: 3,
      outcome: "completed",
      score: 95,
      scoreBreakdown: { service: 80, financial: 20, environmental: -5 },
    };
    const archived = doc(db, "scores", "v2-" + scenarioId);
    await assertSucceeds(
      setDoc(archived, { ...score, scoreVersion: 2, score: 999.5 }),
    );
    const current = doc(db, "scores", "v3-" + scenarioId);
    if (scenarioId === 116) await assertFails(setDoc(current, score));
    else await assertSucceeds(setDoc(current, score));
    const board = await assertSucceeds(
      getDocs(
        query(
          collection(guest, "scores"),
          where("scenarioId", "==", scenarioId),
          where("scoreVersion", "==", 3),
          where("outcome", "==", "completed"),
        ),
      ),
    );
    assert.deepEqual(
      board.docs.map((row) => row.data()),
      scenarioId === 116 ? [] : [score],
    );
    const higher = await getCountFromServer(
      query(
        board.query,
        where("difficulty", "==", "CEO"),
        where("score", ">", 94),
      ),
    );
    assert.equal(higher.data().count, scenarioId === 116 ? 0 : 1);
    if (scenarioId === 116) {
      const marker = doc(db, "scoreSeasons", "116-v3");
      await assertFails(setDoc(marker, { open: true }));
      await assertFails(
        setDoc(doc(guest, "scoreSeasons", "116-v3"), { open: true }),
      );
      await environment.withSecurityRulesDisabled(async (admin) => {
        await setDoc(doc(admin.firestore(), "scoreSeasons", "116-v3"), {
          open: true,
        });
      });
      await assertFails(deleteDoc(marker));
      await assertFails(setDoc(marker, { open: false }));
      assert.equal((await getDoc(marker)).exists(), true);
      await assertSucceeds(setDoc(current, score));
      assert.deepEqual(
        (await getDocs(board.query)).docs.map((row) => row.data()),
        [score],
      );
      assert.equal(
        (
          await getCountFromServer(
            query(
              board.query,
              where("difficulty", "==", "CEO"),
              where("score", ">", 94),
            ),
          )
        ).data().count,
        1,
      );
    }
    assert.equal((await getDoc(archived)).data().score, 999.5);
    await assertFails(setDoc(archived, score));
    await assertFails(deleteDoc(archived));
    await assertFails(setDoc(doc(collection(guest, "scores")), score));
    const invalid = [
      { uid: "bob" },
      { scenarioId: "108" },
      { scenarioId: 101 },
      { scoreVersion: 4 },
      { outcome: "bankrupt" },
      { outcome: "fired" },
      { outcome: null },
      { scoreBreakdown: { service: 80, financial: 20 } },
      { scoreBreakdown: { ...score.scoreBreakdown, customers: 3 } },
    ];
    for (const value of [NaN, Infinity, -Infinity, 1.5]) {
      invalid.push({ score: value });
      for (const key of Object.keys(score.scoreBreakdown))
        invalid.push({
          scoreBreakdown: { ...score.scoreBreakdown, [key]: value },
        });
    }
    for (const patch of invalid)
      await assertFails(
        setDoc(doc(collection(db, "scores")), { ...score, ...patch }),
      );
    for (const key of ["scenarioId", "outcome"]) {
      const partial = { ...score };
      delete partial[key];
      await assertFails(setDoc(doc(collection(db, "scores")), partial));
    }
  }
});
test("municipal score seasons open exactly the affected boards and preserve archived scores", async () => {
  const db = environment.authenticatedContext("alice").firestore();
  const marker = doc(db, "scoreSeasons", "municipal-utilities-v1");
  const candidates = [
    100, 101, 102, 103, 104, 105, 106, 107, 108, 110, 113, 114, 115, 117, 126,
  ];
  const score = (scenarioId, scoreVersion) => ({
    uid: "alice",
    scenarioId,
    scoreVersion,
    difficulty: "CEO",
    outcome: "completed",
    score: 95,
    scoreBreakdown: { service: 80, financial: 20, environmental: -5 },
  });
  const row = (id, version) =>
    doc(db, "scores", "municipal-" + id + "-" + version);
  for (const id of candidates) {
    const previous = id === 108 ? 3 : 2;
    await assertSucceeds(setDoc(row(id, previous), score(id, previous)));
    await assertFails(setDoc(row(id, previous + 1), score(id, previous + 1)));
  }
  await assertFails(setDoc(marker, { open: true }));
  await environment.withSecurityRulesDisabled(async (admin) => {
    await setDoc(
      doc(admin.firestore(), "scoreSeasons", "municipal-utilities-v1"),
      { open: true },
    );
  });
  await assertFails(deleteDoc(marker));
  await assertFails(setDoc(marker, { open: false }));
  assert.equal((await getDoc(marker)).exists(), true);
  for (const id of candidates) {
    const previous = id === 108 ? 3 : 2;
    await assertSucceeds(
      setDoc(row(id, previous + 1), score(id, previous + 1)),
    );
    assert.deepEqual(
      (await getDoc(row(id, previous))).data(),
      score(id, previous),
    );
  }
  const legacy = doc(db, "scoreSeasons", "117-v4");
  await assertFails(setDoc(legacy, { open: true }));
  await assertFails(setDoc(row(117, 4), score(117, 4)));
  await environment.withSecurityRulesDisabled(async (admin) => {
    await setDoc(doc(admin.firestore(), "scoreSeasons", "117-v4"), {
      open: true,
    });
  });
  await assertSucceeds(setDoc(row(117, 4), score(117, 4)));
  assert.deepEqual((await getDoc(row(117, 3))).data(), score(117, 3));
  for (const [id, version] of [
    [117, 5],
    [0, 3],
    [109, 3],
    [112, 3],
    [118, 3],
    [125, 3],
    [111, 4],
    [116, 3],
    [116, 4],
    [108, 5],
    [101, 4],
  ])
    await assertFails(setDoc(row(id, version), score(id, version)));
  for (const patch of [
    { outcome: "fired" },
    { score: 1.5 },
    { scoreBreakdown: { service: 80, financial: 20 } },
  ])
    await assertFails(
      setDoc(doc(collection(db, "scores")), { ...score(115, 3), ...patch }),
    );
});
test("unconfigured collections reject reads and writes", async () => {
  for (const context of [
    environment.authenticatedContext("alice"),
    environment.unauthenticatedContext(),
  ]) {
    const unsupported = doc(context.firestore(), "unsupported", "record");
    await assertFails(getDoc(unsupported));
    await assertFails(setDoc(unsupported, { uid: "alice" }));
    await assertFails(deleteDoc(unsupported));
  }
});
