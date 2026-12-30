const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { compileFunction } = require("node:vm");

const filename = join(__dirname, "crossplay-production.cjs");
const loadProduction = compileFunction(
  readFileSync(filename, "utf8"),
  ["require", "module", "process"],
  { filename },
);

async function productionHealth({
  quotaKey = "test-quota-key-of-at-least-24-characters",
  keyId = "fixture-id",
  keyToken = "fixture-token",
} = {}) {
  const turnSecrets = {
    COOP_RATE_LIMIT_KEY: quotaKey,
    CLOUDFLARE_TURN_KEY_ID: keyId,
    CLOUDFLARE_TURN_KEY_API_TOKEN: keyToken,
  };
  const db = {
    collection: () => ({}),
    doc: () => ({ get: async () => ({ data: () => undefined }) }),
  };
  const mocks = {
    "firebase-admin/auth": { getAuth: () => ({}) },
    "firebase-admin/firestore": { getFirestore: () => db },
    "firebase-admin/storage": {
      getStorage: () => ({
        bucket: () => ({
          getMetadata: async () => [
            {
              iamConfiguration: {
                publicAccessPrevention: "enforced",
                uniformBucketLevelAccess: { enabled: true },
              },
            },
          ],
        }),
      }),
    },
    "firebase-functions": { logger: { info() {} } },
    "firebase-functions/params": {
      defineSecret: (name) => ({ value: () => turnSecrets[name] ?? "fixture" }),
    },
    "firebase-functions/v2/https": { onRequest: (_, handler) => handler },
    "firebase-functions/v2/scheduler": { onSchedule: (_, handler) => handler },
    "./crossplay-store.cjs": {
      createStore: () => ({}),
      createWriter: () => async () => "fixture",
    },
    "./coop-checkpoints.cjs": { checkpointValidatorReady: () => true },
  };
  const module = { exports: {} };
  loadProduction(
    (id) => (Object.hasOwn(mocks, id) ? mocks[id] : require(id)),
    module,
    { env: { COOP_CHECKPOINT_BUCKET: "test-electrify-checkpoints" } },
  );
  const { coopV2 } = module.exports.registerCrossplay({});
  const observed = {};
  await coopV2(
    { method: "GET", path: "/healthz", get: () => undefined },
    {
      set() {},
      status(code) {
        observed.status = code;
        return this;
      },
      json(body) {
        observed.body = body;
      },
    },
  );
  return observed;
}

test("production co-op is ready with TURN credentials and no relay CIDRs or Steam settings", async () => {
  assert.deepEqual(await productionHealth(), {
    status: 200,
    body: { status: "ok" },
  });
});

test("production co-op fails readiness with missing or malformed TURN credentials", async () => {
  for (const credentials of [
    { quotaKey: "too-short" },
    { keyId: "" },
    { keyId: "invalid/id" },
    { keyToken: "" },
    { keyToken: "malformed\ntoken" },
    { keyToken: "has spaces" },
  ]) {
    assert.deepEqual(await productionHealth(credentials), {
      status: 503,
      body: { error: "unavailable" },
    });
  }
});

function loadStore() {
  const filename = join(__dirname, "crossplay-store.cjs");
  const storeModule = { exports: {} };
  compileFunction(readFileSync(filename, "utf8"), ["require", "module"], {
    filename,
  })(
    (id) =>
      id === "firebase-admin/firestore"
        ? {
            Timestamp: require("firebase/firestore").Timestamp,
            FieldValue: { delete: () => null },
          }
        : require(id),
    storeModule,
  );
  return storeModule.exports.createStore;
}

