const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { gzipSync } = require("node:zlib");
const { handle, reap } = require("./coop-checkpoints.cjs");
const {
  buildCheckpointValidator,
} = require("../../scripts/build-coop-checkpoint-validator");
let checkpointValidatorPath, temporaryBuild;
let createWorld,
  loadSimData,
  getSimLocation,
  matchLocations,
  checkpointWorld,
  encodeWire;
let newMatchSpec, defaultCustomScenario;

before(async () => {
  if (process.env.ELECTRIFY_CHECKPOINT_VALIDATOR) {
    checkpointValidatorPath = path.resolve(
      process.env.ELECTRIFY_CHECKPOINT_VALIDATOR,
    );
  } else {
    temporaryBuild = mkdtempSync(
      path.join(tmpdir(), "electrify-checkpoint-validator-"),
    );
    await buildCheckpointValidator(temporaryBuild);
    checkpointValidatorPath = path.join(
      temporaryBuild,
      "runtime/server/checkpoint.cjs",
    );
  }
  require("../../scripts/testing/replication-runtime")();
  ({
    createWorld,
    matchLocations,
    checkpointWorld,
  } = require("../../src/multiplayer/World"));
  ({ encodeWire } = require("../../src/multiplayer/WireJson"));
  ({ loadSimData, getSimLocation } = require("../../src/testing/SimData"));
  ({ newMatchSpec } = require("../../src/multiplayer/WorkerProtocol"));
  ({
    DEFAULT_CUSTOM_SCENARIO: defaultCustomScenario,
  } = require("../../src/data/Scenarios"));
});

after(() => {
  if (temporaryBuild) rmSync(temporaryBuild, { recursive: true, force: true });
});

function encoded(value) {
  const bytes = gzipSync(Buffer.from(encodeWire(value)));
  return {
    content: bytes.toString("base64"),
    digest: createHash("sha256").update(bytes).digest("hex"),
    explicit: true,
  };
}

function fixture(spec = { scenarioId: 106, difficulty: "Employee" }) {
  const objects = new Map();
  let generation = 0;
  const bucket = {
    async getFiles({ prefix }) {
      return [
        [...objects]
          .filter(([key]) => key.startsWith(prefix))
          .map(([name, metadata]) => ({
            name,
            metadata,
          })),
      ];
    },
    file(key, options = {}) {
      function entry() {
        const value = objects.get(key);
        assert.ok(value);
        if (options.generation)
          assert.equal(value.generation, options.generation);
        return value;
      }
      return {
        async save(bytes, options) {
          assert.equal(options.preconditionOpts.ifGenerationMatch, 0);
          assert.equal(objects.has(key), false);
          objects.set(key, {
            bytes,
            generation: String(++generation),
            timeCreated: new Date().toISOString(),
          });
        },
        async getMetadata() {
          const { generation, bytes } = entry();
          return [{ generation, size: bytes.length }];
        },
        async download() {
          return [entry().bytes];
        },
        async delete(options) {
          assert.equal(options.ifGenerationMatch, entry().generation);
          objects.delete(key);
        },
      };
    },
  };
  const host = randomUUID();
  const guest = randomUUID();
  const roomId = randomUUID();
  const seats = [
    { id: host, name: "Host" },
    { id: guest, name: "Guest" },
  ];
  matchLocations(spec, seats.length).forEach(loadSimData);
  const world = {
    ...checkpointWorld(createWorld(spec, seats, randomUUID(), randomUUID())),
    revision: 4,
  };
  const state = {
    hostId: host,
    locked: true,
    rules: world.rules,
    epoch: world.epoch,
    members: world.seats,
    head: null,
    requiredIds: seats.map(({ id }) => id),
  };
  function context(seatId = state.hostId) {
    return {
      bucket,
      roomId,
      checkpointValidatorPath,
      seatId,
      hostId: state.hostId,
      room: { ...state },
      async updateRoom(update, guard) {
        assert.equal(guard, "host");
        const { room, value } = update({ ...state });
        Object.assign(state, room);
        return value;
      },
      async recheck() {
        return { ...state };
      },
    };
  }
  return { bucket, context, objects, roomId, state, world, guest };
}

test("publishes immutable checkpoints and repeats an exact authorized save", async () => {
  const { context, objects, world, state } = fixture();
  const body = encoded(world);
  const first = await handle("save/publish", context(), body);
  assert.equal(state.head.epoch, world.epoch);
  assert.deepEqual(await handle("save/publish", context(), body), first);
  assert.equal(objects.size, 1);
  assert.deepEqual(await handle("save/read", context(), {}), {
    content: body.content,
    digest: body.digest,
  });
});

