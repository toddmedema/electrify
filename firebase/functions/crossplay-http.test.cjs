const { capacityStore } = require("../../scripts/testing/coop-capacity-store");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCrossplay } = require("./crossplay-http.cjs");
const { createTurnSignaling } = require("./coop-signaling.cjs");
const { leaseWriteAllowed } = require("../rules-mirror.cjs");

const ORIGIN = "https://electrifygame.com";
const RULES = `coop-2-${"a".repeat(64)}`;
const DEVICE = "d".repeat(43);

function setup({
  usage,
  beforeAcquire,
  afterAcquire,
  beforeRelease,
  steamEnabled = true,
  collisions = 0,
  turn = false,
  relayPolicy,
} = {}) {
  let now = 10_000;
  const signaling = turn
    ? createTurnSignaling({
        db: {
          collection: () => ({ doc: () => ({}) }),
          doc: () => ({}),
        },
        relayPolicy,
        keyId: "key",
        keyToken: "test-token",
        loadRoom: async () => null,
        clock: () => now,
      })
    : null;
  let stopped = false;
  let inviteFailures = 0;
  const limits = new Map();
  const documents = new Map();
  const quotas = [];
  const inviteCodes = new Map();
  const accounts = new Map();
  const tickets = new Set();
  const steamCalls = [];
  const audits = [];
  const capacity = capacityStore(limits, true, {
    rooms: documents,
    clock: () => now,
  });
  const current = (id) => ({
    room: documents.has(id) ? structuredClone(documents.get(id)) : null,
    snapshot: documents.get(id),
    now,
  });
  const service = createCrossplay({
    usage,
    permitted: signaling?.permitted,
    origins: [ORIGIN],
    quotaKey: "fixture-does-not-leave-unit-tests",
    clock: () => now,
    audit: (event) => audits.push(event),
    isStopped: async () => stopped,
    verifyFirebase: async (token) => {
      const [provider, uid] = token.split(":");
      return { uid, firebase: { sign_in_provider: provider } };
    },
    verifySteam: steamEnabled
      ? async (ticket) => {
          steamCalls.push(ticket);
          return "76561198000000000";
        }
      : undefined,
    store: {
      account: async (id) => accounts.get(id),
      accounts: async (ids) => ids.map((id) => accounts.get(id)),
      consume: async (entries) => {
        quotas.push(...entries.map((entry) => entry.id));
        return true;
      },
      consumeTicket: async (digest) => {
        if (tickets.has(digest)) return false;
        tickets.add(digest);
        return true;
      },
      issue: async (id, next) => {
        const previous = accounts.get(id);
        const retain =
          previous?.deviceHash === next.deviceHash &&
          !previous.revoked &&
          (previous.expiresAt > now || next.priorTokenHash !== undefined);
        if (
          next.priorTokenHash !== undefined &&
          (!retain || next.priorTokenHash !== previous.tokenHash)
        )
          return null;
        if (retain) next.binding = previous.binding;
        accounts.set(id, next);
        return next.binding;
      },
      revoke: async (id, tokenHash) => {
        const data = accounts.get(id);
        if (data?.tokenHash === tokenHash) data.revoked = true;
      },
      ...capacity,
      releaseRoom: async (...args) => {
        await beforeRelease?.();
        return capacity.releaseRoom(...args);
      },
      reserveInviteCode: async (digest, id, expiresAt) => {
        if (inviteFailures > 0) {
          inviteFailures--;
          return false;
        }
        if (collisions > 0) {
          collisions--;
          return false;
        }
        if (inviteCodes.get(digest)?.expiresAt > now) return false;
        inviteCodes.set(digest, { id, expiresAt });
        return true;
      },
      getRoom: async (id) => current(id),
      findInvite: async (digest, shortCode) => {
        if (shortCode) {
          const code = inviteCodes.get(digest);
          return code?.expiresAt > now ? current(code.id) : null;
        }
        const selected = [...documents.values()].find(
          (room) =>
            room.invite?.codeHash === digest ||
            room.invite?.linkHash === digest,
        );
        return selected ? current(selected.id) : null;
      },
      listRooms: async (account) =>
        [...documents.values()]
          .filter((room) =>
            room.members.some((member) => member.account === account),
          )
          .map((room) => current(room.id)),
      writeRoom: async (version, room, actor, guard, setup) => {
        if (guard.type === "acquire") await beforeAcquire?.();
        const account = accounts.get(actor.account);
        if (account?.tokenHash !== actor.tokenHash || account.revoked)
          return false;
        const writes = [{ snapshot: version, room, guard }];
        if (setup) writes.push(setup);
        for (const { snapshot, room, guard } of writes) {
          const previous = documents.get(room.id);
          if (
            guard.deadline <= now ||
            previous !== (snapshot ?? undefined) ||
            !leaseWriteAllowed(previous, room, guard, now)
          )
            return false;
        }
        for (const { room } of writes)
          documents.set(room.id, structuredClone(room));
        if (guard.type === "acquire") await afterAcquire?.();
        return true;
      },
    },
    extensions: {
      save: (operation, context) => {
        if (operation === "save/read") return context.room.head;
        return context.updateRoom((room) => {
          room.head = {
            name: "Confirmed campaign",
            revision: 1,
            matchId: "match",
            schema: 3,
            gameSchema: 27,
            rules: room.rules,
            epoch: room.epoch,
            savedAt: now,
          };
          return { room, value: room.head };
        }, "host");
      },
      signal: signaling
        ? (operation, context, body) =>
            signaling.handle(operation, context, body)
        : (_operation, { seatId }) => ({ seatId }),
    },
  });

  async function call(
    operation,
    body,
    { token, origin = ORIGIN, method = "POST", headers = {} } = {},
  ) {
    const observed = {};
    const requestHeaders = {
      origin,
      "content-type": "application/json",
      ...(token && { authorization: `Bearer ${token}` }),
      ...headers,
    };
    await service.handle(
      {
        originalUrl: `/coopV2/${operation}`,
        path: `/${operation}`,
        socket: { remoteAddress: "127.0.0.1" },
        get: (key) => requestHeaders[key],
        rawBody: Buffer.from(JSON.stringify(body)),
        method,
      },
      {
        set: (name, value) => (observed[name] = value),
        status(code) {
          observed.status = code;
          return this;
        },
        json: (result) => (observed.body = result),
      },
    );
    return observed;
  }

  async function login(user, { device = DEVICE, token } = {}) {
    const result = await call(
      "auth/google",
      { token: `google.com:${user}`, device },
      { token },
    );
    assert.equal(result.status, 200);
    return result.body.token;
  }

  async function create(token) {
    const reply = await call(
      "room/create",
      { name: "Host", rules: RULES },
      { token },
    );
    assert.equal(reply.status, 200);
    return reply.body;
  }

  async function join(room, token, invite = room.lobby.inviteCode) {
    return call(
      "room/join",
      { name: "Guest", rules: RULES, invite },
      { token },
    );
  }

  async function joinPlayer(room, token, invite) {
    const reply = await join(room, token, invite);
    assert.equal(reply.status, 200);
    return reply.body;
  }

  return {
    advance(ms) {
      now += ms;
    },
    shutdown() {
      stopped = true;
    },
    audits,
    steamCalls,
    joinPlayer,
    call,
    create,
    join,
    login,
    failInvites(count) {
      inviteFailures = count;
    },
    documents,
    limits,
    quotas,
  };
}

