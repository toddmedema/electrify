import { regionalConnectionQuote } from "../helpers/RegionalConnections";
import {
  regionalMapViews,
  regionalConnectionTerrain,
  regionalTileCoordinates,
} from "../helpers/RegionalMap";
import { HEX_NEIGHBORS } from "../helpers/HexNeighbors";
import { powerAgreementQuote } from "../helpers/PowerAgreements";
import { getTotalDebt } from "../helpers/Financials";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import {
  chooseScenarioResponse,
  acquireUtility,
  acquireTile,
  acceptPowerAgreement,
} from "../reducers/GameActions";
import { acquisitionQuote } from "../helpers/Expansion";
import cloneDeep from "lodash.clonedeep";
import { schedulePolicy } from "../reducers/GameActions";
import type {
  MeaningfulDecisionKindType,
  PolicyId,
  PolicyTier,
  ParticipationTarget,
  BuyingRuleType,
  SellingRuleType,
} from "../Types";
import gameReducer, {
  buildTransmissionLine,
  buildFacility,
  delta,
  initGame,
  reprioritizeFacility,
  setBuyingRule,
  setSellingRule,
  start,
  sellFacility,
  retrofitFacility,
  togglePauseFacility,
} from "../reducers/Game";
import { tickState } from "../engine/Tick";
import { DIFFICULTIES, GAME_TO_REAL_YEARS, TICK_MINUTES } from "../Constants";
import { GENERATORS, STORAGE } from "../data/Facilities";
import { CUSTOM_SCENARIO_ID, SCENARIOS, getScenario } from "../data/Scenarios";
import { getStartingCustomers } from "../data/LocationProfiles";
import { getTimeFromTimeline } from "../helpers/DateTime";
import {
  gameObjectiveResults,
  type MonthEndVerdict,
} from "../helpers/ObjectiveRules";
import { getScenarioLocation } from "../helpers/Locations";
import { meaningfulDecisionCategoryCount } from "../helpers/MeaningfulDecisions";
import { summarizeWeatherHazardImpact } from "../helpers/Hazards";
import {
  ActiveWorldEventType,
  DifficultyType,
  FacilityOperatingType,
  FacilityShoppingType,
  GameType,
  GeneratorShoppingType,
  LocationType,
  MonthlyHistoryType,
  ScenarioType,
  SaveStatus,
  TickPresentFutureType,
} from "../Types";
import {
  checkMonth,
  checkWeatherHazards,
  checkTick,
  InvariantCollector,
  ViolationType,
} from "./Invariants";
import { loadSimData } from "./SimData";
import { legacyCompletedMonths } from "../helpers/LegacyCampaign";
import { isLegacyCampaignScenario } from "../data/LegacyCampaign";

export type StrategyType = "none" | "keepUp";

interface InitialBuildBaseType {
  territoryId?: import("../Types").TerritoryId;
  /** A vacant, wired regional site; omitted, the board places the plant. */
  tileId?: import("../Types").TerritoryTileId;
  name: string;
  financed: boolean;
  priority?: "default" | "reserve";
}

export type InitialBuildType = InitialBuildBaseType &
  ({ peakW: number; peakWh?: never } | { peakWh: number; peakW?: never });

export type ScheduledSimActionType =
  /** Wire the shortest land route from company property to a competitor's border. */
  | { month: number; type: "connect"; targetId: import("../Types").UtilityId }
  | { month: number; type: "tile"; tileId: import("../Types").TerritoryTileId }
  | { month: number; type: "agreement"; blockId: string }
  | {
      month: number;
      type: "acquire";
      targetId: import("../Types").UtilityAcquisitionId;
      financed: boolean;
    }
  | { month: number; type: "rate"; dollarsPerkWh: number }
  | { month: number; type: "build"; build: InitialBuildType }
  | {
      month: number;
      type: "retrofit";
      facilityId: number;
      upgrade: "coldWeatherPackage";
    }
  | { month: number; type: "sell"; facilityId: number }
  | { month: number; type: "toggle"; facilityId: number }
  | { month: number; type: "reprioritize"; facilityId: number }
  | {
      month: number;
      type: "policy";
      id: PolicyId;
      tier: PolicyTier;
      participationTarget?: ParticipationTarget;
    }
  | { month: number; type: "buying"; rule: BuyingRuleType }
  | { month: number; type: "selling"; rule: SellingRuleType }
  | {
      month: number;
      type: "intertie";
      corridorId: string;
      financed: boolean;
    };