test("rebuilt validators stage the current atlases and remove retired copies only", async (t) => {
  const output = mkdtempSync(path.join(tmpdir(), "electrify-atlas-rebuild-"));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const data = path.join(output, "public/data");
  fs.mkdirSync(data, { recursive: true });
  const retired = [
    path.join(data, "physical-solo-water-v4.json"),
    path.join(data, "physical-shared-water-v1.json"),
  ];
  for (const old of retired) fs.writeFileSync(old, "{}");
  const unrelated = path.join(data, "other-output.json");
  fs.writeFileSync(unrelated, "preserve me");

  await buildCheckpointValidator(output);

  for (const old of retired) assert.equal(fs.existsSync(old), false, old);
  assert.equal(fs.readFileSync(unrelated, "utf8"), "preserve me");
  assert.ok(fs.existsSync(path.join(data, "physical-solo-water-v5.json")));
  assert.ok(fs.existsSync(path.join(data, "physical-shared-water-v6.json")));
});

test("validates a regional checkpoint with the weather of each company", async (t) => {
  const spec = newMatchSpec(
    {
      scenarioId: defaultCustomScenario.id,
      difficulty: "Employee",
      customScenario: {
        ...defaultCustomScenario,
        locationId: "Austin",
        location: getSimLocation("Austin"),
        seed: 61,
      },
    },
    2,
    [getSimLocation("Austin"), getSimLocation("Houston")],
  );
  const { context, world, state } = fixture(spec);
  assert.deepEqual(
    world.grids.map(({ location }) => location.id),
    ["Austin", "Houston"],
  );
  await handle("save/publish", context(), encoded(world));
  assert.equal(state.head.revision, world.revision);

  // Run a fresh copy of the deployed validator before any atlas can be cached in memory.
  const scratch = mkdtempSync(
    path.join(tmpdir(), "electrify-atlas-validation-"),
  );
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const runtime = path.join(scratch, "runtime/server");
  const data = path.join(scratch, "public/data");
  fs.mkdirSync(runtime, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  const validator = path.join(runtime, "checkpoint.cjs");
  fs.copyFileSync(checkpointValidatorPath, validator);
  fs.writeFileSync(
    path.join(data, "physical-solo-water-v5.json"),
    '{"version":1,"radius":19,"regions":{"Austin":[30.27,-97.74,"2"]}}',
  );
  assert.throws(
    () => require(validator).validateCheckpoint(encodeWire(world)),
    /Regional water data does not match this build/,
  );

  const existsSync = fs.existsSync;
  t.mock.method(fs, "existsSync", (file) =>
    typeof file === "string" && path.basename(file) === "Houston.bin"
      ? false
      : existsSync(file),
  );
  const { validateCheckpoint } = require(checkpointValidatorPath);
  assert.throws(
    () => validateCheckpoint(encodeWire(world)),
    /No weather data for "Houston"/,
  );
});

test("reserves bounded recovery uploads when ordinary checkpoint attempts run out", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { context: roomContext, world, state } = fixture();
  const counts = new Map();
  const context = () => ({
    ...roomContext(),
    async limit(scope, max) {
      const key = scope + Math.floor(Date.now() / 60_000);
      const count = (counts.get(key) ?? 0) + 1;
      if (count > max) throw new Error("account quota exhausted");
      counts.set(key, count);
    },
  });
  const ordinary = encoded(world);
  for (let attempt = 0; attempt < 6; attempt++)
    await handle("save/publish", context(), ordinary);
  const originalQuota = state.checkpointQuota;
  await assert.rejects(
    handle("save/publish", context(), ordinary),
    /account quota exhausted/,
  );
  assert.equal(state.checkpointQuota, originalQuota);

  state.epoch = randomUUID();
  state.restoreHead = state.head;
  const recovery = {
    ...encoded({ ...world, epoch: state.epoch }),
    explicit: false,
  };
  await assert.rejects(
    handle("save/publish", context(), {
      ...recovery,
      digest: "a".repeat(64),
    }),
    { code: "invalid-snapshot" },
  );
  await handle("save/publish", context(), recovery);
  assert.equal(state.head.epoch, state.epoch);
  assert.equal(state.restoreHead, null);
  await assert.rejects(
    handle("save/publish", context(), recovery),
    /account quota exhausted/,
  );

  counts.clear(); // A different host has account headroom but shares the room reserve.
  state.hostId = world.seats[1].id;
  state.epoch = randomUUID();
  state.restoreHead = state.head;
  const nextRecovery = {
    ...encoded({ ...world, epoch: state.epoch }),
    explicit: false,
  };
  await assert.rejects(handle("save/publish", context(), nextRecovery), {
    code: "checkpoint-rate-limit",
  });
  t.mock.timers.tick(60_000);
  await handle("save/publish", context(), nextRecovery);
  assert.equal(state.head.epoch, state.epoch);
});