test("provider proofs have an explicit origin, provider identity, replay gate and cache policy", async () => {
  const ctx = setup();
  const failedProvider = await ctx.call("auth/google", {
    token: "apple.com:player",
    device: DEVICE,
  });
  assert.equal(failedProvider.status, 401);
  assert.equal(failedProvider["Cache-Control"], "no-store");
  const disallowed = await ctx.call(
    "auth/google",
    {
      token: "google.com:player",
      device: DEVICE,
    },
    { origin: "https://beta.electrifygame.com" },
  );
  assert.equal(disallowed.status, 403);
  assert.equal(disallowed["Access-Control-Allow-Origin"], undefined);
  const ticket = "1a".repeat(64);
  const steamProof = { ticket, device: DEVICE };
  assert.equal((await ctx.call("auth/steam", steamProof)).status, 403);
  assert.equal(
    (await ctx.call("auth/steam", steamProof, { origin: null })).status,
    200,
  );
  assert.equal(
    (await ctx.call("auth/steam", steamProof, { origin: null })).status,
    401,
  );
  assert.equal(ctx.steamCalls.length, 1);
});

test("simultaneous creates admit one host room and leaving releases it immediately", async () => {
  const ctx = setup();
  const token = await ctx.login("host");
  const create = () =>
    ctx.call("room/create", { name: "Host", rules: RULES }, { token });
  const results = await Promise.all([create(), create()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    results.find((r) => r.status === 409).body.error,
    "host_room_active",
  );
  const roomId = results.find((r) => r.status === 200).body.lobby.lobbyId;
  assert.equal(
    (await ctx.call("room/leave", { roomId }, { token })).status,
    200,
  );
  assert.equal((await create()).status, 200);
});

test("leaving a numeric reservation lets the same host create immediately", async () => {
  const ctx = setup();
  const token = await ctx.login("host");
  const create = () =>
    ctx.call("room/create", { name: "Host", rules: RULES }, { token });
  const roomId = (await create()).body.lobby.lobbyId;
  delete ctx.limits.get("coopLimits/active-rooms").hosts;
  assert.equal(
    (await ctx.call("room/leave", { roomId }, { token })).status,
    200,
  );
  assert.equal((await create()).status, 200);
});

test("leaving after the room lease expires releases the host reservation", async () => {
  const ctx = setup();
  const token = await ctx.login("host");
  const create = () =>
    ctx.call("room/create", { name: "Host", rules: RULES }, { token });
  const roomId = (await create()).body.lobby.lobbyId;
  const { leaseUntil } = ctx.documents.get(roomId);
  ctx.advance(12_001);
  assert.equal((await create()).body.error, "host_room_active");

  const left = await ctx.call("room/leave", { roomId }, { token });
  assert.equal(
    left.status,
    200,
    "The host can leave after its room lease expires",
  );
  assert.equal(ctx.documents.get(roomId).leaseUntil, leaseUntil);
  assert.equal((await create()).status, 200);
});

test("Firebase web sign-in admits Apple and Google, preserves the existing UID seat and rejects other proofs", async () => {
  const ctx = setup({ steamEnabled: false });
  const exchange = (token, options) =>
    ctx.call("auth/firebase", { token, device: DEVICE }, options);
  const apple = await exchange("apple.com:host");
  assert.equal(apple.status, 200);
  const room = await ctx.create(apple.body.token);
  const google = await exchange("google.com:guest");
  assert.equal(google.status, 200);
  const guest = await ctx.joinPlayer(
    room,
    google.body.token,
    room.lobby.inviteToken,
  );
  assert.equal(guest.lobby.members.length, 2);
  const legacy = await ctx.login("guest", { token: google.body.token });
  assert.equal(
    (
      await ctx.call(
        "room/state",
        { roomId: room.lobby.lobbyId },
        { token: legacy },
      )
    ).status,
    200,
  );
  assert.equal(
    (await exchange("apple.com:host", { origin: null })).status,
    403,
  );
  assert.equal((await exchange("password:host")).status, 401);
  assert.equal((await exchange("anonymous:host")).status, 401);
});

test("web-only deployment lets Google players host and join without Steam configuration", async () => {
  const ctx = setup({ steamEnabled: false });
  assert.equal((await ctx.call("healthz", {}, { method: "GET" })).status, 200);
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const room = await ctx.create(host);
  assert.equal(
    (
      await ctx.call(
        "room/state",
        { roomId: room.lobby.lobbyId },
        { token: guest },
      )
    ).status,
    404,
  );
  const approved = await ctx.joinPlayer(room, guest);
  assert.ok(approved.lobby.selfId);
  assert.equal(approved.lobby.members.length, 2);

  const steam = await ctx.call(
    "auth/steam",
    { ticket: "1a".repeat(64), device: DEVICE },
    { origin: null },
  );
  assert.equal(steam.status, 503);
  assert.equal(ctx.steamCalls.length, 0);
});

test("authenticated invitations admit directly and keep lobby identity and secrets private", async () => {
  const ctx = setup({ collisions: 1 });
  const host = await ctx.login("host-id");
  const guest = await ctx.login("guest-id");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  assert.match(room.lobby.inviteCode, /^[a-z0-9]{6}$/);
  assert.match(room.lobby.inviteToken, /^[A-Za-z0-9_-]{22}$/);
  assert.ok(room.lobby.inviteVersion);
  for (const operation of ["room/state", "signal/read", "save/read"]) {
    const unauthorized = await ctx.call(
      operation,
      { roomId },
      { token: guest },
    );
    assert.ok([403, 404].includes(unauthorized.status));
  }
  const rejected = await ctx.call("room/join", {
    name: "Guest",
    rules: RULES,
    invite: room.lobby.inviteToken,
  });
  assert.equal(rejected.status, 401);
  assert.equal((await ctx.join(room, guest, "nope")).status, 404);
  const mismatch = await ctx.call(
    "room/join",
    {
      name: "Guest",
      rules: "coop-2-" + "b".repeat(64),
      invite: room.lobby.inviteCode,
    },
    { token: guest },
  );
  assert.equal(mismatch.status, 409);
  assert.deepEqual(mismatch.body, { error: "version_mismatch" });
  const joined = await ctx.joinPlayer(
    room,
    guest,
    room.lobby.inviteCode.toUpperCase(),
  );
  assert.equal(joined.lobby.members.length, 2);
  assert.match(joined.lobby.selfId, /^[a-f0-9-]{36}$/);
  assert.equal(joined.lobby.inviteToken, undefined);
  assert.doesNotMatch(
    JSON.stringify(joined),
    /host-id|guest-id|tokenHash|codeHash/,
  );
  const fromLink = await ctx.joinPlayer(
    room,
    await ctx.login("from-link"),
    room.lobby.inviteToken,
  );
  assert.equal(fromLink.lobby.members.length, 3);
  const race = await Promise.all(
    (await Promise.all([ctx.login("first"), ctx.login("second")])).map(
      (token) => ctx.join(room, token),
    ),
  );
  assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(
    race.find(({ status }) => status === 409).body.error,
    "room_full",
  );
});

test("a rejected room switch leaves the guest able to reclaim its seat and join another room", async () => {
  const ctx = setup();
  const guest = await ctx.login("guest");
  const first = await ctx.create(await ctx.login("first-host"));
  const second = await ctx.create(await ctx.login("second-host"));
  const joined = await ctx.joinPlayer(first, guest);
  const rejected = await ctx.call(
    "room/join",
    {
      name: "Guest",
      rules: "coop-2-" + "b".repeat(64),
      invite: second.lobby.inviteCode,
    },
    { token: guest },
  );
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error, "version_mismatch");
  async function reconnect(seat) {
    const result = await ctx.call(
      "room/reconnect",
      { roomId: seat.lobby.lobbyId, rules: RULES },
      { token: guest },
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.lobby.lobbyId, seat.lobby.lobbyId);
    assert.equal(result.body.lobby.selfId, seat.lobby.selfId);
  }
  await reconnect(joined);
  await reconnect(await ctx.joinPlayer(second, guest));
});

