import { projectReview, projectSiteQuote } from "../helpers/ProjectBuild";
import { regionalMapViews } from "../helpers/RegionalMap";
import * as Economy from "../data/Economy";
import { loanBalanceAfterTicks } from "../helpers/Financials";
import { TICKS_PER_MONTH, TICK_MINUTES } from "../Constants";
import { GENERATORS } from "../data/Facilities";
import { runMonths } from "./SimulationTestHelpers";
import cloneDeep from "lodash.clonedeep";
import { serializeCommitmentMetadata } from "../helpers/Commitment";
import { borderingGame } from "./AcquisitionFixtures";
import { ACROSS_THE_VALLEY_MARKET } from "../data/UtilityExpansion";
import reducer, {
  generateForecastTimeline,
  tickState,
  sellFacility,
  retrofitFacility,
  buildFacility,
  delta,
} from "../reducers/Game";
import { acquireUtility } from "../reducers/GameActions";
import { validUtilityExpansion } from "../helpers/ExpansionValidation";
import { acquisitionQuote } from "../helpers/Expansion";
import { currentTick } from "../helpers/GameSelectors";
import { parseSave, serializeSave } from "../SaveGame";
import type { GameType, UtilityTargetId } from "../Types";
import { copyOfficialGame } from "./OfficialScenarioExecutionFixtures";
import {
  gameObjectiveResults,
  recordGameObjectiveMonth,
  runFailure,
} from "../helpers/ObjectiveRules";
import {
  EMPTY_HISTORY,
  getDateFromMinute,
  MINUTES_PER_MONTH,
} from "../helpers/DateTime";
import { SCENARIOS } from "../data/Scenarios";
import { getMissionStatus } from "../helpers/MissionStatus";

/** Company land borders every competitor, so any of them can be bought. */
function ready(targetId: UtilityTargetId): GameType {
  const game = borderingGame(
    ACROSS_THE_VALLEY_MARKET.competitors.map(({ id }) => id),
    { cash: 1e9 },
  );
  expect(acquisitionQuote(game, targetId)).toBeDefined();
  expect(game.transmission!.lines.map((line) => line.corridorId)).toEqual([
    "vt-champlain-regional",
  ]);
  return game;
}

function buy(game: GameType, targetId: UtilityTargetId): GameType {
  const quote = acquisitionQuote(game, targetId);
  expect(quote).toBeDefined();
  return copyOfficialGame(
    reducer(
      game,
      acquireUtility({ targetId, financed: true, quoteKey: quote!.quoteKey }),
    ),
  );
}
function roundtrip(game: GameType): GameType {
  expect(validUtilityExpansion(game)).toBe(true);
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  const saved = parseSave(raw);
  expect(saved).not.toBeNull();
  return saved!.game;
}

it.each<UtilityTargetId>(["valley-electric", "ridge-electric"])(
  "%s persists exact ownership, customers, debt and assets through save/resume",
  (targetId) => {
    let game = ready(targetId);
    expect(
      parseSave(JSON.parse(JSON.stringify(serializeSave(game)))),
    ).not.toBeNull();
    game = buy(game, targetId);
    expect(game.utilityExpansion!.networkAssets).toHaveLength(1);
    expect(game.utilityExpansion!.loans).toHaveLength(2);
    expect(roundtrip(game)).toEqual(JSON.parse(JSON.stringify(game)));
    const resumed = roundtrip(game);
    for (let i = 0; i < 8; i++) {
      tickState(game);
      tickState(resumed);
    }
    expect(
      JSON.stringify(serializeSave(resumed).game) ===
        JSON.stringify(serializeSave(game).game),
    ).toBe(true);
  },
);

it("rejects duplicate ownership and stale terms atomically through the owning action", () => {
  let game = ready("ridge-electric");
  const quote = acquisitionQuote(game, "ridge-electric")!;
  const action = acquireUtility({
    targetId: "ridge-electric",
    financed: true,
    quoteKey: quote.quoteKey,
  });
  game = copyOfficialGame(reducer(game, action));
  expect(reducer(game, action)).toBe(game);
  const before = ready("valley-electric");
  const stale = acquisitionQuote(before, "valley-electric")!;
  tickState(before);
  expect(
    reducer(
      before,
      acquireUtility({
        targetId: "valley-electric",
        financed: true,
        quoteKey: stale.quoteKey,
      }),
    ),
  ).toBe(before);
});