test("guests, wrong epochs and corrupt compressed uploads cannot publish a head", async () => {
  const { context, objects, world, state, guest } = fixture();
  await assert.rejects(handle("save/publish", context(guest), encoded(world)), {
    status: 403,
  });
  await assert.rejects(
    handle(
      "save/publish",
      context(),
      encoded({ ...world, epoch: randomUUID() }),
    ),
    { code: "invalid-checkpoint" },
  );
  await assert.rejects(
    handle("save/publish", context(), {
      ...encoded(world),
      digest: "a".repeat(64),
    }),
    { code: "invalid-snapshot" },
  );
  assert.equal(objects.size, 0);
  assert.equal(state.head, null);
});

test("a superseded write cannot change a newer head", async () => {
  const { context, world, state } = fixture();
  const stale = context();
  await handle("save/publish", context(), encoded({ ...world, revision: 20 }));
  await assert.rejects(handle("save/publish", stale, encoded(world)), {
    code: "checkpoint-conflict",
  });
  assert.equal(state.head.revision, 20);
});

test("rejects invalid grids and incompatible save schemas before writing an object", async () => {
  const { context, objects, world, state } = fixture();
  await assert.rejects(
    handle("save/publish", context(), encoded({ ...world, grids: [{}, {}] })),
    { code: "invalid-checkpoint" },
  );
  await assert.rejects(
    handle(
      "save/publish",
      context(),
      encoded({ ...world, gameSchema: world.gameSchema + 1 }),
    ),
    { code: "invalid-checkpoint" },
  );
  assert.equal(objects.size, 0);
  assert.equal(state.head, null);
});

test("pins the campaign setup and disallows conflicting bytes at the same revision", async () => {
  const { context, objects, world, state } = fixture();
  const data = encoded(world);
  await handle("save/publish", context(), { ...data, explicit: false });
  assert.equal(state.explicitHead, null);
  await handle("save/publish", context(), data);
  assert.equal(state.explicitHead.id, state.head.id);
  assert.equal(objects.size, 1);
  await assert.rejects(
    handle(
      "save/publish",
      context(),
      encoded({ ...world, pricePerMWh: world.pricePerMWh + 1 }),
    ),
    { code: "checkpoint-conflict" },
  );
  const alternate = checkpointWorld(
    createWorld(
      {
        ...world.spec,
        difficulty: "Manager",
      },
      world.seats,
      world.matchId,
      world.epoch,
    ),
  );
  await assert.rejects(
    handle(
      "save/publish",
      context(),
      encoded({ ...alternate, revision: world.revision + 1 }),
    ),
    { code: "checkpoint-conflict" },
  );
  assert.equal(state.head.digest, data.digest);
  assert.equal(objects.size, 1);
});

test("an explicit pause can publish at the most recent confirmed revision", async () => {
  const { context, world, state } = fixture();
  await handle("save/publish", context(), {
    ...encoded(world),
    explicit: false,
  });
  const previous = state.head.id;
  const { schema, ...fields } = world;
  const paused = {
    ...fields,
    schema,
    reason: "Host saved and stopped the match",
  };
  await handle("save/publish", context(), encoded(paused));
  assert.equal(state.head.revision, world.revision);
  assert.notEqual(state.head.id, previous);
  assert.equal(state.explicitHead.id, state.head.id);
});

test("requires the same restore generation after reading from storage", async () => {
  const { context, world, state } = fixture();
  await handle("save/publish", context(), encoded(world));
  const reader = context();
  await handle(
    "save/publish",
    context(),
    encoded({ ...world, revision: world.revision + 1 }),
  );
  assert.notEqual(reader.room.head.id, state.head.id);
  await assert.rejects(handle("save/read", reader, {}), {
    code: "checkpoint-conflict",
  });
  const exportResult = await handle("save/download", reader, {});
  assert.equal(exportResult.digest, reader.room.head.digest);
});