test("the host renews an expired lobby invite while the old link and code stop working", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  let token = host;
  let state;
  for (let index = 1; index <= 225; index++) {
    ctx.advance(4000);
    if (index % 60 === 0) token = await ctx.login("host", { token });
    state = await ctx.call("room/state", { roomId }, { token });
    assert.equal(state.status, 200);
  }
  assert.notEqual(state.body.lobby.inviteVersion, room.lobby.inviteVersion);
  assert.match(state.body.lobby.inviteCode, /^[a-z0-9]{6}$/);
  const retried = await ctx.call("room/state", { roomId }, { token });
  assert.equal(retried.body.lobby.inviteCode, state.body.lobby.inviteCode);
  assert.equal(retried.body.lobby.inviteToken, state.body.lobby.inviteToken);
  const freshGuest = await ctx.login("guest");
  assert.notEqual(freshGuest, guest);
  assert.equal((await ctx.join(room, freshGuest)).status, 404);
  assert.equal(
    (await ctx.join(room, freshGuest, room.lobby.inviteToken)).status,
    404,
  );
  const joined = await ctx.joinPlayer(state.body, freshGuest);
  assert.equal(joined.lobby.inviteCode, undefined);
  assert.equal(joined.lobby.inviteToken, undefined);
});

test("an invite roll failure still commits the host lease", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  let token = host;
  for (let index = 1; index <= 224; index++) {
    ctx.advance(4000);
    if (index % 60 === 0) token = await ctx.login("host", { token });
    assert.equal(
      (await ctx.call("room/state", { roomId }, { token })).status,
      200,
    );
  }
  ctx.failInvites(8);
  ctx.advance(4000);
  const state = await ctx.call("room/state", { roomId }, { token });
  assert.equal(state.status, 200);
  assert.equal(state.body.authority.leaseRemainingMs, 12_000);
  assert.equal(state.body.lobby.inviteCode, undefined);
});

