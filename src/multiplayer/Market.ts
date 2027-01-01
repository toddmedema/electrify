import {
  PEER_CORRIDOR_DERATE,
  SEASONAL_PENALTY_MULTIPLIER,
} from "../data/Multiplayer";
import { transmissionRatingFactor } from "../helpers/Transmission";
import { GAME_TO_REAL_YEARS, TICKS_PER_HOUR } from "../Constants";
import type { PeerPlan, PeerSettlement, TransmissionStateType } from "../Types";
import type { Edge } from "./Types";

const EPS = 0.001;
interface Arc {
  to: number;
  reverse: number;
  left: number;
  initial: number;
}
function network(size: number) {
  const graph: Arc[][] = Array.from({ length: size }, () => []);
  const add = (from: number, to: number, capacity: number) => {
    const arc = {
      to,
      reverse: graph[to].length,
      left: capacity,
      initial: capacity,
    };
    graph[from].push(arc);
    graph[to].push({
      to: from,
      reverse: graph[from].length - 1,
      left: 0,
      initial: 0,
    });
    return arc;
  };
  const flow = (source: number, sink: number) => {
    let total = 0;
    for (;;) {
      const seen = new Set<number>();
      const visit = (node: number, available: number): number => {
        if (node === sink) return available;
        seen.add(node);
        for (const arc of graph[node]) {
          if (arc.left <= EPS || seen.has(arc.to)) continue;
          const sent = visit(arc.to, Math.min(available, arc.left));
          if (sent > EPS) {
            arc.left -= sent;
            graph[arc.to][arc.reverse].left += sent;
            return sent;
          }
        }
        return 0;
      };
      const sent = visit(source, Number.MAX_SAFE_INTEGER);
      if (sent <= EPS) return total;
      total += sent;
    }
  };
  return { add, flow };
}

/** Maximum delivered energy, then lexicographic max-min shortage coverage.
 * Lower-bounded circulation preserves the maximum while testing fair allocations;
 * residual paths can reroute an earlier assignment instead of stranding supply.
 */
export function clearPeerMarket(
  ids: string[],
  plans: PeerPlan[],
  edges: Edge[],
  month = 0,
  rules: (TransmissionStateType | undefined)[] = [],
): PeerSettlement[] {
  const remaining = plans.map((p) => ({ ...p }));
  const reserved = edges.map(() => 0);
  // Earlier signatures get first call on supply, before discretionary trades.
  const contracts = edges
    .flatMap((edge, i) => {
      const s = edge.season;
      return s?.accepted && month >= s.start && month <= s.end
        ? [{ edge, i, s }]
        : [];
    })
    .sort((a, b) => a.s.id - b.s.id);
  const hours = GAME_TO_REAL_YEARS / TICKS_PER_HOUR;
  // Assign each MW of need once, even if several contracts miss. Spot can
  // still cover all physical shortages after those obligations settle.
  const unassigned = plans.map((p) => p.shortageW);
  const penalties = edges.map(() => 0);
  for (const { edge, i, s } of contracts) {
    const seller = remaining[ids.indexOf(edge[s.seller])];
    const buyerIndex = ids.indexOf(s.seller === "a" ? edge.b : edge.a);
    const buyer = remaining[buyerIndex];
    if (seller.retired || buyer.retired) continue;
    const required = Math.min(s.mw * 1e6, unassigned[buyerIndex]);
    unassigned[buyerIndex] -= required;
    const available = seller.contractOfferW ?? seller.offerW;
    const watts =
      seller.shortageW > 0
        ? 0
        : Math.min(required, available, rating(edge, seller, buyer));
    if (watts > 0) seller.storageChargeW = 0;
    seller.contractOfferW = available - watts;
    seller.offerW = Math.max(0, seller.offerW - watts);
    buyer.shortageW -= watts;
    reserved[i] = s.seller === "a" ? watts : -watts;
    penalties[i] =
      ((required - watts) / 1e6) * hours * s.usd * SEASONAL_PENALTY_MULTIPLIER;
    s.promisedMWh += (required / 1e6) * hours;
    s.deliveredMWh += (watts / 1e6) * hours;
  }
  remaining.forEach((plan, i) => {
    if (rules[i]?.sellingRule === "NONE") plan.offerW = 0;
    if (rules[i]?.buyingRule === "NONE")
      plan.shortageW = plan.storageChargeW = 0;
  });
  const settlements = clearSpot(ids, remaining, edges, reserved);
  for (const { edge, i, s } of contracts) {
    const seller = ids.indexOf(edge[s.seller]);
    const buyer = ids.indexOf(s.seller === "a" ? edge.b : edge.a);
    if (penalties[i]) {
      settlements[seller].penaltyPaid =
        (settlements[seller].penaltyPaid ?? 0) + penalties[i];
      settlements[buyer].penaltyReceived =
        (settlements[buyer].penaltyReceived ?? 0) + penalties[i];
    }
    const watts = Math.abs(reserved[i]);
    edge.flowW += reserved[i];
    settlements[seller].exportedW += watts;
    settlements[seller].contractExportedW =
      (settlements[seller].contractExportedW ?? 0) + watts;
    settlements[buyer].importedW += watts;
    for (const j of [seller, buyer]) {
      settlements[j].contractAdjustment =
        (settlements[j].contractAdjustment ?? 0) +
        watts * (s.usd - plans[j].pricePerMWh);
    }
  }
  edges.forEach((edge) => {
    const a = ids.indexOf(edge.a),
      b = ids.indexOf(edge.b);
    const seller = edge.flowW >= 0 ? a : b,
      buyer = seller === a ? b : a;
    const { exportedW, contractExportedW } = settlements[seller];
    const intensity = plans[seller].emissionsAt(exportedW, contractExportedW);
    settlements[buyer].importEmissionsKgPerMWh +=
      Math.abs(edge.flowW) * intensity;
  });
  settlements.forEach((s) => {
    if (s.importedW > 0) s.importEmissionsKgPerMWh /= s.importedW;
  });
  return settlements;
}

