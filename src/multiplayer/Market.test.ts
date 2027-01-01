import { GAME_TO_REAL_YEARS, TICKS_PER_HOUR } from "../Constants";
import { clearPeerMarket } from "./Market";
import type { PeerPlan } from "../Types";
import type { Edge } from "./Types";
const plan = (offerW: number, shortageW: number): PeerPlan => ({
  offerW,
  shortageW,
  pricePerMWh: 80,
  temperatureC: 20,
  solarIrradianceWM2: 0,
  emissionsAt: () => 400,
});
const edge = (a: string, b: string, capacityW = 1e9): Edge => ({
  id: a + b,
  a,
  b,
  capacityW,
  flowW: 0,
  ratingW: capacityW,
  annualOperatingCost: 0,
});

test("storage charging cannot take a constrained seller's power from customers", () => {
  const storage = { ...plan(0, 0), storageChargeW: 100 };
  const result = clearPeerMarket(
    ["seller", "customer", "storage"],
    [plan(100, 0), plan(0, 100), storage],
    [edge("seller", "customer", 100), edge("seller", "storage", 100)],
  );
  expect(result[1].importedW).toBeCloseTo(100, 2);
  expect(result[2].storageImportedW).toBeCloseTo(0, 2);
});

test("charging reroutes customer paths without reducing delivered customer power", () => {
  const result = clearPeerMarket(
    ["A", "B", "C", "D"],
    [
      plan(100, 0),
      plan(100, 0),
      plan(0, 100),
      { ...plan(0, 0), storageChargeW: 100 },
    ],
    [edge("A", "C", 100), edge("B", "C", 100), edge("A", "D", 100)],
  );
  expect(result[2].importedW).toBeCloseTo(100, 2);
  expect(result[2].storageImportedW).toBeCloseTo(0, 2);
  expect(result[3].storageImportedW).toBeCloseTo(100, 2);
  expect(result[0].exportedW + result[1].exportedW).toBeCloseTo(200, 2);
});

test("fractional rerouting never classifies a customer-only purchase as storage", () => {
  const customerW = 428571.4285714286;
  const chargeW = 153846.15384615384;
  const result = clearPeerMarket(
    ["A", "B", "C", "D"],
    [
      plan(customerW, 0),
      plan(chargeW, 0),
      plan(0, customerW),
      { ...plan(0, 0), storageChargeW: chargeW },
    ],
    [edge("A", "C"), edge("B", "C"), edge("A", "D")],
  );
  expect(result[2].importedW).toBeCloseTo(customerW, 5);
  expect(result[2].storageImportedW).toBe(0);
  expect(result[3].storageImportedW).toBeLessThanOrEqual(chargeW);
  expect(result[3].storageImportedW).toBeCloseTo(chargeW, 5);
});
test("one seller shares finite generation by shortage fraction and redistributes a full line", () => {
  const ids = ["a", "b", "c", "d"],
    plans = [plan(120e6, 0), plan(0, 60e6), plan(0, 90e6), plan(0, 150e6)];
  const edges = [edge("a", "b"), edge("a", "c"), edge("a", "d")];
  let settled = clearPeerMarket(ids, plans, edges);
  [24, 36, 60].forEach((mw, i) =>
    expect(settled[i + 1].importedW / 1e6).toBeCloseTo(mw, 4),
  );
  edges[2].capacityW = 50e6;
  settled = clearPeerMarket(ids, plans, edges);
  [28, 42, 50].forEach((mw, i) =>
    expect(settled[i + 1].importedW / 1e6).toBeCloseTo(mw, 4),
  );
});
test("residual paths reroute assignments so constrained buyers do not strand supply", () => {
  const ids = ["a", "b", "c", "d"];
  const settled = clearPeerMarket(
    ids,
    [plan(100, 0), plan(100, 0), plan(0, 100), plan(0, 100)],
    [edge("a", "c", 100), edge("a", "d", 100), edge("b", "c", 100)],
  );
  expect(settled[2].importedW).toBeCloseTo(100, 1);
  expect(settled[3].importedW).toBeCloseTo(100, 1);
});
test("a disconnected buyer does not prevent the rest being supplied; weather is shared", () => {
  const links = [edge("a", "b", 100), edge("a", "c", 0)];
  const settled = clearPeerMarket(
    ["a", "b", "c"],
    [{ ...plan(150, 0), temperatureC: 50 }, plan(0, 100), plan(0, 100)],
    links,
  );
  expect(settled[1].importedW).toBeCloseTo(90, 1);
  expect(settled[2].importedW).toBe(0);
  expect(links[0].ratingW).toBe(90);
});
test("an importing grid cannot relay or double-sell power; carbon follows the real supplier", () => {
  const settled = clearPeerMarket(
    ["a", "b", "c"],
    [{ ...plan(100, 0), emissionsAt: () => 321 }, plan(100, 50), plan(0, 100)],
    [edge("a", "b", 100), edge("b", "c", 100)],
  );
  expect(settled[1].exportedW).toBe(0);
  expect(settled[1].importEmissionsKgPerMWh).toBe(321);
  expect(settled[2].importedW).toBe(0);
});