test("same-device renewal preserves a seat, and a fenced device cannot renew back into play", async () => {
  const ctx = setup();
  let host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const bind = room.authority.binding;
  host = await ctx.login("host", { token: host });
  const active = await ctx.call("room/state", { roomId }, { token: host });
  assert.equal(active.body.authority.binding, bind);

  ctx.advance(5 * 60_000 + 1);
  host = await ctx.login("host", { token: host });
  const renewed = await ctx.call(
    "room/reconnect",
    { roomId, rules: RULES },
    { token: host },
  );
  assert.equal(renewed.body.authority.binding, bind);

  const replacement = await ctx.login("host", { device: "r".repeat(43) });
  const stale = await ctx.call(
    "auth/google",
    {
      token: "google.com:host",
      device: DEVICE,
    },
    { token: host },
  );
  assert.equal(stale.status, 401);
  assert.equal(
    (await ctx.call("room/state", { roomId }, { token: host })).status,
    401,
  );
  const fenced = await ctx.call(
    "room/reconnect",
    { roomId, rules: RULES },
    { token: replacement },
  );
  assert.deepEqual(fenced.body, { error: "host_lease_held" });
  ctx.advance(12_001);
  const acquired = await ctx.call(
    "room/reconnect",
    { roomId, rules: RULES },
    { token: replacement },
  );
  assert.equal(acquired.status, 200);
  assert.equal(acquired.body.lobby.selfId, room.lobby.selfId);
  assert.notEqual(acquired.body.authority.epoch, room.authority.epoch);
});

test("only the host of a finished match can reopen its saved campaign for another game", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const room = await ctx.create(host);
  const { lobby } = await ctx.joinPlayer(room, guest);
  const roomId = lobby.lobbyId;
  const ids = lobby.members.map(({ id }) => id);
  const lock = (token) =>
    ctx.call("room/lock", { roomId, ids, requiredIds: ids }, { token });
  assert.equal((await lock(host)).status, 200);
  // Before anything is saved the lobby simply reopens, as it always did.
  assert.equal(
    (await ctx.call("room/unlock", { roomId }, { token: host })).status,
    200,
  );
  assert.equal((await lock(host)).status, 200);
  assert.equal(
    (await ctx.call("save/publish", { roomId }, { token: host })).status,
    200,
  );
  // A saved campaign belongs to its original players until its host says the match is finished.
  const refused = await ctx.call("room/unlock", { roomId }, { token: host });
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body, { error: "roster_locked" });
  for (const body of [{ finished: false }, { finished: "yes" }, { extra: 1 }])
    assert.equal(
      (await ctx.call("room/unlock", { roomId, ...body }, { token: host }))
        .status,
      400,
    );
  assert.equal(
    (
      await ctx.call(
        "room/unlock",
        { roomId, finished: true },
        { token: guest },
      )
    ).status,
    403,
  );
  const reopened = await ctx.call(
    "room/unlock",
    { roomId, finished: true },
    { token: host },
  );
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.authority.locked, false);
  assert.ok(!reopened.body.authority.head);
  // The same players start again: a new roster lock and a fresh first checkpoint.
  assert.equal((await lock(host)).status, 200);
  assert.equal(
    (await ctx.call("save/publish", { roomId }, { token: host })).status,
    200,
  );
});

test("an expired campaign stays with the original host", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const outsider = await ctx.login("elsewhere");
  const room = await ctx.create(host);
  const active = await ctx.joinPlayer(room, guest);
  const roomId = room.lobby.lobbyId;
  const ids = active.lobby.members.map(({ id }) => id);
  assert.equal(
    (
      await ctx.call(
        "room/lock",
        { roomId, ids, requiredIds: ids },
        { token: guest },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await ctx.call(
        "room/lock",
        { roomId, ids, requiredIds: ids },
        { token: host },
      )
    ).status,
    200,
  );
  const published = await ctx.call("save/publish", { roomId }, { token: host });
  assert.equal(published.status, 200);
  ctx.advance(12_001);
  assert.equal(
    (await ctx.call("save/publish", { roomId }, { token: host })).status,
    409,
  );
  assert.deepEqual(
    (await ctx.call("save/read", { roomId }, { token: guest })).body,
    published.body,
  );
  assert.equal(
    (await ctx.call("save/read", { roomId }, { token: outsider })).status,
    403,
  );
  const resume = async (token) =>
    ctx.call("room/reconnect", { roomId, rules: RULES }, { token });
  const guestNext = await resume(guest);
  assert.notEqual(guestNext.body.lobby.hostId, active.lobby.selfId);
  assert.equal(guestNext.body.authority.leaseRemainingMs, 0);
  assert.equal(guestNext.body.authority.hostLeaseOpen, false);
  const next = await resume(host);
  assert.equal(next.body.lobby.hostId, room.lobby.selfId);
  assert.notEqual(next.body.authority.epoch, room.authority.epoch);
  assert.deepEqual(next.body.authority.head, published.body);
  assert.equal(
    (await ctx.call("save/publish", { roomId }, { token: guest })).status,
    403,
  );
  assert.equal(
    (await ctx.call("room/withdraw", { roomId }, { token: host })).status,
    200,
  );
  assert.equal(
    (await ctx.call("save/read", { roomId }, { token: host })).status,
    403,
  );
  ctx.shutdown();
  assert.equal(
    (await ctx.call("save/read", { roomId }, { token: guest })).status,
    503,
  );
});

test("a guest can reclaim their seat and the host can remove them from that lobby", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const joined = await ctx.joinPlayer(room, guest);
  const newDevice = await ctx.login("guest", { device: "e".repeat(43) });
  const reclaimed = await ctx.join(room, newDevice);
  assert.equal(reclaimed.status, 200);
  assert.equal(reclaimed.body.lobby.selfId, joined.lobby.selfId);
  const removed = await ctx.call(
    "room/remove",
    { roomId, seatId: joined.lobby.selfId },
    { token: host },
  );
  assert.equal(removed.status, 200);
  assert.equal(removed.body.lobby.members.length, 1);
  assert.equal((await ctx.join(room, newDevice)).status, 404);
  assert.equal(
    (await ctx.join(room, newDevice, room.lobby.inviteToken)).status,
    404,
  );
  const anotherGuest = await ctx.login("another");
  assert.equal((await ctx.join(room, anotherGuest)).status, 200);
});

test("an expired guest presence cannot borrow the live host lease", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  await ctx.joinPlayer(room, guest);
  ctx.advance(7000);
  const hostState = await ctx.call("room/state", { roomId }, { token: host });
  assert.ok(hostState.body.authority.leaseRemainingMs > 6000);
  ctx.advance(6000);
  const guestState = await ctx.call("room/state", { roomId }, { token: guest });
  assert.equal(guestState.body.authority.leaseRemainingMs, 0);
  assert.equal(guestState.body.authority.hostLeaseOpen, true);
  const returned = await ctx.call(
    "room/reconnect",
    { roomId, rules: RULES },
    { token: guest },
  );
  assert.ok(returned.body.authority.leaseRemainingMs > 0);
  assert.notEqual(returned.body.lobby.hostId, returned.body.lobby.selfId);
});

