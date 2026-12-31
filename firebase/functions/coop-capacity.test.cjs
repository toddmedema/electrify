const assert = require("node:assert/strict");
const { test } = require("node:test");
const { capacityStore } = require("../../scripts/testing/coop-capacity-store");

function fixture(relayRestricted = true, maxLiveRooms) {
  const settings = maxLiveRooms === undefined ? {} : { maxLiveRooms };
  const docs = new Map([["coopSettings/runtime", settings]]);
  const store = capacityStore(docs, relayRestricted);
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
  // The renewed room keeps its slot to the end of its hold.
  assert.equal(await f.admit("other", "other", 64_999), false);
  assert.equal(await f.admit("other", "other", 65_000), true);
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

test("numeric release requires the same closed room epoch", async () => {
  const f = fixture();
  const key = "coopLimits/active-rooms";
  f.docs.set(key, { rooms: { lobby: 15000 } });
  assert.equal(await f.release("lobby", "old"), false);
  const room = {
    id: "lobby",
    epoch: "new",
    leaseUntil: Number.MAX_SAFE_INTEGER,
  };
  f.docs.set("coopRooms/lobby", { room });
  assert.equal(await f.release("lobby", "new"), false);
  room.leaseUntil = 0;
  assert.equal(await f.release("lobby", "old"), false);
  assert.deepEqual(f.docs.get(key), { rooms: { lobby: 15000 } });
  assert.equal(await f.release("lobby", "new"), true);
  assert.deepEqual(f.docs.get(key).rooms, {});
});

test("heartbeats write the shared record only when a slot's hold runs short", async () => {
  const f = fixture();
  const record = () => f.docs.get("coopLimits/active-rooms");
  await f.admit("a", "host");
  let written = 0;
  let last = record();
  for (let now = 5_500; now <= 121_000; now += 5_500) {
    assert.equal(await f.admit("a", "host", now, "a", "a"), true);
    if (record() !== last) written++;
    last = record();
    // The slot always outlives the renewed lease and its write guard.
    assert.ok(last.rooms.a >= now + 15_000);
  }
  assert.equal(written, 3);
});

test("a vanished host's slot is held for a minute after its last written renewal", async () => {
  const f = fixture();
  await f.admit("a", "host");
  await f.admit("a", "host", 5_500, "a", "a");
  await assert.rejects(f.admit("b", "host", 65_499), {
    code: "host_room_active",
  });
  assert.equal(await f.admit("b", "host", 65_500), true);
});

test("a reacquisition that never commits doesn't inherit the heartbeat's long hold", async () => {
  const f = fixture();
  await f.admit("a", "host");
  await f.admit("a", "host", 5_500, "a", "a");
  // The room write never lands, so the next attempt still sees epoch "a".
  await f.admit("a", "host", 20_000, "lost", "a");
  assert.equal(await f.admit("a", "host", 35_000, "retry", "a"), true);
});