test("metered transactions retain reads but charge only accepted writes", async (t) => {
  const { createUsage, estimateUsd } = require("./coop-usage.cjs");
  for (const [name, reads, writes, invoke] of [
    [
      "quotas",
      2,
      2,
      (store) =>
        store.consume(
          ["a", "b"].map((id) => ({ id, max: 1, expiresAt: 1000 })),
        ),
    ],
    [
      "Steam issue",
      1,
      2,
      (store) =>
        store.issue(
          "host",
          {
            deviceHash: "device",
            startedAt: 1,
            expiresAt: 1000,
            binding: "binding",
            ticketDigest: "ticket",
          },
          0,
        ),
    ],
    [
      "invite",
      1,
      1,
      (store) => store.reserveInviteCode("digest", "room", 1000, 0),
    ],
    ["ticket", 0, 1, (store) => store.consumeTicket("ticket", 0)],
    ...["host", "guest"].flatMap((seatId) =>
      [false, true].map((setup) => [
        seatId + (setup ? " with setup" : ""),
        seatId === "host" ? 2 : 3,
        setup ? 2 : 1,
        (store) => {
          const room = {
            id: "room",
            hostId: "host",
            expiresAt: 3000,
            leaseUntil: 2000,
            members: [],
          };
          const guard = { seatId, deadline: 4000 };
          return store.writeRoom(
            null,
            room,
            {},
            guard,
            setup ? { room: { ...room, id: "setup" }, guard } : undefined,
          );
        },
      ]),
    ),
  ])
    await t.test(name, async () => {
      for (const allowed of [true, false]) {
        let committed = 0;
        const write = () => {
          committed++;
        };
        const get = async (ref) => ({
          ref,
          exists: !allowed,
          data: () =>
            allowed
              ? {}
              : {
                  count: 1,
                  banned: true,
                  codes: { digest: { expiresAt: 1000 } },
                },
        });
        const db = {
          collection: () => ({
            doc: () => ({
              async create() {
                if (!allowed) throw Object.assign(new Error(), { code: 6 });
                write();
              },
            }),
          }),
          runTransaction: (run) =>
            run({
              get,
              getAll: (...refs) => Promise.all(refs.map(get)),
              set: write,
              update: write,
            }),
        };
        const store = loadStore()({
          db,
          projectId: "fixture",
          writerToken: async () => "token",
          fetchImpl: async (_url, { body }) => {
            if (!allowed) return { status: 409 };
            committed += JSON.parse(body).writes.length;
            return { ok: true };
          },
        });
        let batch;
        let now = 0;
        const meter = createUsage(
          store,
          (data) => (batch = data),
          () => now,
        );
        meter.begin("test");
        assert.equal(
          await invoke(meter.store),
          name === "Steam issue" ? (allowed ? "binding" : null) : allowed,
        );
        now = 60000;
        meter.end();
        assert.equal(committed, allowed ? writes : 0);
        assert.equal(batch.reads, reads);
        assert.equal(batch.writes, committed);
        assert.equal(
          batch.estimatedUsd,
          estimateUsd({ ...batch, writes: committed }),
        );
      }
    });
});

test("campaign acquisition and setup closure share one commit with independent version guards", async () => {
  const commits = [];
  let response = { ok: true };
  const store = loadStore()({
    db: { collection: () => ({ doc: () => ({}) }) },
    projectId: "fixture",
    writerToken: async () => "test",
    fetchImpl: async (_url, { body }) => {
      commits.push(JSON.parse(body).writes);
      if (response instanceof Error) throw response;
      return response;
    },
  });
  const write = (id, type, seconds) => ({
    snapshot: { exists: true, updateTime: { seconds, nanoseconds: 0 } },
    room: { id, expiresAt: 3000, leaseUntil: 2000, members: [] },
    guard: { type, deadline: 4000 },
  });
  const campaign = write("campaign", "acquire", 1);
  const setup = write("setup", "bound", 2);
  const commit = () =>
    store.writeRoom(
      campaign.snapshot,
      campaign.room,
      { account: "host", binding: "session", tokenHash: "hash" },
      campaign.guard,
      setup,
    );
  assert.equal(await commit(), true);
  assert.equal(commits.length, 1);
  assert.deepEqual(
    commits[0].map(({ update, currentDocument }) => [
      update.name.split("/").at(-1),
      update.fields.writeGuard.mapValue.fields.type.stringValue,
      currentDocument.updateTime,
    ]),
    [
      ["campaign", "acquire", "1970-01-01T00:00:01.000000000Z"],
      ["setup", "bound", "1970-01-01T00:00:02.000000000Z"],
    ],
  );
  for (const status of [403, 409, 400]) {
    response = {
      status,
      json: async () => ({
        error: { status: status === 400 ? "FAILED_PRECONDITION" : "OTHER" },
      }),
    };
    assert.equal(await commit(), false);
  }
  response = { status: 503, json: async () => ({}) };
  await assert.rejects(commit(), { code: "unavailable" });
  response = new Error("disconnected");
  await assert.rejects(commit(), /disconnected/);
  assert.equal(commits.length, 6);
});