/**
 * Where a scenario is played, or a hard failure. The browser can put an alert on screen and go
 * back to the menu; a headless run that quietly simulated the wrong city would just print a
 * plausible report about somewhere else.
 */
function scenarioLocation(scenario: ScenarioType): LocationType {
  const location = getScenarioLocation(scenario);
  if (!location) {
    throw new Error(
      `Scenario "${scenario.name}" has no location: "${scenario.locationId}" isn't in LOCATIONS ` +
        "and no full location was carried on the scenario itself.",
    );
  }
  return location;
}

export interface SimOptionsType {
  // Explicit branch coverage; unspecified decisions retain the baseline first-free response.
  scenarioResponses?: Record<string, string>;
  // Authoring CLI requires a deliberate branch policy; ordinary simulation keeps its free bot.
  scenarioResponseMode?: "strict" | "freeFallback";
  initialPrograms?: Partial<Record<PolicyId, PolicyTier>>;
  scenarioId: number;
  // A scenario that isn't in SCENARIOS - a custom game, or one being tried out. Its id wins over
  // scenarioId, the same way the real game treats the one on the slice
  scenario?: ScenarioType;
  difficulty?: DifficultyType;
  months?: number; // Defaults to the scenario's own duration
  seed?: number;
  dollarsPerkWh?: number;
  strategy?: StrategyType;
  initialBuild?: InitialBuildType;
  sellFacilityId?: number;
  sellAtMonth?: number;
  storyEffectsEnabled?: boolean;
  // Hail and extreme-cold hazards, on by default. Off runs the identical strategy without them.
  weatherHazardsEnabled?: boolean;
  // On by default, like the real game: a decided objective ends the run. Accounting checks that
  // need a fixed horizon regardless of the objective can keep playing, like an unscored sandbox.
  endOnDecidedObjective?: boolean;
  // Legacy internal tracking metadata; has no effect on player or simulation outcomes.
  waiveDecisionGate?: boolean;
  scheduledActions?: ScheduledSimActionType[];
}

export interface ResolvedSimOptionsType {
  scenarioResponses: Record<string, string>;
  initialPrograms?: Partial<Record<PolicyId, PolicyTier>>;
  scenarioId: number;
  difficulty: DifficultyType;
  months: number;
  seed: number;
  dollarsPerkWh: number | null; // null = left at the scenario's own rate
  strategy: StrategyType;
  initialBuild: InitialBuildType | null;
  sellFacilityId: number | null;
  sellAtMonth: number;
  storyEffectsEnabled: boolean;
  weatherHazardsEnabled: boolean;
  endOnDecidedObjective: boolean;
  waiveDecisionGate: boolean;
  scheduledActions: ScheduledSimActionType[];
}

export interface BuildRecordType {
  month: number;
  name: string;
  buildCost: number;
}

export interface CompanyEnergyMetrics {
  demandWh: number;
  supplyWh: number;
  importedWh: number;
  kgco2e: number;
  minimumMarginW: number;
}
export interface SimResultType {
  physicallySurvived?: boolean;
  companyMetrics?: CompanyEnergyMetrics;
  retentionBaseline?: number;
  options: ResolvedSimOptionsType;
  scenario: ScenarioType;
  ticks: number;
  months: MonthlyHistoryType[]; // Oldest first, unlike game.monthlyHistory which is newest first
  finalFacilities: FacilityOperatingType[];
  finalUtilityExpansion?: GameType["utilityExpansion"];
  finalRegionalConnections?: GameType["regionalConnections"];
  finalDebt: number;
  finalTransmissionLines: NonNullable<GameType["transmission"]>["lines"];
  finalCash: number;
  finalNetWorth: number;
  wentBankrupt: boolean;
  bankruptAtMonth: number | null;
  wasFired: boolean;
  firedAtMonth: number | null;
  outcome: SaveStatus;
  outcomeMonth: number;
  meaningfulDecisionCount: number;
  meaningfulDecisionCategoryCount: number;
  meaningfulDecisionCategories: MeaningfulDecisionKindType[];
  meaningfulDecisionKeys: string[];
  meaningfulDecisionLabels: string[];
  builds: BuildRecordType[];
  // Mean fill level of the storage fleet across the run, 0 - 1, or null with no storage built
  averageStateOfCharge: number | null;
  violations: ViolationType[];
  violationCountByRule: { [rule: string]: number };
  violationCount: number;
  storyOccurrences: ActiveWorldEventType[];
  objectiveResults: import("../data/ScenarioObjectives").ObjectiveResult[];
  // Aggregate hail and extreme-cold impact over the run (zeroed when disabled or never fired).
  weatherHazardImpact: import("../helpers/Hazards").WeatherHazardImpactSummaryType;
}