it("forecast clones cannot mutate live ownership, cash, debts, program equipment or event history", () => {
  const game = buy(ready("ridge-electric"), "ridge-electric");
  const before = JSON.stringify(game);
  const commitmentBefore = JSON.stringify(
    serializeCommitmentMetadata(game.timeline),
  );
  generateForecastTimeline(
    game,
    currentTick(game)!.cash,
    currentTick(game)!.customers,
    48,
  );
  expect(JSON.stringify(game)).toBe(before);
  expect(JSON.stringify(serializeCommitmentMetadata(game.timeline))).toBe(
    commitmentBefore,
  );
});

it("corporate loans survive plant sales and opening asset equity is not counted twice", () => {
  let game = buy(ready("ridge-electric"), "ridge-electric");
  const debts = cloneDeep(game.utilityExpansion!.loans);
  const asset = game.facilities.find((f) =>
    f.startingAssetId?.startsWith("scenario-116-ridge-"),
  )!;
  game = copyOfficialGame(reducer(game, sellFacility(asset.id)));
  expect(game.utilityExpansion!.loans).toEqual(debts);
  expect(
    game.utilityExpansion!.networkAssets.find(
      (a) => a.targetId === "ridge-electric",
    )!.initialValue,
  ).toBeGreaterThan(0);
});

it("rejects inconsistent or forged acquisition import ledgers", () => {
  const game = buy(ready("ridge-electric"), "ridge-electric");
  const mutations: ((g: GameType) => void)[] = [
    (g) => {
      g.utilityExpansion!.networkAssets.push(
        cloneDeep(g.utilityExpansion!.networkAssets[0]),
      );
    },
    (g) => {
      g.utilityExpansion!.loans.pop();
    },
    (g) => {
      g.utilityExpansion!.loans[0].loanAmountLeft = 0;
    },
    (g) => {
      g.utilityExpansion!.acquisitions[0].transferredCustomers *= 2;
    },
    (g) => {
      g.utilityExpansion!.networkAssets[0].initialValue += 1e6;
    },
    (g) => {
      g.utilityExpansion!.networkAssets[0].retentionLowWatermark = 2;
    },
    (g) => {
      g.utilityExpansion!.acquisitions.push(
        cloneDeep(g.utilityExpansion!.acquisitions[0]),
      );
    },
    (g) => {
      Object.assign(g, { operatingAreaId: "champlain" });
    },
    (g) => {
      Object.assign(g.facilities[0], { operatingAreaId: "ridge-electric" });
    },
    (g) => {
      Object.assign(currentTick(g)!, { areaTicks: {} });
    },
    (g) => {
      g.customerMarketSize += 100;
    },
    (g) => {
      currentTick(g)!.customers = g.customerMarketSize * 1e6;
    },
    (g) => {
      currentTick(g)!.entitlementImportCapacityW = 1e12;
    },
    (g) => {
      currentTick(g)!.entitlementImportedW = 1e12;
    },
    (g) => {
      g.facilities.find(
        (f) => f.startingAssetId === "scenario-116-ridge-gas-cc",
      )!.peakW *= 2;
    },
    (g) => {
      g.facilities.find(
        (f) => f.startingAssetId === "scenario-116-ridge-gas-cc",
      )!.buildCost *= 2;
    },
    (g) => {
      g.facilities.find(
        (f) => f.startingAssetId === "scenario-116-ridge-gas-cc",
      )!.minuteOperational! += 15;
    },
  ];
  for (const mutate of mutations) {
    const raw = JSON.parse(JSON.stringify(serializeSave(game)));
    mutate(raw.game);
    expect(parseSave(raw)).toBeNull();
  }
  expect(gameObjectiveResults(game).map((o) => o.id)).toEqual([
    "acquire-neighbor",
  ]);
});

