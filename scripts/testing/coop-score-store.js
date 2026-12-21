const assert = require("node:assert/strict");
// The real score service runs against this Firestore adapter in Node and Playwright.
function scoreStore(rooms) {
  const boards = new Map();
  let pending = Promise.resolve();
  return {
    collection: (name) => ({
      doc: (key) => {
        if (name === "coopRooms") return { room: rooms.get(key) };
        const namespace = `${name}/${key}`;
        const entries = boards.get(namespace) ?? new Map();
        boards.set(namespace, entries);
        return {
          collection: () => ({
            doc: (account) => ({ entries, account }),
            orderBy: (field, direction) => ({
              limit: (limit) => ({
                get: async () => {
                  assert.equal(direction, "desc");
                  return {
                    docs: [...entries.entries()]
                      .sort(([, a], [, b]) => b[field] - a[field])
                      .slice(0, limit)
                      .map(([id, entry]) => ({ id, data: () => entry })),
                  };
                },
              }),
            }),
          }),
        };
      },
    }),
    runTransaction(apply) {
      // Serialize read/compare/write like Firestore. A rejection affects only its caller.
      const result = pending.then(() =>
        apply({
          get: ({ entries, account, room }) =>
            !entries
              ? { exists: !!room, data: () => room && { room } }
              : Promise.resolve({
                  exists: entries.has(account),
                  data: () => entries.get(account),
                }),
          update: ({ room }, values) => {
            room.teamPlacement = values["room.teamPlacement"];
          },
          set: ({ entries, account }, score) => entries.set(account, score),
        }),
      );
      pending = result.catch(() => undefined);
      return result;
    },
  };
}

module.exports = { scoreStore };
