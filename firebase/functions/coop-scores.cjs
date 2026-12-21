const { requireValue } = require("./crossplay-errors.cjs");
const { keys, text } = require("./crossplay-identity.cjs");

const dimensions = [
  "mode",
  "locationId",
  "difficulty",
  "playerCount",
  "ownership",
  "durationMonths",
];
const LIMIT = 10;
const DIFFICULTIES = ["Intern", "Employee", "Manager", "VP", "CEO"];

function boardId(body) {
  const {
    mode,
    locationId,
    difficulty,
    playerCount,
    ownership,
    durationMonths,
  } = body;
  requireValue(
    mode === "standard" &&
      typeof locationId === "string" &&
      /^[A-Za-z0-9_-]{1,32}$/.test(locationId) &&
      DIFFICULTIES.includes(difficulty) &&
      ownership === "Investor" &&
      durationMonths === 240 &&
      [2, 3, 4].includes(playerCount),
  );
  return `${locationId}:${difficulty}:${playerCount}:${ownership}:${durationMonths}`;
}

/** A confirmed host checkpoint supplies the score. A retry cannot add a second row. */
function createCoopScores(db) {
  return async (operation, actor, body) => {
    requireValue(body?.mode === "standard", 409, "unranked_coop");
    if (operation === "scores/read") {
      keys(body, ...dimensions);
      const scores = db
        .collection("coopStandardScoreBoardsV1")
        .doc(boardId(body))
        .collection("scores");
      const top = await scores.orderBy("score", "desc").limit(LIMIT).get();
      return top.docs.map((doc) => {
        const { score, companies } = doc.data();
        return { score, companies };
      });
    }
    requireValue(operation === "scores/submit", 404, "not_found");
    keys(body, ...dimensions, "roomId", "matchId", "score", "companies");
    const id = boardId(body);
    const { score, companies } = body;
    requireValue(
      typeof body.roomId === "string" &&
        /^[A-Za-z0-9_-]{1,128}$/.test(body.roomId) &&
        text(body.matchId, 128) &&
        Number.isSafeInteger(score) &&
        Array.isArray(companies) &&
        companies.length === body.playerCount &&
        companies.every((name) => text(name, 80) && name.trim()),
    );
    const entry = db
      .collection("coopStandardScoreBoardsV1")
      .doc(id)
      .collection("scores")
      .doc(actor.account);
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(
        db.collection("coopRooms").doc(body.roomId),
      );
      const room = snapshot.data()?.room;
      const host = room?.members.find((member) => member.id === room.hostId);
      requireValue(
        host?.active &&
          host.account === actor.account &&
          host.binding === actor.binding,
        403,
        "forbidden",
      );
      const head = room.head;
      const result = head?.ranking;
      const now = Date.now();
      requireValue(
        room.locked &&
          room.leaseUntil > now &&
          room.expiresAt > now &&
          result?.mode === "standard" &&
          head.epoch === room.epoch &&
          head.matchId === body.matchId &&
          boardId(result) === id &&
          score === result.score &&
          companies.every((company, i) => company === result.companies[i]),
        409,
        "unconfirmed_score",
      );
      const previous = await transaction.get(entry);
      if (!previous.exists || score > previous.data().score)
        transaction.set(entry, {
          score: result.score,
          companies: result.companies,
        });
    });
    return {};
  };
}

module.exports = { createCoopScores };
