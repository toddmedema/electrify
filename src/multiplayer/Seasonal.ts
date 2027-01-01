import { peerCorridorId } from "../data/Multiplayer";
import { GAME_TO_REAL_YEARS } from "../Constants";
import { MINUTES_PER_MONTH } from "../helpers/DateTime";
import { legacyMonthOffset } from "../helpers/LegacyCampaign";
import { tradeSeasons } from "../helpers/TradeSeasons";
import type { Edge, World } from "./Types";

export interface Season {
  id: number;
  proposer: "a" | "b";
  seller: "a" | "b";
  mw: number;
  usd: number;
  /** Inclusive month offsets from January of the opening year. */
  start: number;
  end: number;
  accepted: boolean;
  /** Buyer demand assigned to this contract, capped at the agreed MW each tick. */
  promisedMWh: number;
  deliveredMWh: number;
}

function termsValid(s: Season, capacityW: number) {
  return (
    [s.mw, s.usd, s.start, s.end].every(Number.isSafeInteger) &&
    s.mw > 0 &&
    s.mw * 1e6 <= capacityW &&
    s.usd > 0 &&
    s.usd <= 10000 &&
    s.start >= 0 &&
    s.end >= s.start &&
    s.end < s.start + 3 &&
    (s.seller === "a" || s.seller === "b")
  );
}

export function validSeason(edge: Edge, world: World) {
  const s = edge.season;
  if (s === undefined) return true;
  if (
    !s ||
    !termsValid(s, edge.capacityW) ||
    (world.spec.territorialVersion !== undefined && !edge.crossing)
  )
    return false;
  const grids = world.grids.filter(
    (g) => g.multiplayer!.seat === edge.a || g.multiplayer!.seat === edge.b,
  );
  if (grids.length !== 2) return false;
  const elapsed = Math.min(...grids.map((g) => g.date.minute));
  const minutes = Math.max(
    0,
    Math.min(elapsed, (s.end + 1) * MINUTES_PER_MONTH) -
      s.start * MINUTES_PER_MONTH,
  );
  const earliest = Math.min(s.start, Math.floor(elapsed / MINUTES_PER_MONTH));
  return (
    s.start >= legacyMonthOffset(grids[0]) &&
    tradeSeasons(grids[0], earliest).some(
      (w) => w.start === s.start && w.end === s.end,
    ) &&
    Number.isSafeInteger(s.id) &&
    s.id > 0 &&
    s.id <= world.revision &&
    (s.proposer === "a" || s.proposer === "b") &&
    typeof s.accepted === "boolean" &&
    Number.isFinite(s.promisedMWh) &&
    s.promisedMWh >= 0 &&
    s.promisedMWh <=
      (s.mw * minutes * GAME_TO_REAL_YEARS) / 60 + (minutes ? 0.01 : 0) &&
    Number.isFinite(s.deliveredMWh) &&
    s.deliveredMWh >= 0 &&
    s.deliveredMWh <= s.promisedMWh &&
    (s.accepted || s.promisedMWh === 0)
  );
}

export type SeasonRequest = { edgeId: string } & (
  | {
      action: "offer";
      seller: Season["seller"];
      mw: number;
      usd: number;
      start: number;
      end: number;
    }
  | { action: "accept" | "decline" | "withdraw"; id: number }
);

export function negotiate(
  world: World,
  sender: string,
  request: SeasonRequest,
) {
  const edge = world.edges.find((e) => e.id === request?.edgeId);
  if (!edge || (edge.a !== sender && edge.b !== sender))
    return "Choose a neighboring company.";
  const side = edge.a === sender ? "a" : "b";
  const current = edge.season;
  const grids = world.grids.filter((g) =>
    [edge.a, edge.b].includes(g.multiplayer!.seat),
  );
  const month = grids[0].date.monthsElapsed;
  if (request.action === "offer" || request.action === "accept") {
    if (
      grids.some(
        (g) =>
          g.multiplayer!.ending ||
          !g.transmission?.lines.some(
            (l) =>
              l.corridorId === peerCorridorId(edge.id) &&
              !l.paused &&
              l.yearsToBuildLeft <= 0 &&
              l.minuteCreated <= g.date.minute &&
              l.capacityW > 0,
          ),
      )
    )
      return "Both companies need an open connection.";
  }
  if (request.action === "offer") {
    if (current && current.end >= month)
      return "Review the existing agreement first.";
    const { seller, mw, usd, start, end } = request;
    const season: Season = {
      id: world.revision,
      proposer: side,
      seller,
      mw,
      usd,
      start,
      end,
      accepted: false,
      promisedMWh: 0,
      deliveredMWh: 0,
    };
    if (
      !termsValid(season, edge.capacityW) ||
      !tradeSeasons(grids[0]).some(
        (window) => window.start === start && window.end === end,
      )
    )
      return "Check the months, price and line capacity.";
    edge.season = season;
    return;
  }
  if (
    !current ||
    current.id !== request.id ||
    current.accepted ||
    current.end < month
  )
    return "This offer is no longer available.";
  if (request.action === "withdraw" && current.proposer === side)
    delete edge.season;
  else if (request.action === "decline" && current.proposer !== side)
    delete edge.season;
  else if (request.action === "accept" && current.proposer !== side) {
    current.id = world.revision;
    current.start = Math.max(current.start, month);
    current.accepted = true;
  } else return "Only the other company can respond.";
}
