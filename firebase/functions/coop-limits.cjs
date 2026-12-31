const { CrossplayError } = require("./crossplay-errors.cjs");

// The grant budget must cover all three host/guest pairs in every full room.
const MAX_LIVE_ROOMS = 25;
const LIMITED_ROLLOUT = 2;
// Every room shares one record. A heartbeat holds its slot this far past the
// new lease, then skips writing while that still covers later ones. A host who
// vanishes keeps the slot until the hold ends.
const RENEWAL_HOLD_MS = 45_000;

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
  const liveOwner = (room, epoch, account, now) =>
    room?.epoch === epoch &&
    room.expiresAt > now &&
    room.leaseUntil > now &&
    room.members.some(
      (member) =>
        member.id === room.hostId &&
        member.account === account &&
        member.active &&
        !member.withdrawn,
    );
  return {
    // Claim the slot and host together, before the rules-guarded room write.
    // A failed or ambiguous write can hold its slot only until the lease + guard.
    async reserveRoom(
      id,
      expiresAt,
      now,
      {
        account,
        epoch,
        previousEpoch,
        replacing,
        transferDeadline,
        onTransfer,
      },
      usage,
    ) {
      const renewal = previousEpoch === epoch;
      if (renewal) {
        // Read outside a transaction so covered heartbeats never queue on the
        // shared record. The guarded room write still rejects stale authority.
        if (usage) usage.reads = 1;
        const [snapshot] = await db.getAll(activeRooms);
        const held = snapshot.data();
        const host = held?.hosts?.[id];
        if (
          held?.rooms[id] >= expiresAt &&
          host?.account === account &&
          host.epoch === epoch
        ) {
          if (usage) usage.skipped = true;
          return true;
        }
      }
      const result = await db.runTransaction(async (tx) => {
        if (usage) usage.reads = renewal ? 2 : 1;
        const prior = (await tx.get(activeRooms)).data();
        const next = {};
        const hosts = {};
        let transferred;
        let recovered = false;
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
          // The heartbeat can recover a transferred slot only once the
          // paired commit can no longer succeed. Read both rooms in the
          // capacity transaction so recovery cannot race their updates.
          const transfer = host?.transfer;
          if (
            renewal &&
            host?.account === account &&
            transfer?.id === id &&
            transfer.epoch === epoch &&
            transfer.deadline <= now
          ) {
            if (usage) usage.reads += 2;
            const campaign = (await tx.get(rooms.doc(key))).data()?.room;
            const snapshot = await tx.get(rooms.doc(id));
            const setup = snapshot.data()?.room;
            const readTime = snapshot.readTime.toMillis();
            if (
              campaign?.epoch === transfer.previousEpoch &&
              campaign.leaseUntil <= readTime &&
              liveOwner(setup, epoch, account, readTime)
            ) {
              delete next[key];
              recovered = true;
              continue;
            }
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
        } else if (!transferred && !recovered) {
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
        // Only a heartbeat earns the longer hold. A create or reacquisition
        // that never commits still lapses with its lease and guard.
        next[id] = renewal
          ? Math.max(next[id] ?? 0, expiresAt + RENEWAL_HOLD_MS)
          : expiresAt;
        hosts[id] = {
          account,
          epoch,
          ...(transferred &&
            Number.isFinite(transferDeadline) && {
              transfer: {
                id: transferred.id,
                epoch: transferred.epoch,
                previousEpoch,
                deadline: transferDeadline,
              },
            }),
        };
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
        const host = prior?.hosts?.[id];
        if (host === undefined) {
          // A numeric slot has no epoch. Only release it after observing the
          // matching room's ended lease in the same transaction.
          if (restore || !Number.isFinite(prior?.rooms?.[id])) return false;
          if (usage) usage.reads++;
          const snapshot = await tx.get(rooms.doc(id));
          const room = snapshot.data()?.room;
          if (
            room?.id !== id ||
            room.epoch !== epoch ||
            !Number.isFinite(room.leaseUntil) ||
            room.leaseUntil > snapshot.readTime.toMillis()
          )
            return false;
        } else if (host?.epoch !== epoch) return false;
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
            liveOwner(room, restore.epoch, account, now)
          ) {
            prior.rooms[restore.id] = restore.until;
            prior.hosts[restore.id] = { account, epoch: restore.epoch };
          }
        }
        delete prior.rooms[id];
        delete prior.hosts?.[id];
        tx.set(activeRooms, prior);
        return true;
      });
    },
  };
}

module.exports = { MAX_LIVE_ROOMS, maxLiveRooms, roomCapacity };
