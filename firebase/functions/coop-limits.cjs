const { CrossplayError } = require("./crossplay-errors.cjs");

// The grant budget must cover all three host/guest pairs in every full room.
const MAX_LIVE_ROOMS = 25;
const LIMITED_ROLLOUT = 2;

function maxLiveRooms(settings, relayRestricted) {
  const { maxLiveRooms: configured = MAX_LIVE_ROOMS } = settings ?? {};
  if (
    !Number.isInteger(configured) ||
    configured < 1 ||
    configured > MAX_LIVE_ROOMS
  )
    return LIMITED_ROLLOUT;
  return relayRestricted ? configured : Math.min(configured, LIMITED_ROLLOUT);
}

function roomCapacity(db, relayRestricted) {
  const activeRooms = db.collection("coopLimits").doc("active-rooms");
  const rooms = db.collection("coopRooms");
  return {
    // Claim the slot and host together, before the rules-guarded room write.
    // A failed or ambiguous write can hold its slot only until the lease + guard.
    async reserveRoom(
      id,
      expiresAt,
      now,
      { account, epoch, previousEpoch, replacing, onTransfer },
      usage,
    ) {
      const result = await db.runTransaction(async (tx) => {
        if (usage) usage.reads = 1;
        const prior = (await tx.get(activeRooms)).data();
        const next = {};
        const hosts = {};
        let transferred;
        for (const [key, until] of Object.entries(prior?.rooms ?? {})) {
          if (until <= now) continue;
          next[key] = until;
          let host = prior.hosts?.[key];
          if (!host) {
            // Older deployments store just a numeric deadline. Resolve the
            // owner once, and keep counting any still-pending create.
            if (usage) usage.reads++;
            const room = (await tx.get(rooms.doc(key))).data()?.room;
            const owner = room?.members.find(
              (member) => member.id === room.hostId,
            );
            if (owner) host = { account: owner.account, epoch: room.epoch };
          }
          // Hold the empty setup’s slot for the paired room commit.
          if (
            key === replacing?.id &&
            host?.account === account &&
            host.epoch === replacing.epoch
          ) {
            delete next[key];
            transferred = { id: key, epoch: host.epoch, until };
            continue;
          }
          if (host) hosts[key] = host;
          else if (previousEpoch !== epoch) return false;
          if (key !== id && host?.account === account)
            throw new CrossplayError(409, "host_room_active");
        }
        // Reject late renewals after release and concurrent replacement epochs.
        if (next[id] !== undefined) {
          const host = hosts[id];
          if (
            host?.account !== account ||
            (host.epoch !== epoch && host.epoch !== previousEpoch)
          )
            throw new CrossplayError(409, "authority_changed");
        } else if (!transferred) {
          if (previousEpoch === epoch)
            throw new CrossplayError(409, "authority_changed");
          if (usage) usage.reads++;
          const settings = (
            await tx.get(db.doc("coopSettings/runtime"))
          ).data();
          if (
            Object.keys(next).length >= maxLiveRooms(settings, relayRestricted)
          )
            return false;
        }
        next[id] = Math.max(next[id] ?? 0, expiresAt);
        hosts[id] = { account, epoch };
        tx.set(activeRooms, { rooms: next, hosts });
        return transferred ?? true;
      });
      // Only pass back a reservation from the committed transaction attempt.
      if (result && result !== true) onTransfer?.(result);
      return !!result;
    },
    async releaseRoom(id, epoch, restore, usage) {
      return db.runTransaction(async (tx) => {
        if (usage) usage.reads = 1;
        const prior = (await tx.get(activeRooms)).data();
        if (prior?.hosts?.[id]?.epoch !== epoch) return false;
        // A leave may have committed while the setup slot was on loan.
        // Recheck the live lease without displacing a newer reservation.
        if (
          restore &&
          prior.rooms[restore.id] === undefined &&
          !prior.hosts[restore.id]
        ) {
          if (usage) usage.reads++;
          const snapshot = await tx.get(rooms.doc(restore.id));
          const now = snapshot.readTime.toMillis();
          const room = snapshot.data()?.room;
          const account = prior.hosts[id].account;
          if (
            restore.until > now &&
            room?.id === restore.id &&
            room.epoch === restore.epoch &&
            room.expiresAt > now &&
            room.leaseUntil > now &&
            room.members.some(
              (member) =>
                member.id === room.hostId &&
                member.account === account &&
                member.active &&
                !member.withdrawn,
            )
          ) {
            prior.rooms[restore.id] = restore.until;
            prior.hosts[restore.id] = { account, epoch: restore.epoch };
          }
        }
        delete prior.rooms[id];
        delete prior.hosts[id];
        tx.set(activeRooms, prior);
        return true;
      });
    },
  };
}

module.exports = { MAX_LIVE_ROOMS, maxLiveRooms, roomCapacity };
