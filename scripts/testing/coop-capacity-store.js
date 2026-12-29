const { roomCapacity } = require("../../firebase/functions/coop-limits.cjs");

// Serialize admission transactions for both API tests and Playwright fixtures.
function capacityStore(docs = new Map(), relayRestricted = true) {
  let pending = Promise.resolve();
  const tx = {
    get: async (ref) => ({ data: () => structuredClone(docs.get(ref)) }),
    set: (ref, data) => docs.set(ref, structuredClone(data)),
  };
  const db = {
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