function rating(edge: Edge, a: PeerPlan, b: PeerPlan) {
  return edge.disabled
    ? 0
    : edge.capacityW *
        Math.min(
          transmissionRatingFactor(PEER_CORRIDOR_DERATE, a),
          transmissionRatingFactor(PEER_CORRIDOR_DERATE, b),
        );
}

function clearSpot(
  ids: string[],
  plans: PeerPlan[],
  edges: Edge[],
  reserved: number[],
) {
  const customerPlans = plans.map((plan) => ({
    ...plan,
    offerW: (plan.storageChargeW || 0) > EPS ? 0 : plan.offerW,
  }));
  const customers = clearFairPeerMarket(ids, customerPlans, edges, reserved);
  if (!plans.some((plan) => (plan.storageChargeW || 0) > EPS)) return customers;
  const protectedImports = customers.map((settlement) => settlement.importedW);
  const chargingPlans = customerPlans.map((plan, i) => ({
    ...plan,
    shortageW:
      customers[i].exportedW === 0 &&
      protectedImports[i] + EPS >= plan.shortageW
        ? Math.max(0, plan.storageChargeW || 0)
        : 0,
  }));
  // Lock delivered customer quantities, not routes: the circulation can move A→C to B→C
  // while using A's newly freed link for charging, without taking any customer's power away.
  const settled = clearFairPeerMarket(
    ids,
    chargingPlans,
    edges,
    reserved,
    protectedImports,
  );
  settled.forEach((settlement, i) => {
    settlement.storageImportedW = Math.min(
      chargingPlans[i].shortageW,
      Math.max(0, settlement.importedW - protectedImports[i]),
    );
  });
  return settled;
}

