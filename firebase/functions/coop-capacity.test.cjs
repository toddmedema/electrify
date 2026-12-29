const assert = require("node:assert/strict");
const { test } = require("node:test");
const { compileFunction } = require("node:vm");
const { readFileSync } = require("node:fs");

// Exercise the production reservation transaction without the Firebase runtime.
const filename = require.resolve("./crossplay-store.cjs");
const storeModule = { exports: {} };
compileFunction(readFileSync(filename, "utf8"), ["require", "module"], {
  filename,
})((id) => (id === "firebase-admin/firestore" ? {} : require(id)), storeModule);

function fixture(relayRestricted = true, maxLiveRooms) {
  const settings = maxLiveRooms === undefined ? {} : { maxLiveRooms };
  const docs = new Map([["coopSettings/runtime", settings]]);
  const tx = {
    get: async (ref) => ({ data: () => structuredClone(docs.get(ref)) }),
    set: (ref, data) => docs.set(ref, structuredClone(data)),
  };
  const db = {
    doc: (name) => name,
    collection: (name) => ({ doc: (id) => name + "/" + id }),
    runTransaction: (run) => run(tx),
  };
  const store = storeModule.exports.createStore({ db, relayRestricted });
  return {
    settings,
    docs,
    admit: (id, account = id, now = 0, epoch = id, previousEpoch) =>
      store.reserveRoom(id, now + 15_000, now, {
        account,
        epoch,
        previousEpoch,
      }),
    release: (id, epoch = id) => store.releaseRoom(id, epoch),
  };
}

test("25 hosts fit by default, and lowering the cap preserves existing leases", async () => {
  const f = fixture();
  for (let i = 0; i < 25; i++) assert.equal(await f.admit(String(i)), true);
  assert.equal(await f.admit("full"), false);
  f.settings.maxLiveRooms = 1;
  assert.equal(await f.admit("0", "0", 5000, "0", "0"), true);
  assert.equal(await f.admit("other", "other", 15000), false);
  assert.equal(await f.admit("other", "other", 20000), true);
});

test("unrestricted relays and invalid settings never expand beyond two live rooms", async () => {
  for (const [restricted, configured] of [
    [false, 25],
    [true, 26],
    [true, 1.5],
    [true, "25"],
    [true, 0],
  ]) {
    const f = fixture(restricted, configured);
    assert.equal(await f.admit("a"), true);
    assert.equal(await f.admit("b"), true);
    assert.equal(await f.admit("c"), false);
  }
  const f = fixture(false, 1);
  assert.equal(await f.admit("a"), true);
  assert.equal(await f.admit("b"), false);
});

test("one host cannot reserve another room until leave or expiry", async () => {
  const f = fixture();
  await f.admit("a", "owner");
  await assert.rejects(f.admit("b", "owner"), { code: "host_room_active" });
  await f.release("a");
  assert.equal(await f.admit("b", "owner"), true);
  assert.equal(await f.admit("c", "owner", 15000), true);
});

test("a delayed leave or heartbeat cannot displace a newly acquired lease", async () => {
  const f = fixture();
  await f.admit("room", "host");
  await f.admit("room", "host", 13000, "new", "room");
  await f.release("room", "room");
  await assert.rejects(f.admit("room", "host", 13000, "room", "room"), {
    code: "authority_changed",
  });
  await assert.rejects(f.admit("other", "host", 14000), {
    code: "host_room_active",
  });
  await f.release("room", "new");
  await assert.rejects(f.admit("room", "host", 14000, "new", "new"), {
    code: "authority_changed",
  });
  assert.equal(await f.admit("other", "host", 14000), true);
});

test("numeric reservations from the previous deployment retain their owners", async () => {
  const f = fixture();
  f.docs.set("coopLimits/active-rooms", { rooms: { legacy: 15000 } });
  f.docs.set("coopRooms/legacy", {
    room: {
      epoch: "old",
      hostId: "seat",
      members: [{ id: "seat", account: "host" }],
    },
  });
  await assert.rejects(f.admit("new", "host"), { code: "host_room_active" });
  assert.equal(await f.admit("other"), true);
  assert.equal(await f.admit("legacy", "host", 5000, "old", "old"), true);
});
