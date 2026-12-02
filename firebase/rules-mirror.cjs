/**
 * Mirrors how firebase/firestore.rules treats the lease for each write guard, which the
 * in-memory store would otherwise never refuse. A write the rules would deny must fail
 * here too, or a test can pass on behavior that production rejects.
 */
function leaseWriteAllowed(before, after, guard, now) {
  // validGuard(): the service never writes a lease more than twelve seconds ahead.
  if (after.leaseUntil > now + 12_000) return false;
  if (!before) return guard.type === "create";
  const sameOwner =
    after.epoch === before.epoch && after.hostId === before.hostId;
  switch (guard.type) {
    case "active":
    case "host":
      // liveMutation(): only a live lease can be renewed or used.
      return before.leaseUntil > now && sameOwner;
    case "acquire":
      // acquire(): a new epoch starts only once the previous lease has ended.
      return (
        before.leaseUntil <= now &&
        after.leaseUntil > now &&
        after.epoch !== before.epoch
      );
    case "member":
    case "bound":
      // lifecycleMutation(): presence changes may shorten a lease, never extend it.
      return sameOwner && after.leaseUntil <= before.leaseUntil;
    case "invite":
      return before.leaseUntil > now && after.leaseUntil === before.leaseUntil;
    default:
      return true;
  }
}

module.exports = { leaseWriteAllowed };
