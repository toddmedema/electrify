import { DIFFICULTIES, PRICED_FUELS } from "./Constants";
import gameReducer, {
  buildTransmissionLine,
  delta,
  tickState,
} from "./reducers/Game";
import { isResumedGame, parseSave, serializeSave } from "./SaveGame";
import { createGame } from "./testing/Simulator";
import { GameType } from "./Types";
import {
  CUSTOM_SCENARIO_ID,
  DEFAULT_CUSTOM_SCENARIO,
  getTutorialStep,
} from "./data/Scenarios";

jest.mock("./AppVersion", () => ({ APP_VERSION: "26sept26-1507" }));

jest.setTimeout(60000);

// Rise of Renewables, entirely inside the recorded data so setup stays quick
const OPTIONS = { scenarioId: 101, seed: 31337 };

describe("SaveGame", () => {
  let game: GameType;

  beforeAll(() => {
    game = createGame(OPTIONS);
  });

  it("round trips a detached game without dropping serialized state", () => {
    const save = parseSave(JSON.parse(JSON.stringify(serializeSave(game))));
    expect(save).not.toBeNull();
    expect(save!.appVersion).toBe("26sept26-1507");
    expect(save!.game).not.toBe(game);
    expect(save!.game).toEqual(JSON.parse(JSON.stringify(game)));
  });

  it.each([
    [0, "generators.openBuild"],
    [1, "generators.orderPeaker"],
    [2, "generators.watchConstruction"],
    [3, "generators.watchConstruction"],
    [4, "generators.diversify"],
    [5, undefined],
  ] as const)(
    "restores Mission 2 progress from schema 43 step %i",
    (tutorialStep, id) => {
      const campaign = {
        ...createGame({ scenarioId: 1 }),
        tutorialCampaign: true as const,
        tutorialStep,
      };
      const restored = parseSave({
        ...serializeSave(campaign),
        schemaVersion: 43,
      });
      expect(restored).not.toBeNull();
      expect(getTutorialStep(restored!.game)?.id).toBe(id);
      expect(parseSave(serializeSave(restored!.game))?.game).toEqual(
        restored!.game,
      );
    },
  );

  it("round trips every current Storage lesson objective", () => {
    const campaign = {
      ...createGame({ scenarioId: 2 }),
      tutorialCampaign: true as const,
    };
    const steps = [
      "setEnergy",
      "orderBattery",
      "openFleet",
      "inspectCharge",
      "reorderCoal",
      "watchCharge",
      "prepareChallenge",
      "coverPeak",
    ];
    for (const [tutorialStep, id] of steps.entries()) {
      const save = parseSave(serializeSave({ ...campaign, tutorialStep }));
      expect(save?.game.tutorialStep).toBe(tutorialStep);
      expect(getTutorialStep(save!.game)).toMatchObject({
        id: `storage.${id}`,
      });
    }
  });

  it.each<[number, string[]]>([
    [
      38,
      [
        "setEnergy",
        "openFleet",
        "inspectCharge",
        "reorderCoal",
        "reorderCoal",
        "watchCharge",
        "prepareChallenge",
        "coverPeak",
      ],
    ],
    [
      39,
      [
        "setEnergy",
        "orderBattery",
        "openFleet",
        "inspectCharge",
        "reorderCoal",
        "reorderCoal",
        "watchCharge",
        "prepareChallenge",
        "coverPeak",
      ],
    ],
  ])("preserves Mission 3 progress from schema %i", (schemaVersion, steps) => {
    const campaign = {
      ...createGame({ scenarioId: 2 }),
      tutorialCampaign: true as const,
    };
    const packed = (tutorialStep: number) =>
      parseSave({
        ...serializeSave({ ...campaign, tutorialStep }),
        schemaVersion,
      });
    for (const [oldIndex, id] of steps.entries()) {
      expect(getTutorialStep(packed(oldIndex)!.game)?.id).toBe(`storage.${id}`);
    }
    const completed = packed(steps.length);
    expect(completed?.game.tutorialStep).toBe(8);
    expect(getTutorialStep(completed!.game)).toBeUndefined();
    expect(parseSave(serializeSave(completed!.game))?.game).toEqual(
      completed!.game,
    );
    expect(packed(steps.length + 1)).toBeNull();
    expect(packed(4.5)).toBeNull();
  });

  it("preserves an assigned company logo and validates its ID", () => {
    const save = serializeSave({ ...game, utilityLogo: "sunburst" });
    expect(parseSave(save)?.game.utilityLogo).toBe("sunburst");
    expect(
      parseSave({ ...save, game: { ...save.game, utilityLogo: "unknown" } }),
    ).toBeNull();
    expect(parseSave(serializeSave(game))?.game.utilityLogo).toBeUndefined();
  });

  it("restores saved progress when an older company logo leaves the catalog", () => {
    const save = serializeSave(game);
    const old = {
      ...save,
      schemaVersion: 30,
      game: { ...save.game, utilityLogo: "hookwater" },
    };
    const upgraded = parseSave(old);
    expect(upgraded?.game).toEqual(parseSave(save)?.game);
    expect(upgraded?.game.utilityLogo).toBeUndefined();
    expect(old.game.utilityLogo).toBe("hookwater");
    expect(
      parseSave({ ...old, game: { ...old.game, utilityLogo: "unknown" } }),
    ).toBeNull();
  });

  it("accepts older absent fuel baselines and preserves a current baseline across repeated loads", () => {
    expect(game.fuelPriceBaseline).toBeUndefined();
    expect(parseSave(serializeSave(game))).not.toBeNull();
    const fuelPriceBaseline = Object.fromEntries(
      PRICED_FUELS.map((fuel, i) => [fuel, i + 1]),
    );
    const raw = {
      ...serializeSave(game),
      game: { ...game, fuelPriceBaseline },
    };
    const parsed = parseSave(raw)!;
    expect(parsed.game.fuelPriceBaseline).toEqual(fuelPriceBaseline);
    expect(parseSave(serializeSave(parsed.game))!.game).toEqual(parsed.game);
  });

  it.each([
    null,
    [],
    {},
    "prices",
    { Biomass: 1, Coal: 1, "Natural Gas": 1, Oil: 1 },
    ...[0, -1, Infinity, NaN, "1", undefined].map((price) => ({
      Biomass: 1,
      Coal: price,
      "Natural Gas": 1,
      Oil: 1,
      Uranium: 1,
    })),
  ])("rejects malformed fuel comparison baseline %p", (fuelPriceBaseline) => {
    expect(
      parseSave({
        ...serializeSave(game),
        game: { ...game, fuelPriceBaseline },
      }),
    ).toBeNull();
  });

  it.each(["0", "1", "180", String(Number.MAX_SAFE_INTEGER)])(
    "accepts canonical agreement closing month %s",
    (month) => {
      const raw = JSON.parse(JSON.stringify(serializeSave(game)));
      raw.game.timeline[0].agreementClosingExpenses = { [month]: 12 };
      expect(parseSave(raw)?.game.timeline[0].agreementClosingExpenses).toEqual(
        {
          [month]: 12,
        },
      );
    },
  );

  it.each(["bogus", "-1", "1.5", "01", "1e2", "", "9007199254740992"])(
    "rejects invalid agreement closing month %p",
    (month) => {
      const raw = JSON.parse(JSON.stringify(serializeSave(game)));
      raw.game.timeline[0].agreementClosingExpenses = { [month]: 12 };
      expect(parseSave(raw)).toBeNull();
    },
  );

  it.each([NaN, Infinity, -1, 0.5, 4294967296])(
    "rejects an invalid scenario seed %p without compiling it",
    (seed) => {
      expect(
        parseSave({ ...serializeSave(game), game: { ...game, seed } }),
      ).toBeNull();
    },
  );

  it.each([{}, { namespace: { kind: "mod", id: "broken" } }])(
    "rejects malformed frozen rules %p before interpreting saved receipts",
    (rules) => {
      const raw = JSON.parse(JSON.stringify(serializeSave(game)));
      raw.game.scenarioId = CUSTOM_SCENARIO_ID;
      raw.game.customScenario = {
        ...DEFAULT_CUSTOM_SCENARIO,
        mod: { rules, parameters: { baseScenarioId: CUSTOM_SCENARIO_ID } },
      };
      expect(parseSave(raw)).toBeNull();
    },
  );

  it.each([undefined, null, 123, "", "   "])(
    "rejects malformed saved facility names %p",
    (name) => {
      const raw = JSON.parse(JSON.stringify(serializeSave(game)));
      raw.game.facilities[0].name = name;
      expect(parseSave(raw)).toBeNull();
    },
  );

  it("accepts narrative facility names", () => {
    const raw = JSON.parse(JSON.stringify(serializeSave(game)));
    raw.game.facilities[0].name = "The town's original power station";
    expect(parseSave(raw)?.game.facilities[0].name).toBe(
      raw.game.facilities[0].name,
    );
  });

  it.each([NaN, Infinity, 0, -1, 9, "2", null])(
    "rejects an invalid saved demand shape %p",
    (demandShapeExponent) => {
      const save = serializeSave(game);
      expect(
        parseSave({ ...save, game: { ...game, demandShapeExponent } }),
      ).toBeNull();
    },
  );

  it.each(["false", 0, 1, null, {}])(
    "rejects an invalid saved rate-follow setting %p",
    (rateFollowsInflation) => {
      expect(
        parseSave({
          ...serializeSave(game),
          game: { ...game, rateFollowsInflation },
        }),
      ).toBeNull();
    },
  );

  it.each([true, false, undefined])(
    "accepts a saved rate-follow setting %p",
    (rateFollowsInflation) => {
      expect(
        parseSave({
          ...serializeSave(game),
          game: { ...game, rateFollowsInflation },
        })?.game.rateFollowsInflation,
      ).toBe(rateFollowsInflation);
    },
  );

  it("rejects a non-boolean marginal-load flag", () => {
    const save = serializeSave(game);
    expect(
      parseSave({
        ...save,
        game: {
          ...game,
          loadAdditions: [
            {
              id: "campus",
              label: "Campus",
              startsYear: 2032,
              peakW: 100000000,
              loadFactor: 1,
              demandType: "Data Centers",
              supplementsBackground: "true",
            },
          ],
        },
      }),
    ).toBeNull();
  });

  it.each([
    { minute: NaN },
    { minute: Infinity },
    { minute: -1 },
    { year: undefined },
    { year: NaN },
    { monthNumber: undefined },
    { monthsElapsed: Infinity },
    { hourOfDay: "noon" },
    { month: "Unknown" },
  ])("rejects malformed saved clocks %p before resuming", (date) => {
    expect(
      parseSave({
        ...serializeSave(game),
        game: { ...game, date: { ...game.date, ...date } },
      }),
    ).toBeNull();
  });

  it.each([NaN, Infinity, -Infinity])(
    "rejects a non-finite starting year %p",
    (startingYear) => {
      expect(
        parseSave({
          ...serializeSave(game),
          game: { ...game, startingYear },
        }),
      ).toBeNull();
    },
  );

  it.each([
    { constructionKgco2eTotal: "bad" },
    { constructionKgco2eTotal: null },
    { constructionKgco2eTotal: -1 },
    { constructionKgco2eTotal: 1e300 },
    { constructionKgco2eEmitted: -1 },
    { constructionKgco2eEmitted: 1 },
  ])("rejects invalid facility construction bookkeeping %p", (patch) => {
    const raw = JSON.parse(JSON.stringify(serializeSave(game)));
    Object.assign(raw.game.facilities[0], patch);
    expect(parseSave(raw)).toBeNull();
  });

  it.each([undefined, null, 1, "", "Expert", "constructor", "toString"])(
    "rejects an unsupported difficulty %p before resuming",
    (difficulty) => {
      const save = serializeSave(game);
      expect(
        parseSave({
          ...save,
          game: { ...game, runIdentity: undefined, difficulty },
        }),
      ).toBeNull();
    },
  );

  it.each(Object.keys(DIFFICULTIES))(
    "accepts the authored difficulty %s",
    (difficulty) => {
      const save = serializeSave(game);
      expect(
        parseSave({
          ...save,
          game: { ...game, runIdentity: undefined, difficulty },
        })?.game.difficulty,
      ).toBe(difficulty);
    },
  );

  it.each(["active", "occurrences"] as const)(
    "validates every persisted world-event %s entry",
    (field) => {
      const event = {
        key: "test:1",
        definitionId: "test",
        startsMinute: 0,
        endsMinute: 1440,
        attributes: { choice: "repair", cost: 10, ids: [1, 2] },
        effects: {
          temperatureOffsetC: -2,
          facilityOutputMultipliersById: { "1": 0.8 },
        },
        title: "Repairs",
        forecastable: false,
      };
      const raw = JSON.parse(JSON.stringify(serializeSave(game)));
      raw.game.worldEvents[field] = [event];
      expect(parseSave(raw)?.game.worldEvents[field]).toEqual([event]);
      for (const malformed of [
        null,
        {},
        { ...event, attributes: null },
        { ...event, effects: null },
        { ...event, startsMinute: "0" },
        { ...event, endsMinute: -1 },
        { ...event, attributes: { ids: [null] } },
        { ...event, effects: { demandMultiplier: "bad" } },
        { ...event, effects: { facilityOutputMultipliersById: { "1": null } } },
        // Negative booked amounts would turn a charge into income.
        { ...event, attributes: { cost: -10 } },
        ...[-0.1, 1.1, "0.5", undefined].map((startEffectiveness) => ({
          ...event,
          key: "wildfire:LA:preparedness:0",
          attributes: {
            choice: "prepare",
            annualCost: 600000,
            startEffectiveness,
          },
        })),
        { ...event, attributes: { annualCost: -10 } },
        { ...event, attributes: { annualCost: "600000" } },
        {
          ...event,
          key: "wildfire:LA:preparedness:0",
          attributes: { choice: "prepare" },
        },
        {
          ...event,
          key: "wildfire:LA:preparedness:bad",
          attributes: { choice: "prepare", annualCost: 600000 },
        },
        { ...event, attributes: { oneTimeCost: -1e9, oneTimeCostMinute: 15 } },
        { ...event, attributes: { repairCost: -1 } },
        { ...event, attributes: { upfrontGrant: -5 } },
        { ...event, attributes: { cost: "10" } },
      ]) {
        raw.game.worldEvents[field] = [malformed];
        expect(parseSave(raw)).toBeNull();
      }
      raw.game.worldEvents[field] = [event];
      raw.game.worldEvents.checkedKeys = [null];
      expect(parseSave(raw)).toBeNull();
    },
  );

  it("round trips every monthly chart layer and rejects corrupt chart values", () => {
    const recorded = createGame(OPTIONS);
    while (recorded.date.monthsElapsed < 1) tickState(recorded);
    const raw = JSON.parse(JSON.stringify(serializeSave(recorded)));
    const restored = parseSave(raw);
    expect(restored?.game.monthlyHistory[0].chartAverage).toEqual(
      recorded.monthlyHistory[0].chartAverage,
    );
    const withoutStoryFacts = JSON.parse(JSON.stringify(raw));
    delete withoutStoryFacts.game.monthlyHistory[0].deliveredWhByFuel;
    expect(parseSave(withoutStoryFacts)).toBeNull();

    raw.game.monthlyHistory[0].chartAverage.demandByType.Residential = "bad";
    expect(parseSave(raw)).toBeNull();
  });

  it("round-trips validated decision progress", () => {
    const missingCurrent = JSON.parse(JSON.stringify(serializeSave(game)));
    delete missingCurrent.game.meaningfulDecisions;
    expect(parseSave(missingCurrent)).toBeNull();

    const played = gameReducer(
      game,
      delta({ dollarsPerkWh: game.dollarsPerkWh + 0.001 }),
    );
    expect(parseSave(serializeSave(played))?.game.meaningfulDecisions).toEqual(
      played.meaningfulDecisions,
    );
    expect(
      parseSave(serializeSave(played))?.game.meaningfulDecisionGateWaived,
    ).toBe(false);
  });

  it("rejects malformed, duplicate, and future decision progress", () => {
    const valid = gameReducer(
      game,
      delta({ dollarsPerkWh: game.dollarsPerkWh + 0.001 }),
    );
    const corrupt = JSON.parse(JSON.stringify(serializeSave(valid)));
    corrupt.game.meaningfulDecisions[0].month =
      corrupt.game.date.monthsElapsed + 1;
    corrupt.game.meaningfulDecisions[0].key = `${corrupt.game.meaningfulDecisions[0].lever}@${corrupt.game.meaningfulDecisions[0].month}`;
    expect(parseSave(corrupt)).toBeNull();

    const duplicate = JSON.parse(JSON.stringify(serializeSave(valid)));
    duplicate.game.meaningfulDecisions.push({
      ...duplicate.game.meaningfulDecisions[0],
    });
    expect(parseSave(duplicate)).toBeNull();

    const noOp = JSON.parse(JSON.stringify(serializeSave(valid)));
    noOp.game.meaningfulDecisions[0].after =
      noOp.game.meaningfulDecisions[0].before;
    expect(parseSave(noOp)).toBeNull();
  });

  it("rejects transmission state in a tutorial without intertie access", () => {
    const tutorial = createGame({ scenarioId: 0, seed: 249001 });
    const save = JSON.parse(JSON.stringify(serializeSave(tutorial)));
    save.game.transmission = {
      buyingRule: "SHORTAGES",
      sellingRule: "SURPLUS",
      lines: [],
    };

    expect(parseSave(save)).toBeNull();

    save.game.transmission.lines.push({
      id: 1,
      corridorId: "california-north",
      name: "Northern intertie",
      capacityW: 500000000,
      buildCost: 180000000,
      annualOperatingCost: 3600000,
      yearsToBuildLeft: 0,
      minuteCreated: 0,
      financed: false,
      loanAmountLeft: 0,
      loanMonthlyPayment: 0,
      interestRate: 0,
    });
    expect(parseSave(save)).toBeNull();
  });

  it("round trips all independent trading rules and rejects old or malformed shapes", () => {
    for (const buyingRule of [
      "NONE",
      "SHORTAGES",
      "SHORTAGES_AND_STORAGE",
    ] as const) {
      for (const sellingRule of ["NONE", "SURPLUS", "PROFITABLE"] as const) {
        const current = createGame({ scenarioId: 100, seed: 61 });
        Object.assign(current.transmission!, { buyingRule, sellingRule });
        expect(
          parseSave(serializeSave(current))!.game.transmission,
        ).toMatchObject({ buyingRule, sellingRule });
      }
    }
    const save = JSON.parse(
      JSON.stringify(serializeSave(createGame({ scenarioId: 100, seed: 61 }))),
    );
    save.game.transmission.buyingRule = "INVALID";
    expect(parseSave(save)).toBeNull();
    delete save.game.transmission.buyingRule;
    save.game.transmission.tradingPolicy = "BALANCED";
    expect(parseSave(save)).toBeNull();
  });

  it("accepts split charging arithmetic dust but rejects a real unconsumed charging import", () => {
    const current = createGame({ scenarioId: 100, seed: 61 });
    current.transmission!.buyingRule = "SHORTAGES_AND_STORAGE";
    const tick = current.timeline[0];
    tick.storageImportedW = 1714285.7142857143;
    const firstStore = 384615.3846153846;
    tick.storageChargeW = firstStore + (tick.storageImportedW - firstStore);
    tick.importedW = tick.storageImportedW;
    expect(parseSave(serializeSave(current))).not.toBeNull();
    tick.storageImportedW += 1;
    tick.importedW = tick.storageImportedW;
    expect(parseSave(serializeSave(current))).toBeNull();
  });

  it("rejects missing current transmission and decision settings", () => {
    for (const field of ["transmission", "meaningfulDecisionGateWaived"]) {
      const raw = JSON.parse(JSON.stringify(serializeSave(game)));
      delete raw.game[field];
      expect(parseSave(raw)).toBeNull();
    }
  });

  it.each([
    "constructionKgco2e",
    "expensesPolicy",
    "expensesImports",
    "revenueExports",
    "revenueGrants",
  ])("rejects missing or corrupt current accounting field %s", (field) => {
    const recorded = createGame(OPTIONS);
    while (recorded.date.monthsElapsed < 1) tickState(recorded);
    expect(
      parseSave(JSON.parse(JSON.stringify(serializeSave(recorded)))),
    ).not.toBeNull();
    for (const collection of ["timeline", "monthlyHistory"]) {
      for (const value of [undefined, null, "0", -1, Infinity]) {
        const raw = JSON.parse(JSON.stringify(serializeSave(recorded)));
        raw.game[collection][0][field] = value;
        expect(parseSave(raw)).toBeNull();
      }
    }
  });

  it.each([
    "importedW",
    "exportedW",
    "transmissionCapacityW",
    "marketPricePerMWh",
  ])("rejects missing current trade field %s", (field) => {
    const raw = JSON.parse(JSON.stringify(serializeSave(game)));
    delete raw.game.timeline[0][field];
    expect(parseSave(raw)).toBeNull();
  });

  it("rejects corrupt or impossible intertie financial state", () => {
    const california = createGame({ scenarioId: 100, seed: 61 });
    const built = gameReducer(
      california,
      buildTransmissionLine({
        corridorId: "california-north",
        financed: true,
      }),
    );
    const save = JSON.parse(JSON.stringify(serializeSave(built)));
    expect(parseSave(save)).not.toBeNull();

    for (const field of [
      "capacityW",
      "buildCost",
      "annualOperatingCost",
      "yearsToBuildLeft",
      "minuteCreated",
      "loanAmountLeft",
      "loanMonthlyPayment",
      "interestRate",
    ]) {
      const corrupt = JSON.parse(JSON.stringify(save));
      corrupt.game.transmission.lines[0][field] = -1;
      expect(parseSave(corrupt)).toBeNull();
    }

    const wrongCapacity = JSON.parse(JSON.stringify(save));
    wrongCapacity.game.transmission.lines[0].capacityW = 1;
    expect(parseSave(wrongCapacity)).toBeNull();

    const duplicate = JSON.parse(JSON.stringify(save));
    duplicate.game.transmission.lines.push({
      ...duplicate.game.transmission.lines[0],
      id: 2,
    });
    expect(parseSave(duplicate)).toBeNull();

    const wrongRegion = JSON.parse(JSON.stringify(save));
    wrongRegion.game.location.id = "PIT";
    expect(parseSave(wrongRegion)).toBeNull();

    const islanded = JSON.parse(JSON.stringify(save));
    islanded.game.location.id = "HNL";
    expect(parseSave(islanded)).toBeNull();
  });

  it.each([false, true])(
    "keeps a paid schema-35 intertie and its unfinished work (upgrade: %s)",
    (upgrading) => {
      const california = createGame({ scenarioId: 100, seed: 61 });
      // Schema 35 terms for the 150 MW California Northern intertie. The
      // remaining work fits in one tick so completion is exercised after load.
      const remaining = 0.0001;
      const upgrade = {
        targetCapacityW: 225e6,
        buildCost: 13.5e6,
        annualOperatingCost: 1219694.690293404,
        yearsToBuild: 0.45,
        yearsToBuildLeft: remaining,
      };
      const line = {
        id: 1,
        corridorId: "california-north",
        name: "Northern intertie",
        capacityW: 150e6,
        buildCost: upgrading ? 67.5e6 : 54e6,
        annualOperatingCost: 1.08e6,
        yearsToBuildLeft: upgrading ? 0 : remaining,
        minuteCreated: 0,
        financed: true,
        loanAmountLeft: 20e6,
        loanMonthlyPayment: 420000,
        interestRate: 0.05,
        currentFlowW: 0,
        ...(upgrading ? { upgrade } : {}),
      };
      const save = {
        ...serializeSave(california),
        schemaVersion: 35,
        game: {
          ...california,
          transmission: { ...california.transmission!, lines: [line] },
        },
      };
      const loaded = parseSave(save);
      expect(loaded?.game.transmission?.lines[0]).toMatchObject(line);
      expect(save.game.transmission.lines[0]).not.toHaveProperty(
        "legacyIntertie",
      );
      const grid = loaded!.game;
      const encoded = JSON.parse(JSON.stringify(serializeSave(grid)));
      expect(parseSave(encoded)?.game).toEqual(
        JSON.parse(JSON.stringify(grid)),
      );
      const altered = JSON.parse(JSON.stringify(save));
      altered.game.transmission.lines[0].buildCost += 1000;
      expect(parseSave(altered)).toBeNull();
      const resumed = parseSave(encoded)!.game;
      tickState(grid);
      tickState(resumed);
      expect(grid.transmission).toEqual(resumed.transmission);
      expect(grid.transmission!.lines[0]).toMatchObject({
        capacityW: upgrading ? upgrade.targetCapacityW : line.capacityW,
        buildCost: line.buildCost,
        yearsToBuildLeft: 0,
      });
      expect(grid.transmission!.lines[0].loanAmountLeft).toBeGreaterThan(0);
      expect(grid.transmission!.lines[0].loanAmountLeft).toBeLessThan(
        line.loanAmountLeft,
      );
      expect(grid.transmission!.lines[0]).not.toHaveProperty("upgrade");
      expect(parseSave(serializeSave(grid))).not.toBeNull();
    },
  );

  it("validates the commitment forecast it carries beside the timeline", () => {
    // A month's rollover forecasts afresh, which is what attaches the commitment metadata
    const played = createGame(OPTIONS);
    const month = played.date.monthsElapsed;
    while (played.date.monthsElapsed === month) {
      tickState(played);
    }
    const save = JSON.parse(JSON.stringify(serializeSave(played)));
    const forecast = save.commitmentForecast;
    expect(forecast).toHaveLength(played.timeline.length);
    const entry = forecast.find((tick: unknown) => tick !== null);
    expect(entry).toBeDefined();
    expect(parseSave(save)!.commitmentForecast).toEqual(forecast);

    expect(
      parseSave({ ...save, commitmentForecast: forecast.slice(1) }),
    ).toBeNull();
    const [id] = Object.keys(entry.dispatchTargets);
    const corrupt = (change: (tick: typeof entry) => void) => {
      const copy = JSON.parse(JSON.stringify(save));
      change(copy.commitmentForecast.find((tick: unknown) => tick !== null));
      return parseSave(copy);
    };
    expect(corrupt((tick) => (tick.dispatchTargets[id] = -1))).toBeNull();
    expect(corrupt((tick) => (tick.dispatchTargets[id] = null))).toBeNull();
    expect(corrupt((tick) => (tick.dispatchTargets["x"] = 0))).toBeNull();
    expect(
      corrupt((tick) => (tick.runningCostToNextDispatch[id] = "1")),
    ).toBeNull();
    // Infinity (no dispatch ahead) has no JSON form and travels as null
    expect(
      corrupt((tick) => (tick.runningCostToNextDispatch[id] = null)),
    ).not.toBeNull();
  });

  it("rejects a save without envelope metadata", () => {
    const save = serializeSave(game);
    expect(parseSave({ ...save, savedAt: undefined })).toBeNull();
    expect(parseSave({ ...save, appVersion: undefined })).toBeNull();
  });

  it("rejects a save without customer-market state", () => {
    const save = serializeSave(game);
    const withoutMarket = { ...save.game } as Partial<GameType>;
    delete withoutMarket.customerMarketSize;
    expect(parseSave({ ...save, game: withoutMarket })).toBeNull();
  });

  it("persists and validates scenario demand calibration state", () => {
    const loadAdditions: GameType["loadAdditions"] = [
      {
        id: "fixture",
        label: "Fixture load",
        startsYear: 2026,
        startsMonth: 4,
        peakW: 100_000_000,
        loadFactor: 0.9,
        demandType: "Data Centers",
      },
    ];
    const configured = createGame({
      scenarioId: CUSTOM_SCENARIO_ID,
      scenario: {
        ...DEFAULT_CUSTOM_SCENARIO,
        locationId: game.location.id,
        location: game.location,
        startingDemandScale: 7.5,
        loadAdditions,
      },
      seed: OPTIONS.seed,
    });
    expect(parseSave(serializeSave(configured))!.game).toMatchObject({
      startingDemandScale: 7.5,
      loadAdditions: configured.loadAdditions,
    });

    const save = serializeSave(configured);
    expect(
      parseSave({
        ...save,
        game: { ...save.game, startingDemandScale: undefined },
      }),
    ).toBeNull();
    expect(
      parseSave({
        ...save,
        game: {
          ...save.game,
          loadAdditions: [{ ...configured.loadAdditions[0], loadFactor: 1.1 }],
        },
      }),
    ).toBeNull();
  });

  it("rejects history from beyond the save's elapsed time", () => {
    const advanced = createGame(OPTIONS);
    while (advanced.date.monthsElapsed < 1) {
      tickState(advanced);
    }
    expect(advanced.monthlyHistory).toHaveLength(1);
    const impossible = serializeSave({
      ...advanced,
      monthlyHistory: [...advanced.monthlyHistory, advanced.monthlyHistory[0]],
    });
    expect(parseSave(impossible)).toBeNull();
  });

  it("rejects a save without runtime state", () => {
    const save = serializeSave(game);
    for (const field of [
      "eventLog",
      "reportedEventKeys",
      "eventLogReadThroughId",
      "worldEvents",
    ] as const) {
      const incomplete = { ...save.game } as Partial<GameType>;
      delete incomplete[field];
      expect(parseSave({ ...save, game: incomplete })).toBeNull();
    }
  });

  it("rejects a save with incomplete facility totals", () => {
    const save = serializeSave(game);
    const facility = { ...save.game.facilities[0] } as Partial<
      GameType["facilities"][number]
    >;
    delete facility.lifetimeRevenue;
    expect(
      parseSave({
        ...save,
        game: { ...save.game, facilities: [facility] },
      }),
    ).toBeNull();
  });

  it("rejects a non-finite variable operating cost", () => {
    const save = serializeSave(game);
    const facility = {
      ...save.game.facilities[0],
      variableOperatingCostPerMWh: Number.POSITIVE_INFINITY,
    };
    expect(
      parseSave({
        ...save,
        game: { ...save.game, facilities: [facility] },
      }),
    ).toBeNull();
  });

  it("validates weather resilience on facilities", () => {
    const save = serializeSave(game);
    const withFacility = (patch: Record<string, unknown>) =>
      parseSave(
        JSON.parse(
          JSON.stringify({
            ...save,
            game: {
              ...save.game,
              facilities: [{ ...save.game.facilities[0], ...patch }],
            },
          }),
        ),
      );
    const gas = {
      fuel: "Natural Gas",
      resilience: { coldWeatherPackage: true, designMinTempC: -30 },
    };
    expect(withFacility(gas)).not.toBeNull();
    expect(
      withFacility({ fuel: "Sun", resilience: { solarTrackers: true } }),
    ).not.toBeNull();
    [
      { ...gas, resilience: { coldWeatherPackage: "yes" } },
      { ...gas, resilience: { designMinTempC: 5 } },
      { ...gas, resilience: { solarTrackers: true } },
      { ...gas, resilience: "hardened" },
      { fuel: "Sun", resilience: { coldWeatherPackage: true } },
      { fuel: "Uranium", resilience: { solarTrackers: false } },
      { fuel: "Sun", resilience: { trackerHailDamageFactor: 0 } },
    ].forEach((patch) => expect(withFacility(patch)).toBeNull());
    expect(
      withFacility({
        fuel: "Sun",
        resilience: { solarTrackers: true, trackerHailDamageFactor: 0.25 },
      }),
    ).not.toBeNull();
  });

  it("validates a retrofit being installed", () => {
    const save = serializeSave(game);
    const withUpgrade = (upgradeInProgress: unknown) =>
      parseSave(
        JSON.parse(
          JSON.stringify({
            ...save,
            game: {
              ...save.game,
              facilities: [{ ...save.game.facilities[0], upgradeInProgress }],
            },
          }),
        ),
      );
    const upgrade = {
      upgrade: "coldWeatherPackage",
      cost: 1e6,
      startsMinute: 100,
      completesMinute: 200,
    };
    expect(withUpgrade(upgrade)).not.toBeNull();
    [
      { ...upgrade, upgrade: "gold-plating" },
      { ...upgrade, cost: -1 },
      { ...upgrade, completesMinute: 50 },
      "soon",
    ].forEach((bad) => expect(withUpgrade(bad)).toBeNull());
  });

  it("ignores blobs that aren't saves", () => {
    expect(parseSave(null)).toBeNull();
    expect(parseSave("nope")).toBeNull();
    expect(parseSave({})).toBeNull();
  });

  // An imported file is untrusted input, and a malformed facility would otherwise only surface as
  // a crash mid-tick
  it("ignores a save whose game is the wrong shape", () => {
    const save = serializeSave(game);
    expect(
      parseSave({ ...save, game: { ...save.game, facilities: 3 } }),
    ).toBeNull();
    expect(
      parseSave({ ...save, game: { ...save.game, scenarioId: "101" } }),
    ).toBeNull();
    expect(
      parseSave({ ...save, game: { ...save.game, date: undefined } }),
    ).toBeNull();
    expect(
      parseSave({ ...save, game: { ...save.game, monthlyHistory: null } }),
    ).toBeNull();
  });

  // Check the full location: its id becomes the weather-file path, and the remaining
  // fields drive the sun model.
  it("ignores a save whose location isn't one", () => {
    const save = serializeSave(game);
    const withLocation = (location: unknown) =>
      parseSave({
        ...save,
        game: { ...save.game, runIdentity: undefined, location },
      });
    expect(withLocation(undefined)).toBeNull();
    expect(withLocation({})).toBeNull();
    // Straight into `/data/weather/<id>.bin`
    expect(
      withLocation({ ...save.game.location, id: "../../secrets" }),
    ).toBeNull();
    // Off the globe, which the sun model has no answer for
    expect(withLocation({ ...save.game.location, lat: 400 })).toBeNull();
    expect(withLocation({ ...save.game.location, long: "west" })).toBeNull();
    // Arbitrary coordinates legitimately have no IANA zone; their longitude supplies an offset.
    expect(
      withLocation({ ...save.game.location, timeZone: undefined }),
    ).not.toBeNull();
    expect(withLocation({ ...save.game.location, timeZone: 5 })).toBeNull();
    // And the real one still round trips
    expect(parseSave(save)).not.toBeNull();
  });

  it("recognizes a restored slice by its timeline", () => {
    expect(isResumedGame(game)).toBe(true);
    expect(isResumedGame({ ...game, timeline: [] })).toBe(false);
  });
});

it("rejects missing or contradictory local/purchased emissions in current saves", () => {
  const game = createGame({ scenarioId: 103 });
  const raw = JSON.parse(JSON.stringify(serializeSave(game)));
  delete raw.game.timeline[0].localKgco2e;
  expect(parseSave(raw)).toBeNull();
  const wrong = JSON.parse(JSON.stringify(serializeSave(game)));
  wrong.game.timeline[0].importedKgco2e += 100;
  expect(parseSave(wrong)).toBeNull();
});

it.each([-1, "daily", null])(
  "rejects invalid annual start assumptions (%p) in imported saves",
  (assumedStartsPerYear) => {
    const raw = JSON.parse(JSON.stringify(serializeSave(createGame(OPTIONS))));
    raw.game.facilities[0].assumedStartsPerYear = assumedStartsPerYear;
    expect(parseSave(raw)).toBeNull();
  },
);