test("a late suspend cannot invalidate a newer foreground binding", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const old = room.authority.presence;
  ctx.documents.get(roomId).signals = { keep: { generation: "stay" } };
  assert.equal(
    (await ctx.call("room/suspend", { roomId, presence: old }, { token: host }))
      .status,
    200,
  );
  assert.equal(ctx.documents.get(roomId).signals.keep.generation, "stay");
  assert.equal(ctx.documents.get(roomId).members[0].away, true);
  const paused = await ctx.call("room/state", { roomId }, { token: host });
  assert.ok(paused.body.authority.leaseRemainingMs > 0);
  assert.equal(ctx.documents.get(roomId).signals.keep.generation, "stay");
  const reconnected = await ctx.call(
    "room/reconnect",
    { roomId, rules: RULES },
    { token: host },
  );
  assert.equal(reconnected.body.authority.epoch, room.authority.epoch);
  assert.notEqual(reconnected.body.authority.presence, old);
  ctx.documents.get(roomId).signals = { keep: { generation: "stay" } };
  assert.equal(
    (await ctx.call("room/suspend", { roomId, presence: old }, { token: host }))
      .status,
    200,
  );
  assert.equal(ctx.documents.get(roomId).signals.keep.generation, "stay");
  const current = await ctx.call("room/state", { roomId }, { token: host });
  assert.ok(current.body.authority.leaseRemainingMs > 0);
  assert.equal(ctx.documents.get(roomId).signals.keep.generation, "stay");
  assert.notEqual(ctx.documents.get(roomId).members[0].away, true);
});

test("room activity follows both players and expires after four hours without input", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  await ctx.joinPlayer(room, guest);
  const poll = async (token, background, idleMs = 0) => {
    const result = await ctx.call(
      "room/state",
      { roomId, background, idleMs },
      { token },
    );
    assert.equal(result.status, 200);
    return result.body.lobby;
  };
  ctx.advance(5000);
  assert.equal((await poll(host, true)).allAway, false);
  assert.equal((await poll(guest, true)).allAway, true);
  ctx.advance(5000);
  assert.equal((await poll(guest, false)).allAway, false);
  assert.equal((await poll(host, true)).allAway, false);
  const stored = ctx.documents.get(roomId);
  const head = {
    epoch: stored.epoch,
    matchId: "saved",
    revision: 10,
    savedAt: stored.members[0].seenAt,
  };
  stored.head = head;
  stored.locked = true;
  const limit = 4 * 60 * 60_000;
  for (const member of stored.members)
    member.lastInputAt = member.seenAt - limit + 5000;
  ctx.advance(4999);
  assert.equal((await poll(host, true, limit)).idleExpired, false);
  ctx.advance(1);
  assert.equal((await poll(host, true, limit)).idleExpired, true);
  assert.equal((await poll(guest, false)).idleExpired, true);
  const expired = ctx.documents.get(roomId);
  assert.ok(expired.leaseUntil <= head.savedAt + 5000);
  assert.deepEqual(expired.head, head);
  const reopened = await ctx.call(
    "room/reconnect",
    { roomId, rules: RULES },
    { token: host },
  );
  assert.equal(reopened.status, 200);
  assert.notEqual(reopened.body.authority.epoch, head.epoch);
  assert.deepEqual(reopened.body.authority.head, head);
});

test("automatic reconnect cannot reclaim a replaced presence", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const body = { roomId, rules: RULES, presence: room.authority.presence };
  ctx.advance(13_000);
  const result = await ctx.call("room/reconnect", body, { token: host });
  assert.equal(result.status, 200);
  assert.notEqual(result.body.authority.epoch, room.authority.epoch);
  assert.equal(
    (await ctx.call("room/reconnect", body, { token: host })).status,
    409,
  );
});

test("a hidden host does not renew the lease until they return", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const presence = room.authority.presence;
  ctx.advance(5_000);
  assert.equal(
    (await ctx.call("room/suspend", { roomId, presence }, { token: host }))
      .status,
    200,
  );
  const parked = ctx.documents.get(roomId).leaseUntil;
  await ctx.call("room/state", { roomId }, { token: host });
  assert.equal(ctx.documents.get(roomId).leaseUntil, parked);
  assert.equal(ctx.documents.get(roomId).members[0].away, true);
  assert.equal(
    (await ctx.call("room/resume", { roomId, presence }, { token: host }))
      .status,
    200,
  );
  assert.equal(ctx.documents.get(roomId).members[0].away, undefined);
  ctx.advance(5_000);
  await ctx.call("room/state", { roomId }, { token: host });
  assert.ok(ctx.documents.get(roomId).leaseUntil > parked);
});

/** Hides the host for `hiddenMs`, returns, then polls as a visible host does. */
async function hideAndReturn(ctx, host, room, hiddenMs, afterMs, seq = 1) {
  const roomId = room.lobby.lobbyId;
  const presence = room.authority.presence;
  assert.equal(
    (await ctx.call("room/suspend", { roomId, presence, seq }, { token: host }))
      .status,
    200,
  );
  ctx.advance(hiddenMs);
  assert.equal(
    (
      await ctx.call(
        "room/resume",
        { roomId, presence, seq: seq + 1 },
        { token: host },
      )
    ).status,
    200,
  );
  const leases = [];
  for (let elapsed = 0; elapsed <= afterMs; elapsed += 1_500) {
    const polled = await ctx.call("room/state", { roomId }, { token: host });
    assert.equal(polled.status, 200);
    leases.push(polled.body.authority.leaseRemainingMs);
    ctx.advance(1_500);
  }
  return leases;
}