const hexKey = (q: number, r: number) => `${q},${r}`;

/**
 * The fewest new connections that put company land beside one of a competitor's tiles, in
 * purchase order. Empty when the company already borders it; undefined when no route exists.
 */
export function competitorRoute(
  game: GameType,
  targetId: string,
): import("../Types").TerritoryTileId[] | undefined {
  const views = regionalMapViews(game);
  const byKey = new Map(
    views.map((view) => [hexKey(view.tile.q, view.tile.r), view]),
  );
  const borders = (q: number, r: number) =>
    HEX_NEIGHBORS.some(
      ([dq, dr]) =>
        byKey.get(hexKey(q + dq, r + dr))?.acquisitionId === targetId,
    );
  const open = (view: (typeof views)[number]) =>
    !view.owned &&
    !view.reserved &&
    !view.tile.city &&
    regionalConnectionTerrain(view.tile) &&
    !!regionalTileCoordinates(view.tile.id);
  const owned = views.filter(({ owned }) => owned);
  if (owned.some(({ tile }) => borders(tile.q, tile.r))) return [];
  const previous = new Map<string, string | null>(
    owned.map(({ tile }) => [hexKey(tile.q, tile.r), null]),
  );
  let frontier = owned.map(({ tile }) => tile);
  while (frontier.length) {
    const next: typeof frontier = [];
    for (const tile of frontier)
      for (const [dq, dr] of HEX_NEIGHBORS) {
        const key = hexKey(tile.q + dq, tile.r + dr);
        const view = byKey.get(key);
        if (!view || previous.has(key) || !open(view)) continue;
        previous.set(key, hexKey(tile.q, tile.r));
        if (borders(view.tile.q, view.tile.r)) {
          const route: import("../Types").TerritoryTileId[] = [];
          // Owned tiles start the search with no predecessor, so the walk stops at them.
          for (let at = key; previous.get(at) !== null; at = previous.get(at)!)
            route.unshift(byKey.get(at)!.tile.id);
          return route;
        }
        next.push(view.tile);
      }
    frontier = next;
  }
  return undefined;
}

function connectTile(
  state: GameType,
  tileId: import("../Types").TerritoryTileId,
  month: number,
): GameType {
  const quote = regionalConnectionQuote(state, tileId);
  if (!quote) throw new Error(`No connection to ${tileId} in month ${month}`);
  const updated = gameReducer(
    state,
    acquireTile({ tileId, quoteKey: quote.quoteKey }),
  );
  if (updated === state)
    throw new Error(`Connection rejected: ${tileId} in month ${month}`);
  return cloneDeep(updated);
}

const DEFAULT_SEED = 12345;

function formatWhen(state: GameType): string {
  const d = state.date;
  const hour = String(Math.floor(d.minuteOfDay / 60)).padStart(2, "0");
  const minute = String(d.minuteOfDay % 60).padStart(2, "0");
  return `${d.year}-${String(d.monthNumber).padStart(2, "0")} ${hour}:${minute}`;
}

/**
 * Builds a game state the way a real playthrough does -- scenario, then difficulty, then initGame --
 * but through the reducer directly rather than the shared store, so runs can't leak into each other.
 *
 * Exported so that tests wanting a realistic mid-game state can start from one without running a
 * whole simulation. Loads the scenario's data as a side effect.
 */
export function createGame(options: SimOptionsType): GameType {
  const scenario =
    options.scenario || getScenario(options.scenarioId) || SCENARIOS[0];
  loadSimData(scenarioLocation(scenario));
  return setUpGame(scenario, resolveOptions(scenario, options));
}

