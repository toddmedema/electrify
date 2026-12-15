const { requireValue } = require("./crossplay-errors.cjs");
const { keys, text } = require("./crossplay-identity.cjs");

const LIMIT = 10;
const DIFFICULTIES = ["Intern", "Employee", "Manager", "VP", "CEO"];

function boardId(body) {
  const { locationId, difficulty, playerCount } = body;
  requireValue(
    typeof locationId === "string" &&
      /^[A-Za-z0-9_-]{1,32}$/.test(locationId) &&
      DIFFICULTIES.includes(difficulty) &&
      [2, 3, 4].includes(playerCount),
  );
  return `${locationId}:${difficulty}:${playerCount}`;
}

/** Co-op scores, like solo scores, are reported by the game client. Each online
 * host can improve their best team score once per board, regardless of retries. */
function createCoopScores(db) {
  return async (operation, actor, body) => {
    if (operation === "scores/read") {
      keys(body, "locationId", "difficulty", "playerCount");
      const scores = db
        .collection("coopScoreBoardsV1")
        .doc(boardId(body))
        .collection("scores");
      const top = await scores.orderBy("score", "desc").limit(LIMIT).get();
      return top.docs.map((doc) => {
        const { score, companies } = doc.data();
        return { score, companies };
      });
    }
    requireValue(operation === "scores/submit", 404, "not_found");
    keys(body, "locationId", "difficulty", "playerCount", "score", "companies");
    const id = boardId(body);
    const { score, companies } = body;
    requireValue(
      Number.isSafeInteger(score) &&
        Array.isArray(companies) &&
        companies.length === body.playerCount &&
        companies.every((name) => text(name, 80) && name.trim()),
    );
    const entry = db
      .collection("coopScoreBoardsV1")
      .doc(id)
      .collection("scores")
      .doc(actor.account);
    await db.runTransaction(async (transaction) => {
      const previous = await transaction.get(entry);
      if (!previous.exists || score > previous.data().score)
        transaction.set(entry, { score, companies });
    });
    return {};
  };
}

module.exports = { createCoopScores };