test("a host who briefly hides the tab keeps the same lease and epoch", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  // Renewals land at least four seconds apart, so a lease has between 8 and 12 seconds left
  // at any moment. Hiding for less than that must never cost the host their match.
  for (const [index, hiddenMs] of [500, 3_000, 7_000].entries()) {
    const leases = await hideAndReturn(
      ctx,
      host,
      room,
      hiddenMs,
      30_000,
      1 + index * 2,
    );
    assert.ok(
      leases.every((remaining) => remaining > 0),
      `hidden ${hiddenMs}ms: ${leases.join(", ")}`,
    );
    assert.equal(ctx.documents.get(roomId).epoch, room.authority.epoch);
    assert.equal(ctx.documents.get(roomId).members[0].away, undefined);
  }
});

test("a host who returns as the lease ends still keeps it", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const leases = await hideAndReturn(ctx, host, room, 11_000, 30_000);
  assert.ok(
    leases.every((remaining) => remaining > 0),
    leases.join(", "),
  );
  assert.equal(ctx.documents.get(roomId).epoch, room.authority.epoch);
});

test("a host whose hide outlasts the lease must reconnect, and is no longer marked away", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const [first] = await hideAndReturn(ctx, host, room, 20_000, 0);
  assert.equal(first, 0);
  assert.equal(ctx.documents.get(roomId).members[0].away, undefined);
  const reconnected = await ctx.call(
    "room/reconnect",
    { roomId, rules: RULES },
    { token: host },
  );
  assert.equal(reconnected.status, 200);
  assert.notEqual(reconnected.body.authority.epoch, room.authority.epoch);
  assert.ok(reconnected.body.authority.leaseRemainingMs > 0);
});

test("a late suspend cannot mark a returned host away", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const presence = room.authority.presence;
  assert.equal(
    (
      await ctx.call(
        "room/suspend",
        { roomId, presence, seq: 1 },
        { token: host },
      )
    ).status,
    200,
  );
  assert.equal(ctx.documents.get(roomId).members[0].away, true);
  ctx.advance(5_000);
  const parked = ctx.documents.get(roomId).leaseUntil;
  assert.equal(
    (
      await ctx.call(
        "room/resume",
        { roomId, presence, seq: 2 },
        { token: host },
      )
    ).status,
    200,
  );
  assert.ok(ctx.documents.get(roomId).leaseUntil > parked);
  const extended = ctx.documents.get(roomId).leaseUntil;
  assert.equal(
    (
      await ctx.call(
        "room/suspend",
        { roomId, presence, seq: 1 },
        { token: host },
      )
    ).status,
    200,
  );
  assert.equal(ctx.documents.get(roomId).members[0].away, undefined);
  assert.equal(ctx.documents.get(roomId).leaseUntil, extended);
});

test("rate limits use the address appended by the front end", async () => {
  const ctx = setup();
  const body = { token: "google.com:caller", device: DEVICE };
  const addresses = async (forwarded) => {
    const before = ctx.quotas.length;
    assert.equal(
      (
        await ctx.call("auth/google", body, {
          headers: { "x-forwarded-for": forwarded },
        })
      ).status,
      200,
    );
    return ctx.quotas.slice(before).filter((id) => id.startsWith("auth-ip-"));
  };
  const spoofed = await addresses("198.51.100.9, 203.0.113.10");
  const again = await addresses("203.0.113.44, 203.0.113.10");
  const other = await addresses("203.0.113.10, 203.0.113.11");
  assert.equal(spoofed[0], again[0]);
  assert.notEqual(spoofed[0], other[0]);
  process.env.COOP_TRUSTED_PROXY_HOPS = "1";
  try {
    const skipped = await addresses("198.51.100.9, 203.0.113.10, 192.0.2.8");
    assert.equal(skipped[0], spoofed[0]);
  } finally {
    delete process.env.COOP_TRUSTED_PROXY_HOPS;
  }
});

test("a hidden guest keeps the relay pair while the host lease is live", async () => {
  const ctx = setup({ turn: true });
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const joined = await ctx.joinPlayer(room, guest);
  const guestId = joined.lobby.selfId;
  const first = await ctx.call("signal/read", { roomId }, { token: host });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const generation = first.body.pairs.find(
    (pair) => pair.peerId === guestId,
  ).generation;
  assert.equal(
    (
      await ctx.call(
        "room/suspend",
        { roomId, presence: joined.authority.presence },
        { token: guest },
      )
    ).status,
    200,
  );
  ctx.advance(5_000);
  const renewed = await ctx.call("room/state", { roomId }, { token: host });
  assert.equal(renewed.status, 200);
  assert.ok(renewed.body.authority.leaseRemainingMs > 0);
  ctx.advance(8_000);
  const still = await ctx.call("room/state", { roomId }, { token: host });
  assert.ok(still.body.authority.leaseRemainingMs > 0);
  const read = await ctx.call("signal/read", { roomId }, { token: host });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(
    read.body.pairs.find((pair) => pair.peerId === guestId)?.generation,
    generation,
  );
  assert.equal(
    ctx.documents.get(roomId).signals[guestId].generation,
    generation,
  );
});

test("guests see the team placement only for the current saved match", async () => {
  const ctx = setup();
  const host = await ctx.login("host");
  const guest = await ctx.login("guest");
  const room = await ctx.create(host);
  await ctx.joinPlayer(room, guest);
  const roomId = room.lobby.lobbyId;
  const stored = ctx.documents.get(roomId);
  stored.head = { matchId: "finished", savedAt: 10000 };
  stored.teamPlacement = { matchId: "finished", rank: 3 };
  const poll = async () =>
    (await ctx.call("room/state", { roomId }, { token: guest })).body.lobby;
  assert.deepEqual((await poll()).teamPlacement, {
    matchId: "finished",
    rank: 3,
  });
  ctx.documents.get(roomId).head.matchId = "next";
  assert.equal((await poll()).teamPlacement, undefined);
});