/** Rejected purchases leave dispatch alone; successful reserve orders use recorded player moves. */
function applyBuildPriority(
  before: GameType,
  after: GameType,
  priority: InitialBuildType["priority"],
): GameType {
  if (
    priority !== undefined &&
    priority !== "default" &&
    priority !== "reserve"
  )
    throw new Error("Build priority must be default or reserve.");
  if (priority !== "reserve") return after;
  const priorIds = new Set(before.facilities.map(({ id }) => id));
  const added = after.facilities.find(({ id }) => !priorIds.has(id));
  if (!added) return after;
  let state = after;
  for (
    let spotInList = state.facilities.findIndex(({ id }) => id === added.id);
    spotInList < state.facilities.length - 1;
    spotInList++
  )
    state = gameReducer(state, reprioritizeFacility({ spotInList, delta: 1 }));
  return state;
}

function setUpGame(
  scenario: ScenarioType,
  options: ResolvedSimOptionsType,
): GameType {
  const location = scenarioLocation(scenario);
  // Ad-hoc scenarios use the same reserved id as the custom-game screen so every
  // reducer lookup (including the closing verdict) reads their supplied rules.
  const custom = !getScenario(scenario.id);
  let state = gameReducer(
    undefined,
    start(custom ? CUSTOM_SCENARIO_ID : scenario.id),
  );
  // Chosen on the new game screen, before the game is built
  state = gameReducer(
    state,
    delta({
      difficulty: options.difficulty,
      // Later generation definitions are headless balance fixtures. The public start action
      // always opens 1882; only this test harness deliberately initializes a standalone term.
      ...(isLegacyCampaignScenario(scenario.id) && scenario.id !== 117
        ? { scenarioId: scenario.id }
        : {}),
      customScenario: custom
        ? { ...scenario, id: CUSTOM_SCENARIO_ID }
        : undefined,
    }),
  );
  state = gameReducer(
    state,
    initGame({
      facilities: scenario.facilities,
      cash: scenario.cash,
      customers: scenario.startingCustomers || getStartingCustomers(location),
      location,
      seed: options.seed,
    }),
  );
  // Applied after initGame, which sets the scenario's own rate, the same way a player changing
  // the rate on the Finances screen would
  if (options.dollarsPerkWh !== null) {
    state = gameReducer(state, delta({ dollarsPerkWh: options.dollarsPerkWh }));
  }
  if (!options.storyEffectsEnabled) {
    state = gameReducer(state, delta({ storyEffectsDisabled: true }));
  }
  if (!options.weatherHazardsEnabled) {
    state = gameReducer(state, delta({ weatherHazardsDisabled: true }));
  }
  if (options.waiveDecisionGate) {
    state = gameReducer(state, delta({ meaningfulDecisionGateWaived: true }));
  }
  if (options.initialBuild) {
    const beforeBuild = state;
    const build =
      options.initialBuild.peakWh !== undefined
        ? STORAGE(state, options.initialBuild.peakWh).find(
            (facility) =>
              facility.available &&
              facility.name === options.initialBuild?.name,
          )
        : GENERATORS(
            state,
            options.initialBuild.peakW,
            state.timeline.map((tick) => tick.windKph),
            state.timeline.map((tick) => tick.solarIrradianceWM2),
            state.timeline
              .map((tick) => tick.windOffshoreKph)
              .filter((wind): wind is number => wind !== undefined),
            state.timeline.map((tick) => tick.windAirborneKph),
          ).find(
            (facility) =>
              facility.available &&
              facility.name === options.initialBuild?.name,
          );
    if (!build) {
      throw new Error(
        `Cannot build ${options.initialBuild.name} in ${scenario.name}`,
      );
    }
    state = gameReducer(
      state,
      buildFacility({
        facility: build,
        financed: options.initialBuild.financed,
        territoryId: options.initialBuild.territoryId,
      }),
    );
    state = applyBuildPriority(
      beforeBuild,
      state,
      options.initialBuild.priority,
    );
  }
  if (options.sellFacilityId !== null && options.sellAtMonth === 0) {
    state = gameReducer(state, sellFacility(options.sellFacilityId));
  }
  // Redux Toolkit freezes reducer output in development; the tick loop mutates state in place
  Object.entries(options.initialPrograms || {}).forEach(([id, tier]) => {
    state = gameReducer(
      state,
      schedulePolicy({ id: id as PolicyId, tier, month: 1 }),
    );
  });
  return cloneDeep(state);
}

