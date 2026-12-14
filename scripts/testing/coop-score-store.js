const assert = require("node:assert/strict");
// The real score service runs against this Firestore adapter in Node and Playwright.
function scoreStore(rooms) {
  const boards = new Map();
  return {
    collection: (name) => ({
      doc: (key) => {
        if (name === "coopRooms") return { room: rooms.get(key) };
        const entries = boards.get(key) ?? new Map();
        boards.set(key, entries);
        return {
          collection: () => ({
            doc: (account) => ({ entries, account }),
            orderBy: (field, direction) => ({
              limit: (limit) => ({
                get: async () => {
                  assert.equal(direction, "desc");
                  return {
                    docs: [...entries.values()]
                      .sort((a, b) => b[field] - a[field])
                      .slice(0, limit)
                      .map((entry) => ({ data: () => entry })),
                  };
                },
              }),
            }),
          }),
        };
      },
    }),
    runTransaction: (apply) =>
      apply({
        get: ({ entries, account, room }) =>
          !entries
            ? { exists: true, data: () => ({ room }) }
            : Promise.resolve({
                exists: entries.has(account),
                data: () => entries.get(account),
              }),
        set: ({ entries, account }, score) => entries.set(account, score),
      }),
  };
}

module.exports = { scoreStore };