test("reaps abandoned objects by generation while preserving every pinned checkpoint", async () => {
  const { bucket, context, objects, roomId, world, state } = fixture();
  await handle("save/publish", context(), encoded(world));
  const pinned = [`checkpoints/${roomId}/${state.head.id}`];
  for (const role of ["previousHead", "explicitHead", "restoreHead"]) {
    const id = randomUUID();
    const generation = String(pinned.length + 1);
    state[role] = { id, generation };
    const key = `checkpoints/${roomId}/${id}`;
    objects.set(key, { generation });
    pinned.push(key);
  }
  const obsolete = `checkpoints/${roomId}/${randomUUID()}`;
  const abandoned = `staging/${roomId}/${randomUUID()}`;
  const now = Date.now();
  for (const [key, age] of [
    ...pinned.map((key) => [key, 1_000_000]),
    [obsolete, 1_000_000],
    [abandoned, 200_000],
  ]) {
    objects.set(key, {
      generation: objects.get(key)?.generation ?? "4",
      timeCreated: new Date(now - age).toISOString(),
    });
  }
  await reap(
    bucket,
    async (id) => {
      assert.equal(id, roomId);
      return state;
    },
    now,
  );
  assert.deepEqual([...objects.keys()], pinned);
});

test("preserves the original roster and removes retired guests from required attendance", async () => {
  const { context, guest, world, state } = fixture();
  const hostId = state.hostId;
  const ended = {
    ...world,
    outcomes: { [guest]: { outcome: "bankrupt", title: "Bankrupt", month: 0 } },
  };
  await handle("save/publish", context(), encoded(ended));
  assert.deepEqual(state.head.seats, world.seats);
  assert.deepEqual(state.requiredIds, [hostId]);
  assert.deepEqual(state.members, world.seats);
});

test("only a completed custom checkpoint carries the derived team score", async (t) => {
  const { COOP_TEST_SPEC } = require("../../src/testing/MultiplayerFixtures");
  const {
    applyCommand,
    stepWorld,
    companyResults,
  } = require("../../src/multiplayer/World");
  const spec = {
    ...COOP_TEST_SPEC,
    customScenario: {
      ...COOP_TEST_SPEC.customScenario,
      durationMonths: 1,
      seed: 61,
    },
  };
  const { context, state, world } = fixture(spec);
  // Room and match identities vary between runs, the simulated month must not.
  assert.equal(world.grids[0].seed, fixture(spec).world.grids[0].seed);
  await handle("save/publish", context(), encoded(world));
  assert.equal(state.head.ranking, undefined);
  for (const seat of world.seats)
    applyCommand(world, seat.id, {
      matchId: world.matchId,
      epoch: world.epoch,
      sequence: 1,
      command: { kind: "ready" },
    });
  const { TICKS_PER_MONTH } = require("../../src/Constants");
  const { currentTick } = require("../../src/helpers/GameSelectors");
  for (let i = 0; i < TICKS_PER_MONTH - 1 && !world.paused; i++)
    stepWorld(world);
  // Leave enough cash to finish the term, but not the next month's pre-roll.
  for (const grid of world.grids) {
    grid.dollarsPerkWh = 0.01;
    currentTick(grid).cash = 10000;
  }
  stepWorld(world);
  for (const grid of world.grids) {
    assert.ok(grid.monthlyHistory[0].cash > 0);
    assert.ok(currentTick(grid).cash < 0);
  }
  const results = companyResults(world);
  assert.deepEqual(
    results.map((r) => r.outcome),
    ["completed", "completed"],
  );
  await t.test("a positive opening cannot rescue a bankrupt close", () => {
    const { decodeWire } = require("../../src/multiplayer/WireJson");
    const { validateCheckpoint } = require(checkpointValidatorPath);
    const forged = decodeWire(encodeWire(checkpointWorld(world)));
    for (const grid of forged.grids) {
      const opening = currentTick(grid);
      const closing = grid.monthlyHistory[0];
      [closing.cash, opening.cash] = [opening.cash, closing.cash];
    }
    assert.equal(validateCheckpoint(encodeWire(forged)).ranking, undefined);
  });
  await handle("save/publish", context(), encoded(checkpointWorld(world)));
  assert.deepEqual(state.head.ranking, {
    locationId: "SF",
    difficulty: spec.difficulty,
    playerCount: 2,
    ownership: spec.customScenario.ownership,
    durationMonths: 1,
    companies: results.map((r) => r.name),
    score: results.reduce((n, r) => n + r.score, 0),
  });
});
