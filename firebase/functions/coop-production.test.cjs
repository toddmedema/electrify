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

test("campaign acquisition and setup closure share one commit with independent version guards", async () => {
  const filename = join(__dirname, "crossplay-store.cjs");
  const storeModule = { exports: {} };
  compileFunction(readFileSync(filename, "utf8"), ["require", "module"], {
    filename,
  })(
    (id) =>
      id === "firebase-admin/firestore"
        ? require("firebase/firestore")
        : require(id),
    storeModule,
  );
  const commits = [];
  let response = { ok: true };
  const store = storeModule.exports.createStore({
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
