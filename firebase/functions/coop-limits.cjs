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
      { account, epoch, previousEpoch, replacing },
    ) {
      return db.runTransaction(async (tx) => {
        const prior = (await tx.get(activeRooms)).data();
        const next = {};
        const hosts = {};
        let transferred = false;
        for (const [key, until] of Object.entries(prior?.rooms ?? {})) {
          if (until <= now) continue;
          next[key] = until;
          let host = prior.hosts?.[key];
          if (!host) {
            // Older deployments store just a numeric deadline. Resolve the
            // owner once, and keep counting any still-pending create.
            const room = (await tx.get(rooms.doc(key))).data()?.room;
            const owner = room?.members.find(
              (member) => member.id === room.hostId,
            );
            if (owner) host = { account: owner.account, epoch: room.epoch };
          }
          // A committed close of an empty setup may hand its existing slot
          // directly to the selected save, without an admission race.
          if (
            key === replacing?.id &&
            host?.account === account &&
            host.epoch === replacing.epoch
          ) {
            delete next[key];
            transferred = true;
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
        return true;
      });
    },
    async releaseRoom(id, epoch) {
      await db.runTransaction(async (tx) => {
        const prior = (await tx.get(activeRooms)).data();
        if (prior?.hosts?.[id]?.epoch !== epoch) return;
        delete prior.rooms[id];
        delete prior.hosts[id];
        tx.set(activeRooms, prior);
      });
    },
  };
}

module.exports = { MAX_LIVE_ROOMS, maxLiveRooms, roomCapacity };