test("four-player steady polling fits the room-hour budget without logging room data", async () => {
  const usage = [];
  const ctx = setup({ usage: (event) => usage.push(event) });
  const host = await ctx.login("host");
  const room = await ctx.create(host);
  const roomId = room.lobby.lobbyId;
  const tokens = [host];
  for (let i = 0; i < 3; i++) {
    const token = await ctx.login("guest-" + i);
    await ctx.joinPlayer(room, token);
    tokens.push(token);
  }
  const ids = ctx.documents.get(roomId).members.map((member) => member.id);
  assert.equal(
    (
      await ctx.call(
        "room/lock",
        { roomId, ids, requiredIds: ids },
        { token: host },
      )
    ).status,
    200,
  );
  for (let i = 0; i < 22; i++) {
    ctx.advance(5500);
    for (const token of tokens) {
      const { status, body } = await ctx.call(
        "room/state",
        { roomId, background: false, idleMs: 0 },
        { token },
      );
      assert.equal(status, 200);
      assert.ok(body.authority.leaseRemainingMs > 0);
      assert.deepEqual(
        Object.keys(body.authority.settledRelays),
        token === host ? ids.slice(1) : [ids[0]],
      );
    }
  }
  const batch = usage.at(-1);
  assert.equal(batch.roomPolls, 44);
  assert.equal(batch.reads, 485);
  // 44 request quotas, 44 presence writes and one extension of the room's slot.
  assert.equal(batch.writes, 89);
  assert.equal(batch.roomMs, 60500);
  assert.equal(batch.playerMs, 4 * batch.roomMs);
  assert.equal(batch.signalPolls, 0);
  assert.ok(!JSON.stringify(usage).includes(roomId));
  assert.ok(
    Object.entries(batch).every(
      ([key, value]) => key === "metric" || Number.isFinite(value),
    ),
  );
  const { estimateUsd, TARGET_USD } = require("./coop-usage.cjs");
  const rate = (busyMs) =>
    (estimateUsd({ ...batch, busyMs }) * 3600000) / batch.roomMs;
  // No concurrency discount or free tier. Synthetic service times, not a bill.
  assert.ok(rate(100 * batch.requests) < TARGET_USD);
  assert.ok(rate(500 * batch.requests) > TARGET_USD);
  const { costReport } = require("../../scripts/testing/coop-cost");
  const samples = [
    {
      jsonPayload: {
        ...batch,
        estimatedUsd: estimateUsd({ ...batch, busyMs: 100 * batch.requests }),
      },
    },
  ];
  assert.throws(() => costReport(samples), /additional USD/);
  assert.equal(costReport(samples, "--http-only").overBudget, false);
  assert.equal(costReport(samples, 0.01).overBudget, true);
  assert.throws(() => costReport([], "--http-only"), /No renewed room time/);
});

test("room polls do not confirm cached descriptions rejected by the current policy", async () => {
  const ctx = setup({ turn: true, relayPolicy: () => false });
  const token = await ctx.login("host");
  const room = await ctx.create(token);
  const guest = await ctx.joinPlayer(room, await ctx.login("guest"));
  const roomId = room.lobby.lobbyId;
  const peer = guest.lobby.selfId;
  await ctx.call("signal/read", { roomId }, { token });
  const stored = ctx.documents.get(roomId);
  stored.locked = true;
  Object.assign(stored.signals[peer], {
    offer: { type: "offer", sdp: "stale" },
    answer: { type: "answer", sdp: "stale" },
  });
  const result = await ctx.call("room/state", { roomId }, { token });
  assert.equal(result.body.authority.settledRelays[peer], "");
});

test("a rejected campaign or an occupied setup never closes the original lobby", async () => {
  const ctx = setup();
  const token = await ctx.login("host");
  const saved = await ctx.create(token);
  const roomId = saved.lobby.lobbyId;
  const stored = ctx.documents.get(roomId);
  stored.locked = true;
  stored.head = { epoch: stored.epoch, matchId: "saved", savedAt: 10000 };
  await ctx.call("room/leave", { roomId }, { token });
  const lobby = await ctx.create(token);
  const replaceLobby = lobby.lobby.lobbyId;
  const load = (rules) =>
    ctx.call("room/reconnect", { roomId, rules, replaceLobby }, { token });
  assert.equal(
    (await load("coop-2-" + "b".repeat(64))).body.error,
    "incompatible",
  );
  const guest = await ctx.login("guest");
  await ctx.joinPlayer(lobby, guest);
  assert.equal((await load(RULES)).body.error, "lobby_occupied");
  assert.equal(
    (await ctx.call("room/state", { roomId: replaceLobby }, { token })).body
      .authority.hostLeaseOpen,
    true,
  );
  await ctx.call("room/leave", { roomId: replaceLobby }, { token: guest });
  assert.equal((await load(RULES)).status, 200);
  assert.equal(
    (await ctx.call("room/state", { roomId: replaceLobby }, { token })).status,
    404,
  );
});

async function pendingSwitch(ctx) {
  const token = await ctx.login("host");
  const guest = await ctx.login("guest");
  const saved = await ctx.create(token);
  const roomId = saved.lobby.lobbyId;
  const joined = await ctx.joinPlayer(saved, guest);
  const ids = joined.lobby.members.map(({ id }) => id);
  assert.equal(
    (await ctx.call("room/lock", { roomId, ids, requiredIds: ids }, { token }))
      .status,
    200,
  );
  assert.equal(
    (await ctx.call("save/publish", { roomId }, { token })).status,
    200,
  );
  await ctx.call("room/leave", { roomId }, { token });
  const lobby = await ctx.create(token);
  const replaceLobby = lobby.lobby.lobbyId;
  return {
    token,
    guest,
    roomId,
    lobby,
    replaceLobby,
    reconnect: () =>
      ctx.call(
        "room/reconnect",
        { roomId, rules: RULES, replaceLobby },
        { token },
      ),
  };
}

test("leaving the setup during acquisition frees the host for immediate creation", async () => {
  let leave;
  const ctx = setup({
    beforeAcquire: async () => {
      leave = await ctx.call("room/leave", { roomId: replaceLobby }, { token });
    },
  });
  const { token, roomId, replaceLobby, reconnect } = await pendingSwitch(ctx);
  const saved = structuredClone(ctx.documents.get(roomId));
  const rejected = await reconnect();
  assert.equal(leave.status, 200);
  assert.equal(rejected.body.error, "room_unavailable");
  assert.deepEqual(ctx.documents.get(roomId), saved);
  await ctx.create(token);
});