/**
 * Buys the cheapest generator it can comfortably afford whenever the previous month came up short
 * on supply. Deliberately naive -- the point is to exercise the build, financing and construction
 * paths over a long run, not to play well.
 */
function pickFacilityToBuild(
  state: GameType,
  lastMonth: MonthlyHistoryType,
): GeneratorShoppingType | null {
  const shortfall = lastMonth.demandWh - lastMonth.supplyWh;
  if (shortfall <= lastMonth.demandWh * 0.02) {
    return null; // Close enough to fully supplied
  }
  const now = getTimeFromTimeline(state.date.minute, state.timeline);
  if (!now) {
    return null;
  }
  // Size against the peak gap in watts rather than the month's total watt hours
  const peakW = Math.max(
    50000000,
    Math.min(2000000000, (shortfall / lastMonth.demandWh) * now.demandW * 1.5),
  );
  const affordable = GENERATORS(
    state,
    peakW,
    [now.windKph],
    [now.solarIrradianceWM2],
    now.windOffshoreKph === undefined ? [] : [now.windOffshoreKph],
    [now.windAirborneKph],
  )
    .filter(
      (g: GeneratorShoppingType) =>
        g.available &&
        g.buildCost * DIFFICULTIES[state.difficulty].buildCost < now.cash * 0.5,
    )
    .sort(
      (a: GeneratorShoppingType, b: GeneratorShoppingType) =>
        a.buildCost - b.buildCost,
    );
  return affordable[0] || null;
}

function resolveOptions(
  scenario: ScenarioType,
  options: SimOptionsType,
): ResolvedSimOptionsType {
  return {
    scenarioResponses: options.scenarioResponses || {},
    initialPrograms: options.initialPrograms,
    scenarioId: scenario.id,
    difficulty: options.difficulty || "Employee",
    months: options.months || scenario.durationMonths || 12 * 20,
    // A scenario carrying its own seed is pinned to it, the same as in a real game; the sim's
    // fixed default only covers the authored scenarios, none of which set one
    seed:
      options.seed !== undefined
        ? options.seed
        : scenario.seed !== undefined
          ? scenario.seed
          : DEFAULT_SEED,
    dollarsPerkWh:
      options.dollarsPerkWh === undefined ? null : options.dollarsPerkWh,
    strategy: options.strategy || "none",
    initialBuild: options.initialBuild || null,
    sellFacilityId: options.sellFacilityId ?? null,
    sellAtMonth: options.sellAtMonth || 0,
    storyEffectsEnabled: options.storyEffectsEnabled !== false,
    weatherHazardsEnabled: options.weatherHazardsEnabled !== false,
    endOnDecidedObjective: options.endOnDecidedObjective !== false,
    waiveDecisionGate: options.waiveDecisionGate === true,
    scheduledActions: options.scheduledActions || [],
  };
}

function shoppingFacility(
  state: GameType,
  build: InitialBuildType,
): FacilityShoppingType | undefined {
  return build.peakWh !== undefined
    ? STORAGE(state, build.peakWh).find(
        (facility) => facility.available && facility.name === build.name,
      )
    : GENERATORS(
        state,
        build.peakW,
        state.timeline.map((tick) => tick.windKph),
        state.timeline.map((tick) => tick.solarIrradianceWM2),
        state.timeline
          .map((tick) => tick.windOffshoreKph)
          .filter((wind): wind is number => wind !== undefined),
        state.timeline.map((tick) => tick.windAirborneKph),
      ).find((facility) => facility.available && facility.name === build.name);
}

