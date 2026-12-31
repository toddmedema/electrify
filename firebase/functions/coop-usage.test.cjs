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

test("each busy period bills at least one quantum, once across a window split", () => {
  const batches = [];
  let now = 0;
  const meter = createUsage(
    {},
    (data) => batches.push(data.busyMs),
    () => now,
  );
  // Two requests that start and finish within one clock tick.
  for (now of [0, 10]) {
    meter.begin("test");
    meter.end();
  }
  now = 59_000;
  meter.begin("test");
  meter.begin("test");
  now = 60_000;
  meter.end(); // Splits the window while the other request runs.
  meter.end(); // No second minimum for the same busy period.
  meter.begin("test");
  now = 120_000;
  meter.end();
  assert.deepEqual(batches, [1200, 60_000]);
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
  const writes = [];
  async function check(id, options, allowed = true, expiresAt = 15000) {
    const batch = await measure(store, async (measured) =>
      assert.equal(
        await measured.reserveRoom(id, expiresAt, 0, {
          account: id,
          epoch: id,
          ...options,
        }),
        allowed,
      ),
    );
    reads.push(batch.reads);
    writes.push(batch.writes);
  }
  await check("a");
  // Covered by the existing hold, then past it.
  await check("a", { previousEpoch: "a" });
  await check("a", { previousEpoch: "a" }, true, 20000);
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
  assert.deepEqual(reads, [2, 1, 2, 2, 1, 3]);
  assert.deepEqual(writes, [1, 0, 1, 0, 1, 1]);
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

test("release restores only a live setup reservation and meters actual reads and writes", async () => {
  for (const [scenario, reads, writes] of [
    ["live", 2, 1],
    ["missing", 2, 1],
    ["left", 2, 1],
    ["withdrawn", 2, 1],
    ["expired lease", 2, 1],
    ["expired room", 2, 1],
    ["expired slot", 2, 1],
    ["changed owner", 2, 1],
    ["changed epoch", 2, 1],
    ["new destination", 1, 0],
    ["replacement", 1, 1],
    ["legacy replacement", 1, 1],
    ["normal", 1, 1],
    ["stale leave", 1, 0],
  ]) {
    const key = "coopLimits/active-rooms";
    const host = { account: "host", epoch: "old" };
    const room = {
      id: "setup",
      epoch: "old",
      leaseUntil: 12000,
      expiresAt: 20000,
      hostId: "seat",
      members: [
        {
          id: "seat",
          active: scenario !== "left",
          withdrawn: scenario === "withdrawn",
          account: scenario === "changed owner" ? "other" : "host",
        },
      ],
    };
    if (scenario === "changed epoch") room.epoch = "different";
    if (scenario === "expired room") room.expiresAt = 5000;
    const prior = {
      rooms: { campaign: 16000 },
      hosts: {
        campaign: {
          account: "host",
          epoch: scenario === "new destination" ? "later" : "next",
        },
      },
    };
    if (scenario === "replacement" || scenario === "legacy replacement")
      prior.rooms.setup = 18000;
    if (scenario === "replacement")
      prior.hosts.setup = { account: "other", epoch: "later" };
    const docs = new Map([[key, prior]]);
    if (scenario !== "missing") docs.set("coopRooms/setup", { room });
    const store = capacityStore(docs, true, {
      clock: () => (scenario === "expired lease" ? 12000 : 5000),
    });
    const batch = await measure(store, (measured) => {
      if (scenario === "stale leave")
        return measured.releaseRoom("setup", "old");
      if (scenario === "normal")
        return measured.releaseRoom("campaign", "next");
      return measured.releaseRoom("campaign", "next", {
        id: "setup",
        epoch: "old",
        until: scenario === "expired slot" ? 5000 : 15000,
      });
    });
    const expected = structuredClone(prior);
    if (writes) {
      delete expected.rooms.campaign;
      delete expected.hosts.campaign;
    }
    if (scenario === "live") {
      expected.rooms.setup = 15000;
      expected.hosts.setup = host;
    }
    assert.deepEqual(docs.get(key), expected, scenario);
    assert.deepEqual([batch.reads, batch.writes], [reads, writes], scenario);
  }
});
test("overlapping requests share one rounded busy period across a reporting boundary", () => {
  for (const finish of [60000, 60001, 60002]) {
    let now = 0;
    const batches = [];
    const meter = createUsage(
      {},
      (batch) => batches.push(batch),
      () => now,
    );
    now = 1;
    meter.begin("room/state");
    meter.begin("room/state");
    now = 60000;
    meter.end(200);
    now = finish;
    meter.end(200);
    now = 120000;
    meter.begin("room/state");
    meter.end(200);
    // The first window already counted through 60001. The last request
    // starts a separate period even though it ends in the same tick.
    assert.deepEqual(
      batches.map((batch) => batch.busyMs),
      [60000, finish > 60001 ? 200 : 100],
    );
  }
});

test("pending writes settle in the current window, including uncertain commits", async () => {
  for (const result of [true, false, new Error("lost reply")]) {
    const pending = Promise.withResolvers();
    const batches = [];
    let now = 0;
    const meter = createUsage(
      { consume: () => pending.promise },
      (data) => batches.push(data),
      () => now,
    );
    meter.begin("slow");
    const outcome = meter.store.consume([{}, {}]);
    meter.begin("fast");
    now = 60000;
    meter.end();
    if (result instanceof Error) {
      pending.reject(result);
      await assert.rejects(outcome, (error) => error === result);
    } else {
      pending.resolve(result);
      assert.equal(await outcome, result);
    }
    now = 120000;
    meter.end();
    assert.deepEqual(
      batches.map(({ reads, writes }) => [reads, writes]),
      [
        [2, 0],
        [0, result === false ? 0 : 2],
      ],
    );
  }
});

test("metering preserves synchronous results, void success and error identity", async () => {
  const error = new Error("unknown commit");
  const batch = await measure(
    {
      account: () => 42,
      revoke: () => {},
      consumeTicket: () => false,
      consume: () => {
        throw error;
      },
    },
    (store) => {
      assert.equal(store.account(), 42);
      assert.equal(store.revoke(), undefined);
      assert.equal(store.consumeTicket(), false);
      assert.throws(
        () => store.consume([{}]),
        (caught) => caught === error,
      );
    },
  );
  assert.equal(batch.writes, 2);
});