test("seasonal deliveries precede spot, respect ratings and pay only for delivered energy", () => {
  const line = edge("A", "B", 30e6);
  line.season = {
    id: 1,
    seller: "a",
    proposer: "b",
    mw: 30,
    start: 10,
    end: 13,
    usd: 65,
    accepted: true,
    promisedMWh: 0,
    deliveredMWh: 0,
  };
  const plans = [
    { ...plan(30e6, 0), temperatureC: 50 },
    plan(0, 30e6),
    plan(0, 30e6),
  ];
  const clear = (month: number) =>
    clearPeerMarket(["A", "B", "C"], plans, [line, edge("A", "C")], month);
  clear(9);
  expect(line.season.promisedMWh).toBe(0);
  const [seller, buyer, other] = clear(12);
  expect(buyer.importedW).toBeCloseTo(27e6, 1);
  expect(other.importedW).toBeCloseTo(3e6, 1);
  expect(buyer.contractAdjustment).toBe(-15 * 27e6);
  expect(seller.contractAdjustment).toBe(buyer.contractAdjustment);
  expect(line.season.deliveredMWh / line.season.promisedMWh).toBeCloseTo(0.9);
  line.disabled = true;
  clear(13);
  expect(line.season.deliveredMWh / line.season.promisedMWh).toBeCloseTo(0.45);
  const total = line.season.promisedMWh;
  clear(14);
  expect(line.season.promisedMWh).toBe(total);
});

test("a costly running plant serves the contract but cannot sell the rest at spot", () => {
  const line = edge("A", "B");
  line.season = {
    id: 1,
    seller: "a",
    proposer: "b",
    mw: 10,
    start: 0,
    end: 1,
    usd: 120,
    accepted: true,
    promisedMWh: 0,
    deliveredMWh: 0,
  };
  const [seller, buyer] = clearPeerMarket(
    ["A", "B"],
    [{ ...plan(0, 0), contractOfferW: 20e6 }, plan(0, 20e6)],
    [line],
  );
  expect(seller.exportedW).toBe(10e6);
  expect(buyer.importedW).toBe(10e6);
});

test.each([
  [30, 10, 20],
  [10, 10, 0],
  [0, 0, 0],
  [50, 0, 30],
])(
  "seasonal demand %i MW with %i MW available penalizes only %i MW",
  (need, supply, missing) => {
    const line = edge("A", "B");
    line.season = {
      id: 1,
      seller: "a",
      proposer: "b",
      mw: 30,
      start: 0,
      end: 1,
      usd: 95,
      accepted: true,
      promisedMWh: 0,
      deliveredMWh: 0,
    };
    const [seller, buyer] = clearPeerMarket(
      ["A", "B", "C"],
      [plan(supply * 1e6, 0), plan(0, need * 1e6), plan(60e6, 0)],
      [line, edge("C", "B")],
    );
    const hours = GAME_TO_REAL_YEARS / TICKS_PER_HOUR;
    expect(seller.penaltyPaid ?? 0).toBeCloseTo(190 * missing * hours);
    expect(buyer.penaltyReceived ?? 0).toBeCloseTo(190 * missing * hours);
    expect(line.season.promisedMWh).toBeCloseTo(Math.min(need, 30) * hours);
    expect(buyer.importedW).toBeCloseTo(need * 1e6, 1);
  },
);

test("overlapping contracts cannot pay twice for the same shortage or collect from retired grids", () => {
  const links = ["A", "B"].map((name, i) => ({
    ...edge(name, "C"),
    season: {
      id: i + 1,
      seller: "a" as const,
      proposer: "b" as const,
      mw: 30,
      usd: 95,
      start: 0,
      end: 1,
      accepted: true,
      promisedMWh: 0,
      deliveredMWh: 0,
    },
  }));
  const clear = (retired: boolean) =>
    clearPeerMarket(
      ["A", "B", "C"],
      [{ ...plan(0, 0), retired }, plan(0, 0), plan(0, 30e6)],
      links,
    );
  const [first, second, buyer] = clear(false);
  expect(first.penaltyPaid).toBeGreaterThan(0);
  expect(second.penaltyPaid).toBeUndefined();
  expect(buyer.penaltyReceived).toBe(first.penaltyPaid);
  const [gone, active] = clear(true);
  expect(gone.penaltyPaid).toBeUndefined();
  expect(active.penaltyPaid).toBe(first.penaltyPaid);
});
