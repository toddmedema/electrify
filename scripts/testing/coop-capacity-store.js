const { roomCapacity } = require("../../firebase/functions/coop-limits.cjs");

// Serialize admission transactions for both API tests and Playwright fixtures.
function capacityStore(
  docs = new Map(),
  relayRestricted = true,
  { rooms, clock = Date.now } = {},
) {
  let pending = Promise.resolve();
  const tx = {
    get: async (ref) => {
      const now = clock();
      const data =
        rooms && ref.startsWith("coopRooms/")
          ? { room: rooms.get(ref.slice("coopRooms/".length)) }
          : docs.get(ref);
      const snapshot = structuredClone(data);
      return { data: () => snapshot, readTime: { toMillis: () => now } };
    },
    set: (ref, data) => docs.set(ref, structuredClone(data)),
  };
  const db = {
    getAll: (...refs) => Promise.all(refs.map(tx.get)),
    doc: (name) => name,
    collection: (name) => ({ doc: (id) => name + "/" + id }),
    runTransaction(run) {
      const result = pending.then(() => run(tx));
      pending = result.catch(() => undefined);
      return result;
    },
  };
  return roomCapacity(db, relayRestricted);
}
module.exports = { capacityStore };