function clearFairPeerMarket(
  ids: string[],
  plans: PeerPlan[],
  edges: Edge[],
  reserved: number[],
  protectedImports: number[] = ids.map(() => 0),
): PeerSettlement[] {
  const n = ids.length;
  const source = n * 2,
    sink = source + 1,
    superSource = sink + 1,
    superSink = superSource + 1;
  const offers = plans.map((p, i) =>
    p.shortageW > EPS || protectedImports[i] > EPS ? 0 : Math.max(0, p.offerW),
  );
  const demands = plans.map((p) => Math.max(0, p.shortageW));
  const ratings = edges.map((edge, i) => {
    edge.ratingW = rating(
      edge,
      plans[ids.indexOf(edge.a)],
      plans[ids.indexOf(edge.b)],
    );
    return edge.ratingW - Math.abs(reserved[i]);
  });
  const create = (
    minimum: number[],
    exact: Map<number, number>,
    total?: number,
    ignoreProtected = false,
  ) => {
    const net = network(superSink + 1);
    const balance = Array(superSink + 1).fill(0) as number[];
    const bounded = (
      from: number,
      to: number,
      lower: number,
      upper: number,
    ) => {
      const arc = net.add(from, to, Math.max(0, upper - lower));
      balance[from] -= lower;
      balance[to] += lower;
      return { arc, lower };
    };
    const buyers = [];
    for (let i = 0; i < n; i++) {
      bounded(source, i, 0, offers[i]);
      buyers.push(
        bounded(
          i + n,
          sink,
          (ignoreProtected ? 0 : protectedImports[i]) +
            (exact.get(i) ?? minimum[i]),
          protectedImports[i] + (exact.get(i) ?? demands[i]),
        ),
      );
    }
    const links = edges.map((edge, index) => {
      const a = ids.indexOf(edge.a),
        b = ids.indexOf(edge.b);
      return [
        bounded(a, b + n, 0, ratings[index]),
        bounded(b, a + n, 0, ratings[index]),
      ];
    });
    if (total === undefined)
      return { total: net.flow(source, sink), links, buyers };
    bounded(sink, source, total, total);
    let required = 0;
    balance.forEach((value, node) => {
      if (value > EPS) {
        net.add(superSource, node, value);
        required += value;
      } else if (value < -EPS) net.add(node, superSink, -value);
    });
    return {
      total:
        net.flow(superSource, superSink) >= required - EPS * 4 ? total : -1,
      links,
      buyers,
    };
  };
  const zeros = Array(n).fill(0) as number[];
  const total = create(zeros, new Map(), undefined, true).total;
  const fixed = new Map<number, number>();
  let minimum = [...zeros];
  for (
    let pass = 0;
    pass < n && fixed.size < demands.filter((d) => d > EPS).length;
    pass++
  ) {
    let low = 0,
      high = 1;
    for (let iteration = 0; iteration < 40; iteration++) {
      const fraction = (low + high) / 2;
      const target = demands.map((d, i) => fixed.get(i) ?? d * fraction);
      if (create(target, fixed, total).total >= 0) low = fraction;
      else high = fraction;
    }
    minimum = demands.map(
      (d, i) => fixed.get(i) ?? Math.max(0, d * low - EPS * 8),
    );
    const witness = create(minimum, fixed, total);
    let froze = false;
    for (let i = 0; i < n; i++) {
      if (demands[i] <= EPS || fixed.has(i)) continue;
      const trial = [...minimum];
      trial[i] += Math.max(0.1, demands[i] * 1e-6);
      if (trial[i] > demands[i] || create(trial, fixed, total).total < 0) {
        const { arc, lower } = witness.buyers[i];
        fixed.set(
          i,
          Math.max(0, arc.initial - arc.left + lower - protectedImports[i]),
        );
        froze = true;
      }
    }
    if (!froze) break;
  }
  // The fair allocation is checked within floating-point tolerances. If those ever reject the
  // final assignment, deliver the plain maximum flow: it still respects every offer, shortage
  // and line rating, and a fairness rounding miss must not stop the whole match.
  const fair = create(minimum, fixed, total);
  const result = fair.total >= 0 ? fair : create(zeros, new Map(), total);
  const settlements: PeerSettlement[] = ids.map(() => ({
    importedW: 0,
    exportedW: 0,
    importEmissionsKgPerMWh: 0,
  }));
  const amounts = result.links.map((pair) =>
    pair.map(({ arc, lower }) => Math.max(0, arc.initial - arc.left + lower)),
  );
  edges.forEach((edge, index) => {
    const a = ids.indexOf(edge.a),
      b = ids.indexOf(edge.b);

    edge.flowW = amounts[index][0] - amounts[index][1];
    const seller = edge.flowW >= 0 ? a : b,
      buyer = seller === a ? b : a;
    const watts = Math.abs(edge.flowW);
    settlements[seller].exportedW += watts;
    settlements[buyer].importedW += watts;
  });
  return settlements;
}
