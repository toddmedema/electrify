const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const { capacityStore } = require("../../scripts/testing/coop-capacity-store");
const { createUsage } = require("./coop-usage.cjs");

async function measure(store, call) {
  let batch;
  let now = 0;
  const meter = createUsage(
    store,
    (data) => (batch = data),
    () => now,
  );
  meter.begin("test");
  await call(meter.store);
  now = 60000;
  meter.end();
  return batch;
}

test("room list usage counts the returned documents", async () => {
  const rooms = [{}, {}, {}];
  const batch = await measure({ listRooms: async () => rooms }, async (store) =>
    assert.equal(await store.listRooms("owner"), rooms),
  );
  assert.equal(batch.reads, 3);
});

test("session issue counts the consumed Steam ticket update only for Steam", async () => {
  const writes = [];
  for (const issue of [{}, { ticketDigest: "ticket" }]) {
    const batch = await measure({ issue: async () => "binding" }, (store) =>
      store.issue("owner", issue, 0),
    );
    writes.push(batch.writes);
  }
  assert.deepEqual(writes, [1, 2]);
});

test("admission usage distinguishes settings reads, renewals, transfers, denials and legacy lookups", async () => {
  const docs = new Map([["coopSettings/runtime", { maxLiveRooms: 1 }]]);
  const store = capacityStore(docs);
  const reads = [];
  async function check(id, options, allowed = true) {
    const batch = await measure(store, async (measured) =>
      assert.equal(
        await measured.reserveRoom(id, 15000, 0, {
          account: id,
          epoch: id,
          ...options,
        }),
        allowed,
      ),
    );
    reads.push(batch.reads);
  }
  await check("a");
  await check("a", { previousEpoch: "a" });
  await check("b", {}, false);
  await check("c", { account: "a", replacing: { id: "a", epoch: "a" } });
  docs.set("coopLimits/active-rooms", { rooms: { legacy: 15000 } });
  docs.set("coopRooms/legacy", {
    room: {
      epoch: "legacy",
      hostId: "seat",
      members: [{ id: "seat", account: "legacy" }],
    },
  });
  await check("legacy", { previousEpoch: "legacy" });
  assert.deepEqual(reads, [2, 1, 2, 1, 2]);
});

test("cost CLI rejects blank amounts and accepts explicit zero or HTTP only", async () => {
  const batch = await measure({}, async () => {});
  const input = JSON.stringify([{ ...batch, roomMs: 3600000 }]);
  const run = (arg) =>
    spawnSync(
      process.execPath,
      [require.resolve("../../scripts/testing/coop-cost"), arg],
      { input, encoding: "utf8" },
    );
  for (const arg of ["0", "--http-only"]) assert.equal(run(arg).status, 0);
  for (const arg of ["", "  "]) assert.match(run(arg).stderr, /additional USD/);
});