for (const phase of ["beforeAcquire", "afterAcquire"]) {
  test(
    "ambiguous paired commit holds capacity without retry: " + phase,
    async () => {
      let attempts = 0;
      const ctx = setup({
        [phase]: () => {
          attempts++;
          throw new Error("lost connection");
        },
      });
      const {
        token,
        guest,
        roomId,
        lobby: invitation,
        replaceLobby,
        reconnect,
      } = await pendingSwitch(ctx);
      const campaign = ctx.documents.get(roomId);
      const lobby = ctx.documents.get(replaceLobby);
      const rejected = await reconnect();
      assert.equal(rejected.status, 503);
      assert.equal(rejected.body.error, "unavailable");
      assert.equal(attempts, 1);
      assert.deepEqual(
        Object.keys(ctx.limits.get("coopLimits/active-rooms").rooms),
        [roomId],
      );
      assert.equal(
        ctx.documents.get(roomId) !== campaign,
        phase === "afterAcquire",
      );
      assert.equal(
        ctx.documents.get(replaceLobby) !== lobby,
        phase === "afterAcquire",
      );

      ctx.advance(5000);
      const heartbeat = () =>
        ctx.call("room/state", { roomId: replaceLobby }, { token });
      const polled = await heartbeat();
      if (phase === "beforeAcquire") {
        assert.equal(
          polled.status,
          200,
          "setup heartbeat renews after a lost switch",
        );
        assert.equal(polled.body.authority.leaseRemainingMs, 12000);
        assert.equal(polled.body.lobby.inviteCode, invitation.lobby.inviteCode);
        ctx.advance(7100);
        await ctx.joinPlayer(invitation, guest);
      } else {
        assert.equal(polled.status, 404);
        assert.deepEqual(
          Object.keys(ctx.limits.get("coopLimits/active-rooms").rooms),
          [roomId],
        );
      }
    },
  );
}

for (const expired of [false, true]) {
  test(
    "a saved guest withdrawing during acquisition " +
      (expired
        ? "frees the host when the setup lease expires"
        : "leaves the setup lobby renewable"),
    async () => {
      let withdrawal;
      const ctx = setup({
        beforeAcquire: async () => {
          withdrawal = await ctx.call(
            "room/withdraw",
            { roomId },
            { token: guest },
          );
          if (expired) ctx.advance(12000);
        },
      });
      const { token, guest, roomId, lobby, replaceLobby, reconnect } =
        await pendingSwitch(ctx);
      const rejected = await reconnect();
      assert.equal(withdrawal.status, 200);
      assert.equal(rejected.body.error, "roster_unavailable");
      if (expired) {
        await ctx.create(token);
        return;
      }
      ctx.advance(5000);
      const poll = await ctx.call(
        "room/state",
        { roomId: replaceLobby },
        { token },
      );
      assert.equal(poll.status, 200);
      assert.equal(poll.body.authority.leaseRemainingMs, 12000);
      assert.equal(poll.body.lobby.inviteCode, lobby.lobby.inviteCode);
      await ctx.joinPlayer(lobby, guest);
    },
  );
}

test("retrying a campaign switch whose reply was lost still opens the campaign", async () => {
  const ctx = setup();
  const { token, roomId, replaceLobby, reconnect } = await pendingSwitch(ctx);
  assert.equal((await reconnect()).status, 200);
  // The client never saw that reply, so it asks to replace the same lobby again.
  const retry = await reconnect();
  assert.equal(retry.body.error, undefined);
  assert.equal(retry.body.lobby.lobbyId, roomId);
  assert.equal(
    (await ctx.call("room/state", { roomId: replaceLobby }, { token })).status,
    404,
  );
});

test("a failed slot release does not report a saved change as failed", async () => {
  let failing = false;
  const ctx = setup({
    beforeRelease: () => {
      if (failing) throw new Error("contention");
    },
  });
  const { token, roomId, replaceLobby, reconnect } = await pendingSwitch(ctx);
  failing = true;
  assert.equal((await reconnect()).status, 200);
  assert.equal(
    (await ctx.call("room/leave", { roomId }, { token })).status,
    200,
  );
  assert.equal(ctx.documents.get(replaceLobby).expiresAt <= 10_000, true);
});

test("room polls keep a missing required player unsettled so signaling stays fast", async () => {
  const ctx = setup();
  const token = await ctx.login("host");
  const room = await ctx.create(token);
  const guest = await ctx.login("guest");
  const joined = await ctx.joinPlayer(room, guest);
  const roomId = room.lobby.lobbyId;
  const peer = joined.lobby.selfId;
  const ids = joined.lobby.members.map(({ id }) => id);
  await ctx.call("room/lock", { roomId, ids, requiredIds: ids }, { token });
  await ctx.call("room/leave", { roomId }, { token: guest });
  const relays = async () =>
    (await ctx.call("room/state", { roomId }, { token })).body.authority
      .settledRelays;
  assert.deepEqual(await relays(), { [peer]: "" });
  await ctx.call("room/withdraw", { roomId }, { token: guest });
  assert.deepEqual(await relays(), {});
});

test("usage counts health checks and both checks around a bulk read", async () => {
  const batches = [];
  const ctx = setup({ usage: (batch) => batches.push(batch) });
  ctx.advance(60000);
  assert.equal((await ctx.call("healthz", {}, { method: "GET" })).status, 200);
  const token = await ctx.login("host");
  const roomId = (await ctx.create(token)).lobby.lobbyId;
  ctx.advance(60000);
  await ctx.call("healthz", {}, { method: "GET" });
  ctx.advance(60000);
  assert.equal(
    (await ctx.call("save/read", { roomId }, { token })).status,
    200,
  );
  // A bulk read also checks the account twice, two quotas, the room and one member.
  assert.deepEqual([batches[0].reads, batches.at(-1).reads], [1, 8]);
});