it("acquisition preserves settled history and reforecasting cannot repay corporate loans again", () => {
  let game = ready("valley-electric");
  runMonths(game, 2);
  for (let i = 0; i < 4; i++) tickState(game);
  const history = cloneDeep(game.monthlyHistory);
  const settled = JSON.parse(
    JSON.stringify(
      game.timeline.filter((tick) => tick.minute < game.date.minute),
    ),
  );
  const settledCommitment = JSON.stringify(
    serializeCommitmentMetadata(
      game.timeline.filter((tick) => tick.minute < game.date.minute),
    ),
  );
  game = buy(game, "valley-electric");
  expect(game.monthlyHistory).toEqual(history);
  expect(
    JSON.parse(
      JSON.stringify(
        game.timeline.filter((tick) => tick.minute < game.date.minute),
      ),
    ),
  ).toEqual(settled);
  expect(
    JSON.stringify(
      serializeCommitmentMetadata(
        game.timeline.filter((tick) => tick.minute < game.date.minute),
      ),
    ),
  ).toBe(settledCommitment);
  const debts = cloneDeep(game.utilityExpansion!.loans);
  expect(debts.every((loan) => loan.loanAmountLeft === loan.principal)).toBe(
    true,
  );
  const now = currentTick(game)!;
  const accounts = cloneDeep(game.transmission!.agreementAccounts);
  generateForecastTimeline(game, now.cash, now.customers);
  game = copyOfficialGame(reducer(game, delta({ dollarsPerkWh: 0.11 })));
  const solar = GENERATORS(
    game,
    1e6,
    game.timeline.map((tick) => tick.windKph),
    game.timeline.map((tick) => tick.solarIrradianceWM2),
  ).find((facility) => facility.available && facility.name === "Solar")!;
  expect(solar).toBeDefined();
  game = copyOfficialGame(
    reducer(game, buildFacility({ facility: solar, financed: false })),
  );
  expect(game.utilityExpansion!.loans).toEqual(debts);
  expect(game.transmission!.agreementAccounts).toEqual(accounts);
  expect(roundtrip(game)).toEqual(JSON.parse(JSON.stringify(game)));
  expect(() => tickState(game)).not.toThrow();
});

it("month-boundary warmup cannot repeat corporate payments, cash transactions or stored-energy use", () => {
  const game = buy(ready("valley-electric"), "valley-electric");
  const purchaseMonth = game.date.monthsElapsed;
  for (let tick = 0; tick < TICKS_PER_MONTH - 1; tick++) tickState(game);
  const closingFrame = game.timeline.at(-1)!;
  tickState(game);
  expect(game.date.monthsElapsed).toBe(purchaseMonth + 1);
  expect(currentTick(game)!.cash).toBe(closingFrame.cash);
  for (const loan of game.utilityExpansion!.loans)
    expect(loan.loanAmountLeft).toBeCloseTo(
      loanBalanceAfterTicks(
        loan.principal,
        loan.loanMonthlyPayment,
        loan.interestRate,
        TICKS_PER_MONTH,
      ),
      2,
    );
  expect(
    game.facilities.reduce(
      (sum, facility) => sum + (facility.reservoirWh ?? 0),
      0,
    ),
  ).toBeCloseTo(closingFrame.hydroReservoirWh, 2);
  expect(roundtrip(game)).toEqual(JSON.parse(JSON.stringify(game)));
});

it("validates canonical acquired assets and network consideration before economic data loads", () => {
  let game = ready("ridge-electric");
  runMonths(game, 2);
  game = buy(game, "ridge-electric");
  const saved = JSON.parse(JSON.stringify(serializeSave(game)));
  expect(validUtilityExpansion(saved.game)).toBe(true);
  const unloaded = jest.spyOn(Economy, "hasEconomy").mockReturnValue(false);
  try {
    expect(validUtilityExpansion(saved.game)).toBe(true);
    expect(parseSave(saved)).not.toBeNull();
    for (const mutate of [
      (g: GameType) => {
        g.utilityExpansion!.networkAssets[0].initialValue += 1e6;
      },
      (g: GameType) => {
        g.facilities.find((facility) =>
          facility.startingAssetId?.startsWith("scenario-116-ridge-"),
        )!.peakW *= 2;
      },
      (g: GameType) => {
        g.facilities.find((facility) =>
          facility.startingAssetId?.startsWith("scenario-116-ridge-"),
        )!.buildCost *= 2;
      },
      (g: GameType) => {
        g.facilities.find((facility) =>
          facility.startingAssetId?.startsWith("scenario-116-ridge-"),
        )!.minuteOperational! += 15;
      },
      (g: GameType) => {
        const gas = g.facilities.find(
          (f) =>
            f.startingAssetId?.startsWith("scenario-116-ridge-") &&
            f.fuel === "Natural Gas",
        )!;
        gas.resilienceExtraBuildCost! += 1000;
      },
    ]) {
      const altered = JSON.parse(JSON.stringify(saved));
      mutate(altered.game);
      expect(parseSave(altered)).toBeNull();
    }
  } finally {
    unloaded.mockRestore();
  }
});