export function runSimulation(options: SimOptionsType): SimResultType {
  const scenario =
    options.scenario || getScenario(options.scenarioId) || SCENARIOS[0];
  const resolved = resolveOptions(scenario, options);

  loadSimData(scenarioLocation(scenario));
  let state = setUpGame(scenario, resolved);
  const registered = getScenario(scenario.id);
  // A variant can change the verdict without changing the authored rule definitions.
  const verdictScenario =
    registered && registered !== scenario ? scenario : undefined;

  const collector = new InvariantCollector();
  const initialBuild = resolved.initialBuild
    ? state.facilities.find(
        (facility) =>
          facility.name === resolved.initialBuild?.name &&
          facility.yearsToBuildLeft > 0,
      )
    : undefined;
  const builds: BuildRecordType[] = initialBuild
    ? [
        {
          month: 0,
          name: initialBuild.name,
          buildCost: initialBuild.buildCost,
        },
      ]
    : [];
  const applyScheduledActions = (month: number) => {
    resolved.scheduledActions
      .filter((action) => action.month === month)
      .forEach((action) => {
        const previousIds = new Set(state.facilities.map(({ id }) => id));
        switch (action.type) {
          case "connect": {
            const route = competitorRoute(state, action.targetId);
            if (!route)
              throw new Error(
                `No land route to ${action.targetId} in month ${month}`,
              );
            for (const tileId of route)
              state = connectTile(state, tileId, month);
            break;
          }
          case "tile":
            state = connectTile(state, action.tileId, month);
            break;
          case "agreement": {
            const quote = powerAgreementQuote(state, action.blockId);
            if (!quote)
              throw new Error(
                `No agreement ${action.blockId} in month ${month}`,
              );
            const count = state.transmission?.acceptedAgreements?.length ?? 0;
            state = cloneDeep(
              gameReducer(
                state,
                acceptPowerAgreement({
                  blockId: action.blockId,
                  quoteKey: quote.quoteKey,
                }),
              ),
            );
            if (state.transmission?.acceptedAgreements?.length !== count + 1)
              throw new Error(`Agreement rejected: ${action.blockId}`);
            break;
          }
          case "acquire": {
            const quote = acquisitionQuote(state, action.targetId);
            if (!quote)
              throw new Error(
                `Cannot acquire ${action.targetId} in month ${month}`,
              );
            const updated = gameReducer(
              state,
              acquireUtility({
                targetId: action.targetId,
                financed: action.financed,
                quoteKey: quote.quoteKey,
              }),
            );
            if (updated === state)
              throw new Error(
                `Acquisition rejected: ${action.targetId} in month ${month}`,
              );
            state = cloneDeep(updated);
            break;
          }
          case "rate":
            state = cloneDeep(
              gameReducer(
                state,
                delta({ dollarsPerkWh: action.dollarsPerkWh }),
              ),
            );
            break;
          case "build": {
            const beforeBuild = state;
            const facility = shoppingFacility(state, action.build);
            if (!facility)
              throw new Error(
                `Cannot build ${action.build.name} in ${scenario.name}`,
              );
            state = cloneDeep(
              applyBuildPriority(
                beforeBuild,
                gameReducer(
                  state,
                  buildFacility({
                    facility,
                    financed: action.build.financed,
                    territoryId: action.build.territoryId,
                    ...(action.build.tileId !== undefined
                      ? { tileId: action.build.tileId }
                      : {}),
                  }),
                ),
                action.build.priority,
              ),
            );
            const added = state.facilities.find(
              ({ id }) => !previousIds.has(id),
            );
            if (added)
              builds.push({
                month,
                name: added.name,
                buildCost: added.buildCost,
              });
            break;
          }
          case "retrofit":
            state = cloneDeep(
              gameReducer(
                state,
                retrofitFacility({
                  facilityId: action.facilityId,
                  upgrade: action.upgrade,
                }),
              ),
            );
            break;
          case "sell":
            state = cloneDeep(
              gameReducer(state, sellFacility(action.facilityId)),
            );
            break;
          case "toggle":
            state = cloneDeep(
              gameReducer(state, togglePauseFacility(action.facilityId)),
            );
            break;
          case "reprioritize":
            {
              const spotInList = state.facilities.findIndex(
                ({ id }) => id === action.facilityId,
              );
              state = cloneDeep(
                gameReducer(
                  state,
                  reprioritizeFacility({
                    spotInList,
                    delta: spotInList === 0 ? 1 : -1,
                  }),
                ),
              );
            }
            break;
          case "policy":
            state = cloneDeep(
              gameReducer(
                state,
                schedulePolicy({
                  id: action.id,
                  tier: action.tier,
                  ...(action.participationTarget === undefined
                    ? {}
                    : { participationTarget: action.participationTarget }),
                  month: month + 1,
                }),
              ),
            );
            break;
          case "buying":
            state = cloneDeep(gameReducer(state, setBuyingRule(action.rule)));
            break;
          case "selling":
            state = cloneDeep(gameReducer(state, setSellingRule(action.rule)));
            break;
          case "intertie":
            state = cloneDeep(
              gameReducer(
                state,
                buildTransmissionLine({
                  corridorId: action.corridorId,
                  financed: action.financed,
                }),
              ),
            );
            break;
        }
      });
  };
  applyScheduledActions(0);
  const companyMetrics: CompanyEnergyMetrics = {
    demandWh: 0,
    supplyWh: 0,
    importedWh: 0,
    kgco2e: 0,
    minimumMarginW: Infinity,
  };
  const observeCompletedMonth = state.utilityExpansion
    ? (completedTimeline: readonly TickPresentFutureType[]) => {
        const hours = (TICK_MINUTES / 60) * GAME_TO_REAL_YEARS;
        for (const tick of completedTimeline) {
          companyMetrics.demandWh += tick.demandW * hours;
          companyMetrics.supplyWh +=
            Math.min(tick.supplyW, tick.demandW) * hours;
          companyMetrics.importedWh += (tick.importedW ?? 0) * hours;
          companyMetrics.kgco2e += tick.kgco2e;
          companyMetrics.minimumMarginW = Math.min(
            companyMetrics.minimumMarginW,
            tick.reserveW ?? tick.supplyW - tick.demandW,
          );
        }
      }
    : undefined;
  let stateOfChargeSum = 0;
  let stateOfChargeTicks = 0;
  let ticks = 0;
  let ending: MonthEndVerdict | undefined;
  let physicallySurvived = false;
  let prevTick: TickPresentFutureType | null = null;
  let justBuilt = false;
  let lastTick: TickPresentFutureType | null = null;

  while (legacyCompletedMonths(state) < resolved.months) {
    // The baseline bot explicitly chooses a free option; the game never defaults for a player.
    const decision = pendingScenarioChoice(state);
    if (decision) {
      const choiceDifficulty = state.difficulty;
      const requested = resolved.scenarioResponses[decision.id];
      if (requested === undefined && options.scenarioResponseMode === "strict")
        throw new Error(
          `Simulation has no response for ${decision.id} at month ${state.date.monthsElapsed + 1}. Add it to --responses or use --free-fallback.`,
        );
      const option = decision.options.find((option) =>
        requested !== undefined
          ? option.id === requested
          : option.cost(choiceDifficulty) === 0,
      );
      if (!option)
        throw new Error(
          `Simulation has no valid response for ${decision.id}${requested === undefined ? "" : `/${requested}`}`,
        );
      state = cloneDeep(
        gameReducer(
          state,
          chooseScenarioResponse({
            decisionId: decision.id,
            optionId: option.id,
          }),
        ),
      );
      if (pendingScenarioChoice(state)?.id === decision.id) {
        throw new Error(
          `Simulation response ${decision.id}/${option.id} was rejected at month ${state.date.monthsElapsed}`,
        );
      }
      // Upfront response costs are explicit actions, not unexplained tick expenses.
      prevTick = null;
    }
    const verdict = tickState(state, observeCompletedMonth, {
      verdictScenario,
    });
    ticks++;

    const now = getTimeFromTimeline(state.date.minute, state.timeline);
    if (!now) {
      break;
    }
    lastTick = now;

    checkTick(
      collector,
      state,
      verdict ? null : prevTick,
      now,
      formatWhen(state),
      justBuilt,
    );
    justBuilt = false;

    const storageCapacityWh = state.facilities.reduce(
      (acc: number, f: FacilityOperatingType) => acc + (f.peakWh || 0),
      0,
    );
    if (storageCapacityWh > 0 && Number.isFinite(now.storedWh)) {
      stateOfChargeSum += now.storedWh / storageCapacityWh;
      stateOfChargeTicks++;
    }

    if (!verdict) {
      prevTick = now;
      continue;
    }

    checkMonth(collector, state.monthlyHistory[0], formatWhen(state));
    checkWeatherHazards(collector, state, formatWhen(state));

    if (
      verdict.outcome === "bankrupt" ||
      (verdict.outcome === "fired" && verdict.cause === "reliability")
    ) {
      ending = verdict;
      physicallySurvived = false;
      break;
    }
    if (verdict.atTerm) physicallySurvived = true;
    if (verdict.outcome === "fired" && resolved.endOnDecidedObjective) {
      ending = verdict;
      break;
    }
    // An objective-independent study keeps the scored term verdict and runs
    // the requested accounting horizon. A legacy handover waits for the player.
    if (verdict.atTerm && verdict.outcome !== "inProgress") {
      ending = verdict;
      if (state.campaign?.pendingHandover) break;
    }

    if (
      resolved.sellFacilityId !== null &&
      resolved.sellAtMonth > 0 &&
      legacyCompletedMonths(state) === resolved.sellAtMonth
    ) {
      state = cloneDeep(
        gameReducer(state, sellFacility(resolved.sellFacilityId)),
      );
    }

    if (resolved.strategy === "keepUp") {
      const toBuild = pickFacilityToBuild(state, state.monthlyHistory[0]);
      if (toBuild) {
        builds.push({
          month: legacyCompletedMonths(state),
          name: toBuild.name,
          buildCost: toBuild.buildCost,
        });
        // The reducer returns new state rather than mutating, and freezes it in development
        state = cloneDeep(
          gameReducer(
            state,
            buildFacility({ facility: toBuild, financed: true }),
          ),
        );
        justBuilt = true;
      }
    }
    if (legacyCompletedMonths(state) < resolved.months) {
      applyScheduledActions(legacyCompletedMonths(state));
    }
    // The timeline was just regenerated and pre-rolled, so tick continuity restarts next tick
    prevTick = null;
  }

  return {
    options: resolved,
    scenario,
    ticks,
    months: [...state.monthlyHistory].reverse(), // Game stores newest first
    finalFacilities: state.facilities as FacilityOperatingType[],
    finalUtilityExpansion: state.utilityExpansion,
    finalRegionalConnections: state.regionalConnections,
    ...(state.utilityExpansion
      ? {
          companyMetrics,
          physicallySurvived,
          retentionBaseline: state.objectiveProgress?.retentionBaseline,
        }
      : {}),
    finalDebt: getTotalDebt([
      ...state.facilities,
      ...(state.transmission?.lines || []),
      ...(state.utilityExpansion?.loans ?? []),
    ]),
    finalTransmissionLines: state.transmission?.lines || [],
    finalCash: lastTick ? lastTick.cash : 0,
    finalNetWorth: lastTick ? lastTick.netWorth : 0,
    wentBankrupt: ending?.outcome === "bankrupt",
    bankruptAtMonth: ending?.outcome === "bankrupt" ? ending.month : null,
    wasFired: ending?.outcome === "fired",
    firedAtMonth: ending?.outcome === "fired" ? ending.month : null,
    outcome: ending?.outcome ?? "inProgress",
    outcomeMonth: ending?.month ?? legacyCompletedMonths(state),
    meaningfulDecisionCount: state.meaningfulDecisions.length,
    meaningfulDecisionCategoryCount: meaningfulDecisionCategoryCount(
      state.meaningfulDecisions,
    ),
    meaningfulDecisionCategories: Array.from(
      new Set(state.meaningfulDecisions.map(({ kind }) => kind)),
    ).sort(),
    meaningfulDecisionKeys: state.meaningfulDecisions.map(({ key }) => key),
    meaningfulDecisionLabels: state.meaningfulDecisions.map(
      ({ label }) => label,
    ),
    builds,
    averageStateOfCharge: stateOfChargeTicks
      ? stateOfChargeSum / stateOfChargeTicks
      : null,
    violations: collector.getViolations(),
    violationCountByRule: collector.getCountByRule(),
    violationCount: collector.getTotalCount(),
    storyOccurrences: state.worldEvents.occurrences,
    objectiveResults: gameObjectiveResults(state),
    weatherHazardImpact: summarizeWeatherHazardImpact(
      state.worldEvents.occurrences,
    ),
  };
}
