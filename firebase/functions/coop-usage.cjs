// USD list prices before free tiers. See docs/crossplay.md for scope and assumptions.
const TARGET_USD = 0.05;
function estimateUsd({ reads, writes, requests, busyMs }) {
  return (
    (reads * 0.06) / 100_000 +
    (writes * 0.18) / 100_000 +
    (requests * 0.4) / 1_000_000 +
    (busyMs / 1000) * (0.000024 + 0.5 * 0.0000025)
  );
}

function empty() {
  return {
    requests: 0,
    roomPolls: 0,
    signalPolls: 0,
    turnRequests: 0,
    saves: 0,
    rejected: 0,
    reads: 0,
    writes: 0,
    busyMs: 0,
    roomMs: 0,
    playerMs: 0,
  };
}

// Count logical operations, including retries through edit(). The SDK can
// retry transactions internally, so these counters are estimates, not invoices.
function createUsage(store, emit, clock) {
  let totals = empty();
  let since = clock();
  let running = 0;
  let started;
  let billedMs;
  const measured = { ...store };
  const costs = {
    account: () => [1, 0],
    accounts: (ids) => [ids.length, 0],
    getRoom: () => [1, 0],
    consume: (quotas) => [quotas.length, quotas.length],
    writeRoom: (_snapshot, room, actor, guard, setup) => [
      // Runtime switch, actor and (when distinct) host checked in rules.
      guard.seatId === room.hostId ? 2 : 3,
      setup ? 2 : 1,
    ],
    reserveInviteCode: () => [1, 1],
    findInvite: () => [2, 0],
    issue: (_account, issue) => [1, issue.ticketDigest ? 2 : 1],
    revoke: () => [1, 1],
    consumeTicket: () => [0, 1],
  };
  Object.entries(costs).forEach(([key, cost]) => {
    if (!store[key]) return;
    measured[key] = (...args) => {
      const [reads, writes] = cost(...args);
      totals.reads += reads;
      if (!writes) return store[key](...args);
      // Charge the window in which the transaction settles. Explicit
      // denials did not write, but a lost reply can hide a commit.
      const settled = (result) => {
        if (result !== false && result !== null) totals.writes += writes;
        return result;
      };
      const uncertain = (error) => {
        totals.writes += writes;
        throw error;
      };
      let result;
      try {
        result = store[key](...args);
      } catch (error) {
        return uncertain(error);
      }
      return typeof result?.then === "function"
        ? result.then(settled, uncertain)
        : settled(result);
    };
  });
  if (store.listRooms)
    measured.listRooms = async (account) => {
      const rooms = await store.listRooms(account);
      totals.reads += Math.max(1, rooms.length);
      return rooms;
    };
  // Count one logical transaction, even when the SDK reruns its callback.
  async function capacityChange(run) {
    const usage = { reads: 0 };
    try {
      const changed = await run(usage);
      if (changed && !usage.skipped) totals.writes++;
      return changed;
    } finally {
      totals.reads += usage.reads;
    }
  }
  if (store.reserveRoom)
    measured.reserveRoom = (id, expiresAt, now, options) =>
      capacityChange((usage) =>
        store.reserveRoom(id, expiresAt, now, options, usage),
      );
  if (store.releaseRoom)
    measured.releaseRoom = (id, epoch, restore) =>
      capacityChange((usage) => store.releaseRoom(id, epoch, restore, usage));
  return {
    store: measured,
    renewed(ms, players) {
      totals.roomMs += ms;
      totals.playerMs += ms * players;
    },
    begin(operation) {
      if (running === 0) {
        started = clock();
        billedMs = 0;
      }
      running++;
      totals.requests++;
      if (operation === "room/state") totals.roomPolls++;
      if (operation === "signal/read") totals.signalPolls++;
      if (operation === "signal/turn") totals.turnRequests++;
      if (operation === "save/publish") totals.saves++;
    },
    runtimeRead() {
      totals.reads++;
    },
    end(status) {
      const now = clock();
      if (status === 429) totals.rejected++;
      // Concurrent requests share an instance's billed time. Split ongoing
      // busy periods across reporting windows without counting overlaps.
      running--;
      if (running === 0 || now - since >= 60_000) {
        // Round the whole busy period once. A split can fall inside a
        // quantum already counted in the previous reporting window.
        const cost = Math.max(100, Math.ceil((now - started) / 100) * 100);
        if (cost > billedMs) {
          totals.busyMs += cost - billedMs;
          billedMs = cost;
        }
      }
      if (now - since < 60_000) return;
      const batch = totals;
      totals = empty();
      const windowMs = now - since;
      since = now;
      try {
        emit({
          metric: "coopUsageV1",
          windowMs,
          ...batch,
          estimatedUsd: estimateUsd(batch),
        });
      } catch {
        // A logging failure must not interrupt play.
      }
    },
  };
}

module.exports = { createUsage, estimateUsd, TARGET_USD };