it("acknowledges ownership immediately without inventing completed-month history", () => {
  let game = ready("ridge-electric");
  const before = gameObjectiveResults(game);
  expect(
    before.find((result) => result.metric === "utilityOwnership")!.status,
  ).toBe("pending");
  const history = JSON.stringify(game.monthlyHistory);
  const completed = game.objectiveProgress!.completedMonths;
  game = buy(game, "ridge-electric");
  const after = gameObjectiveResults(game);
  expect(
    after.find((result) => result.metric === "utilityOwnership"),
  ).toMatchObject({ status: "inProgress", observed: 1, target: 3 });
  expect(after).toHaveLength(1);
  expect(getMissionStatus(game).headline!.id).toBe("acquire-neighbor");
  expect(JSON.stringify(game.monthlyHistory)).toBe(history);
  expect(game.objectiveProgress!.completedMonths).toBe(completed);
});

it("projected corporate debt advances only for future elapsed ticks, with real payments unchanged", () => {
  const game = buy(ready("valley-electric"), "valley-electric");
  const initial = cloneDeep(game.utilityExpansion!.loans);
  const now = currentTick(game)!;
  const balances: number[][] = [];
  generateForecastTimeline(
    game,
    now.cash,
    now.customers,
    3,
    TICK_MINUTES,
    (forecast) =>
      balances.push(
        forecast.utilityExpansion!.loans.map((loan) => loan.loanAmountLeft),
      ),
  );
  expect(balances).toHaveLength(3);
  expect(balances[0]).toEqual(initial.map((loan) => loan.loanAmountLeft));
  expect(game.utilityExpansion!.loans).toEqual(initial);
  for (let step = 1; step < balances.length; step++) {
    tickState(game);
    game.utilityExpansion!.loans.forEach((loan, index) => {
      expect(balances[step][index]).toBeCloseTo(loan.loanAmountLeft, 6);
      expect(loan.loanAmountLeft).toBeCloseTo(
        loanBalanceAfterTicks(
          initial[index].principal,
          initial[index].loanMonthlyPayment,
          initial[index].interestRate,
          step,
        ),
        2,
      );
    });
  }
});

it.each(["storyEffectsDisabled", "weatherHazardsDisabled"] as const)(
  "seller equipment preserves authored cold protection with buyer %s",
  (flag) => {
    const opening = copyOfficialGame(
      reducer(ready("ridge-electric"), delta({ [flag]: true })),
    );
    const game = buy(opening, "ridge-electric");
    const gas = game.facilities.find(
      (f) =>
        f.startingAssetId?.startsWith("scenario-116-ridge-") &&
        f.fuel === "Natural Gas",
    )!;
    expect(gas.resilience?.coldWeatherPackage).toBe(true);
    expect(gas.resilienceExtraBuildCost).toBe(147475);
    expect(roundtrip(game)).toEqual(JSON.parse(JSON.stringify(game)));
  },
);

function restoredAcquisitionDeadline() {
  const game = buy(
    buy(buy(ready("ridge-electric"), "ridge-electric"), "valley-electric"),
    "vergennes-electric",
  );
  game.date = getDateFromMinute(121 * MINUTES_PER_MONTH, game.startingYear);
  game.monthlyHistory = Array.from({ length: 121 }, (_, month) => ({
    ...EMPTY_HISTORY,
    year: game.startingYear + Math.floor(month / 12),
    month: (month % 12) + 1,
    customers: 1e6,
  })).reverse();
  game.objectiveProgress = undefined;
  return game;
}

it("restores acquisition deadline receipts during the month close fallback", () => {
  const game = restoredAcquisitionDeadline();
  recordGameObjectiveMonth(game, game.monthlyHistory[0]);
  expect(
    gameObjectiveResults(game).find(
      ({ metric }) => metric === "utilityOwnership",
    ),
  ).toMatchObject({ status: "completed", observed: 3 });
});

it("restores acquisition deadline receipts during the verdict fallback", () => {
  const game = restoredAcquisitionDeadline();
  const scenario = SCENARIOS.find(({ id }) => id === 116)!;
  expect(
    runFailure(
      game,
      scenario,
      game.monthlyHistory,
      { cash: 1e9, minute: game.date.minute },
      false,
    ),
  ).toBeUndefined();
});

it.each([true, false])(
  "reopens an inflated municipal purchase before CPI loads (financed %s)",
  (financed) => {
    const targetId = "middlebury-municipal-light";
    const opening = ready(targetId);
    runMonths(opening, 12);
    const quote = acquisitionQuote(opening, targetId)!;
    const bought = reducer(
      opening,
      acquireUtility({ targetId, financed, quoteKey: quote.quoteKey }),
    );
    const wire = JSON.parse(JSON.stringify(serializeSave(bought)));
    expect(wire.game.utilityExpansion.networkAssets).toHaveLength(1);
    const cold = jest.spyOn(Economy, "hasEconomy").mockReturnValue(false);
    try {
      expect(parseSave(wire)).not.toBeNull();
    } finally {
      cold.mockRestore();
    }
    expect(parseSave(wire)).not.toBeNull();
    const edited = cloneDeep(wire);
    expect(edited.game.utilityExpansion.loans).toHaveLength(financed ? 1 : 0);
    if (financed) edited.game.utilityExpansion.loans[0].principal += 1000;
    expect(parseSave(edited) === null).toBe(financed);
    wire.game.utilityExpansion.networkAssets[0].initialValue += 1000;
    expect(parseSave(wire)).toBeNull();
  },
);
it("resumes the converted Vergennes peaker with its original identity", () => {
  const game = buy(ready("vergennes-electric"), "vergennes-electric");
  const plant = game.facilities.find(
    (f) => f.startingAssetId === "scenario-116-vergennes-peaker",
  )!;
  const upgraded = copyOfficialGame(
    reducer(
      game,
      retrofitFacility({ facilityId: plant.id, upgrade: "combinedCycle" }),
    ),
  );
  runMonths(upgraded, 6);
  const converted = upgraded.facilities.find((f) => f.id === plant.id)!;
  expect(converted.gasCycle).toBe("combined");
  const resumed = roundtrip(upgraded);
  const asset = resumed.facilities.find((f) => f.id === plant.id)!;
  expect(asset.peakW).toBe(plant.peakW);
  asset.gasCycle = "simple";
  expect(validUtilityExpansion(resumed)).toBe(false);
  asset.gasCycle = "combined";
  asset.name = plant.name;
  expect(validUtilityExpansion(resumed)).toBe(false);
});
it("builds Solar on the wired parcel after selling Middlebury oil", () => {
  const game = buy(
    ready("middlebury-municipal-light"),
    "middlebury-municipal-light",
  );
  const plant = game.facilities.find(
    (f) => f.startingAssetId === "scenario-116-middlebury-oil",
  )!;
  const tileId = regionalMapViews(game).find(
    (v) => v.operatingFacility?.id === plant.id,
  )!.tile.id;
  const sold = reducer(game, sellFacility(plant.id));
  expect(
    regionalMapViews(sold).find((v) => v.tile.id === tileId),
  ).toMatchObject({ reserved: false, buildSite: true, developed: true });
  const site = projectSiteQuote(
    sold,
    { name: "Solar", fuel: "Sun", peakW: 1e6 },
    tileId,
  );
  if (!site.facility || !site.tile) throw new Error("No solar quote");
  const built = reducer(
    sold,
    buildFacility({
      facility: site.facility,
      financed: false,
      tileId,
      reviewKey: projectReview(sold, site, false).buildKey,
    }),
  );
  expect(
    roundtrip(built).facilities.find((f) => f.tileId === tileId)?.name,
  ).toBe("Solar");
});
