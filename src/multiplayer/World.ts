import {
  isRegionalMultiplayerVersion,
  isTerritorialMapVersion,
  multiplayerOpeningSite,
  regionalFleetsForPeers,
  validRegionalMultiplayerLocations,
  type RegionalOpeningPlot,
} from "../data/MultiplayerRegions";
import { upgradeSave } from "../SaveUpgrade";
import { currencyForLocation } from "../helpers/Currency";
import { formatMoneyFull } from "../helpers/Format";
import { supportsCoopScenario } from "./ScenarioAvailability";
import { validCoopCustomScenario } from "./Browse";
import { STARTING_GRID_COUNTDOWN_MS } from "./Timing";
import {
  MULTIPLAYER_LINK_BUDGET_FRACTION,
  MULTIPLAYER_LINK_BUILD_COST_PER_W,
  MULTIPLAYER_LINK_OPERATING_COST_PER_W,
  MULTIPLAYER_MAX_ACTIVITY_REASON_LENGTH,
  PEER_CORRIDOR_DERATE,
  PEER_TRADE_MIN_PRICE_PER_MWH,
  edgeIdFromPeerCorridor,
  peerCorridorId,
  isPeerCorridorId,
} from "../data/Multiplayer";
import {
  copyCommitmentMetadata,
  serializeCommitmentMetadata,
  restoreCommitmentMetadata,
  validCommitmentMetadata,
} from "../helpers/Commitment";
import cloneDeep from "lodash.clonedeep";
import {
  DIFFICULTY_IDS,
  TICK_MINUTES,
  TICK_MS,
  TICKS_PER_YEAR,
} from "../Constants";
import type { UnknownAction } from "@reduxjs/toolkit";
import {
  GameCommandName,
  isGameCommand,
  validateGameCommand,
} from "./Commands";
import { CUSTOM_SCENARIO_ID, getScenario } from "../data/Scenarios";
import { getStartingCustomers } from "../data/LocationProfiles";
import { getScenarioLocation, isValidLocation } from "../helpers/Locations";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import { gameObjectiveResults } from "../helpers/ObjectiveRules";
import { validScenarioMod } from "../helpers/ScenarioMod";
import {
  getDateFromMinute,
  getTimeFromTimeline,
  MINUTES_PER_MONTH,
  summarizeHistory,
} from "../helpers/DateTime";
import { publicRateCap } from "../helpers/Customers";
import {
  forecastCustomGameYearOne,
  summarizeYearOneOutlook,
} from "../helpers/CustomGameForecast";
import {
  startingBackupW,
  withStartingBackup,
} from "../helpers/CustomGameFleet";
import { regionalStartingFleet } from "../helpers/RegionalStartingFleet";
import { resolveStartingHydroSites } from "../data/HydroSites";
import { startingFacilityQuote } from "../helpers/StartingFacilities";
import { STARTING_FLEET_SUPPLY_MARGIN } from "../helpers/StartingFleetSizing";
import { storyHash } from "../data/WorldEvents";
import {
  isRetiredUtilityLogo,
  utilityLogoName,
  validUtilityLogoRoster,
  type UtilityLogoClaims,
} from "../data/UtilityLogos";
import { assignUtilityLogos } from "../helpers/UtilityLogoAssignment";
import manifest from "../data/RunCompatibility.json";
import { hasPersistedSeatFields } from "./PersistedSeats";
import publishedOnlineRules from "./PublishedOnlineRules.json";
import { currentTick } from "../helpers/GameSelectors";
import { companyScore } from "./Scoring";
import {
  multiplayerBorderConnection,
  multiplayerOwnedTileIds,
  multiplayerTerritoryTile,
} from "../helpers/MultiplayerTerritory";
import reducer, {
  basePeerTradePrice,
  delta,
  gameSlice,
  generateNewTimeline,
  initGame,
  openStartingGrid,
  start,
  tickStatePhases,
} from "../reducers/Game";
import * as gameActions from "../reducers/GameActions";
import { clearPeerMarket } from "./Market";
import {
  validTerritorialOwnership,
  validTerritorialCrossing,
} from "./WorldTerritorial";
import type {
  BorderConnection,
  Edge,
  CommandEnvelope,
  MatchSpec,
  RoomView,
  Seat,
  World,
} from "./Types";
import type {
  CompanyResultType,
  FacilityOperatingType,
  GameType,
  LocationType,
  PeerPlan,
  ScenarioFacilityType,
  ScenarioType,
  SpeedType,
  TransmissionLineOperatingType,
} from "../Types";
import { parseSave, serializeSave, validTransmissionLine } from "../SaveGame";
import {
  pendingTileConnections,
  claimConnectionMinute,
} from "../helpers/TerritoryConnections";
import { intertiesEnabledForScenario } from "../data/AdjacentMarkets";
import {
  accessContextForGame,
  fixedIntertieProject,
} from "../data/IntertieAccess";
import { SAVE_SCHEMA_VERSION } from "../SaveSchema";

export const RULES = manifest.multiplayerCompatibilityId;
export const EDGE_COST_PER_W = MULTIPLAYER_LINK_BUILD_COST_PER_W;
const SPEEDS: SpeedType[] = ["PAUSED", "SLOW", "NORMAL", "FAST", "ULTRA"];
const validSpeed = (value: unknown): value is SpeedType =>
  SPEEDS.includes(value as SpeedType);
const validActivityReason = (value: unknown): value is string =>
  typeof value === "string" &&
  !!value.trim() &&
  value.length <= MULTIPLAYER_MAX_ACTIVITY_REASON_LENGTH;
/** A company still playing: its run has not ended, so it shares the clock and the market. */
const isActive = (world: World, seatId: string) => !world.outcomes[seatId];
const activeSeats = (world: World) =>
  world.seats.filter((seat) => isActive(world, seat.id));
/** The match is over once every company's run has ended. */
const matchComplete = (world: World) => activeSeats(world).length === 0;
/** Every shared command names a real game action; Commands.ts holds the allowlist. */
const COMMAND_ACTIONS = { ...gameActions, ...gameSlice.actions };
const commandAction = (name: GameCommandName, payload: unknown) =>
  (COMMAND_ACTIONS[name] as (payload: unknown) => UnknownAction)(payload);

function finishReadiness(world: World) {
  world.readyRequired = false;
  world.ready = [];
  delete world.startingGridDeadline;
  for (const grid of world.grids)
    if (grid.multiplayer!.buildingStartingGrid) openStartingGrid(grid);
}

function markReady(
  world: World,
  sender: string,
  allowReady: boolean,
  now: number,
) {
  if (!allowReady) return "Wait for every player to reconnect";
  if (matchComplete(world)) return "This match is complete";
  if (!world.ready.includes(sender)) world.ready.push(sender);
  if (activeSeats(world).every((seat) => world.ready.includes(seat.id)))
    finishReadiness(world);
  else if (world.grids[0].multiplayer?.buildingStartingGrid)
    world.startingGridDeadline ??= now + STARTING_GRID_COUNTDOWN_MS;
}

function withdrawStartingGridReady(world: World, sender: string, now: number) {
  const startedCountdown = world.ready[0] === sender;
  world.ready = world.ready.filter((id) => id !== sender);
  if (!world.ready.length) delete world.startingGridDeadline;
  else if (startedCountdown)
    world.startingGridDeadline = now + STARTING_GRID_COUNTDOWN_MS;
}

/** End opening construction at the host's cutoff, independently of simulation speed. */
export function expireStartingGrid(world: World, now: number): boolean {
  if (
    world.startingGridDeadline === undefined ||
    now < world.startingGridDeadline
  )
    return false;
  for (const { id } of world.seats)
    if (world.selectedSpeeds[id] === "PAUSED")
      world.selectedSpeeds[id] = "NORMAL";
  finishReadiness(world);
  world.revision++;
  syncClock(world);
  return true;
}

/** A safety stop needs fresh consent; ordinary player pauses preserve everyone's choice. */
export function pauseWorld(world: World, reason: string) {
  world.readyRequired = true;
  world.ready = [];
  delete world.startingGridDeadline;
  world.reason = reason;
  syncClock(world);
}

// Shell lifecycle blockers are ephemeral; restoring a checkpoint requires fresh consent.
const shellBlockers = new WeakMap<World, readonly string[]>();
/** A detached snapshot of live shell blockers for replication baselines and state hashes. */
export function worldBlockers(world: World): string[] {
  return [...(shellBlockers.get(world) || [])];
}
/**
 * Copy ephemeral shell blockers into this world's clock calculation.
 * They remain outside persisted checkpoints so resume always obtains fresh consent.
 */
export function setWorldBlockers(world: World, reasons: readonly string[]) {
  shellBlockers.set(world, [...reasons]);
  syncClock(world);
}

/** Pending decisions and local activity can stop the shared clock. */
function clockHolds(world: World, active: Seat[]) {
  const blockers = shellBlockers.get(world) || [];
  const pausedBy = active.filter(
    (seat) =>
      world.activities[seat.id] || world.selectedSpeeds[seat.id] === "PAUSED",
  );
  // A scenario choice stops the shared clock until each company still playing has answered.
  const choosing = active.filter((seat) =>
    pendingScenarioChoice(world.grids[world.seats.indexOf(seat)]),
  );
  return { blockers, pausedBy, choosing };
}

type CompanyName = (seatId: string) => string;

function clockReason(
  world: World,
  { blockers, choosing, pausedBy }: ReturnType<typeof clockHolds>,
  companyName: CompanyName,
) {
  return [
    ...blockers,
    ...choosing.map(({ id }) => `${companyName(id)}: Choosing a response`),
    ...pausedBy.map(({ id }) =>
      world.activities[id]
        ? `${companyName(id)}: ${world.activities[id]}`
        : `${companyName(id)} paused`,
    ),
  ].join(" · ");
}

/** Retired companies cannot hold time; a running match uses the slowest active request. */
function syncClock(world: World) {
  const active = activeSeats(world);
  const holds = clockHolds(world, active);
  const { blockers, pausedBy, choosing } = holds;
  world.speed =
    world.readyRequired ||
    blockers.length ||
    pausedBy.length ||
    choosing.length ||
    !active.length
      ? "PAUSED"
      : active.reduce<SpeedType>(
          (slowest, seat) =>
            TICK_MS[world.selectedSpeeds[seat.id]] > TICK_MS[slowest]
              ? world.selectedSpeeds[seat.id]
              : slowest,
          "ULTRA",
        );
  world.paused = world.speed === "PAUSED";
  if (!active.length) world.reason = "Match complete";
  else if (!world.readyRequired)
    world.reason = clockReason(
      world,
      holds,
      (id) => world.seats.find((seat) => seat.id === id)!.name,
    );
}
function cloneGrid(game: GameType): GameType {
  const result = cloneDeep(game);
  game.timeline.forEach((tick, i) =>
    copyCommitmentMetadata(tick, result.timeline[i]),
  );
  return result;
}
function commandResult(before: GameType, after: GameType): GameType {
  const result = cloneGrid(after);
  if (before.multiplayer?.buildingStartingGrid) return result;
  const recorded = currentTick(before),
    updated = currentTick(result);
  // A build/slider reforecast estimates future human supply as zero. Keep the completed
  // shared tick's energy and settlement intact; immediate company transfers still book here.
  if (recorded && updated) {
    const { cash, netWorth } = updated;
    const ownership =
      before.customerMarketSize !== after.customerMarketSize
        ? {
            entitlementImportCapacityW: updated.entitlementImportCapacityW,
            customers: updated.customers,
          }
        : {};
    const previousReceipts = new Set(
      before.worldEvents.occurrences.map((event) => event.key),
    );
    // Reforecasting estimates customer sales and peer energy again, but a response's new
    // receipts are actual company transfers. Retain those transfers in the settled frame so
    // month-close revenue, affordability and expenses agree with its changed cash balance.
    const transfers = after.worldEvents.occurrences.reduce(
      (sum, event) => {
        if (
          previousReceipts.has(event.key) ||
          event.startsMinute !== after.date.minute ||
          (event.attributes.scenarioChoice !== true &&
            event.attributes.ruleEvent !== true)
        )
          return sum;
        sum.grant += Number(event.attributes.upfrontGrant ?? 0);
        sum.cost += Number(event.attributes.cost ?? 0);
        return sum;
      },
      { grant: 0, cost: 0 },
    );
    // The reducer froze the recorded tick's nested objects; the live grid is mutated in place.
    Object.assign(updated, cloneDeep(recorded), {
      cash,
      netWorth,
      revenue: recorded.revenue + transfers.grant,
      revenueGrants: (recorded.revenueGrants ?? 0) + transfers.grant,
      expensesOM: recorded.expensesOM + transfers.cost,
      ...ownership,
    });
  }
  result.transmission?.lines.forEach((line) => {
    const previous = before.transmission?.lines.find((l) => l.id === line.id);
    if (previous) line.currentFlowW = previous.currentFlowW;
  });
  return result;
}
/** The scenario a match plays: authored and not a tutorial, or a custom game. */
export function matchScenario(spec: MatchSpec): {
  scenario: ScenarioType;
  location: LocationType;
  regionalLocations?: readonly LocationType[];
} {
  const scenario =
    spec && typeof spec === "object"
      ? getScenario(spec.scenarioId, spec.customScenario)
      : undefined;
  const location = getScenarioLocation(scenario);
  const regional = isRegionalMultiplayerVersion(spec?.territorialVersion);
  if (
    !scenario ||
    scenario.id !== spec.scenarioId ||
    (scenario.mod !== undefined &&
      (!validScenarioMod(scenario.mod, scenario) ||
        scenario.mod.parameters.difficulty !== spec.difficulty)) ||
    !supportsCoopScenario(scenario) ||
    (spec.buildStartingGrid !== undefined &&
      (typeof spec.buildStartingGrid !== "boolean" ||
        scenario.id !== CUSTOM_SCENARIO_ID ||
        !!scenario.mod)) ||
    (scenario.id === CUSTOM_SCENARIO_ID && scenario.rules !== undefined) ||
    (spec.territorialVersion !== undefined &&
      (!isTerritorialMapVersion(spec.territorialVersion) ||
        !validCoopCustomScenario(spec.customScenario))) ||
    (spec.scenarioId === CUSTOM_SCENARIO_ID) !== !!spec.customScenario ||
    !DIFFICULTY_IDS.includes(spec.difficulty) ||
    !isValidLocation(location)
  )
    throw new Error("Choose a scenario or custom game to play together");
  const regionalLocations = spec.regionalLocations;
  if (
    regional
      ? !validRegionalMultiplayerLocations(regionalLocations, location)
      : regionalLocations !== undefined
  )
    throw new Error("The starting cities do not form a multiplayer region");
  return { scenario, location, regionalLocations };
}

export function matchLocations(spec: MatchSpec, seatCount: number) {
  const { location, regionalLocations } = matchScenario(spec);
  if (regionalLocations && regionalLocations.length !== seatCount)
    throw new Error("The region needs one starting city per company");
  return regionalLocations ?? [location];
}

export function createWorld(
  spec: MatchSpec,
  seats: Seat[],
  matchId: string,
  epoch: string,
  /** A saved match's own backup per company, so rebuilding its opening forecasts nothing. */
  savedBackupW?: unknown,
): World {
  if (
    seats.length < 2 ||
    seats.length > 4 ||
    new Set(seats.map((s) => s.id)).size !== seats.length
  )
    throw new Error("A shared game needs two to four players");
  if (!validUtilityLogoRoster(seats))
    throw new Error("Each company needs a different logo");
  // The online checkpoint binds these names to the locked room roster.
  seats = seats.map((seat) => ({ ...seat }));
  // A running match owns its selection; later library edits cannot replace its snapshot.
  spec = cloneDeep(spec);
  const { scenario, location, regionalLocations } = matchScenario(spec);
  const { territorialVersion, buildStartingGrid = false } = spec;
  const territorial = territorialVersion !== undefined;
  // Share the scenario clock and setup while each regional city uses its own local conditions.
  const seed = scenario.seed ?? storyHash(matchId) >>> 0;
  const customers =
    scenario.startingCustomers || getStartingCustomers(location);
  if (regionalLocations && regionalLocations.length !== seats.length)
    throw new Error("The region needs one starting city per company");
  const locations = regionalLocations ?? seats.map(() => location);
  const startGrid = (index: number, buildingStartingGrid = false) =>
    reducer(
      reducer(undefined, start(scenario.id)),
      delta({
        customScenario: spec.customScenario,
        difficulty: spec.difficulty,
        multiplayer: {
          seat: seats[index].id,
          ...(buildingStartingGrid && { buildingStartingGrid: true }),
        },
      }),
    );

  const initializeGrid = (
    index: number,
    fleet: ScenarioFacilityType[],
    territorialStart?: Parameters<typeof initGame>[0]["territorialStart"],
    buildingStartingGrid = false,
  ) =>
    reducer(
      startGrid(index, buildingStartingGrid),
      initGame({
        facilities: fleet,
        cash: scenario.cash,
        customers,
        location: locations[index],
        startingInterties: regionalLocations && index > 0 ? [] : undefined,
        seed,
        territorialStart,
      }),
    );

  const quoteStates = regionalLocations?.map((city, index) => ({
    ...startGrid(index),
    date: getDateFromMinute(
      ((scenario.startingMonth ?? 1) - 1) * MINUTES_PER_MONTH,
      scenario.startingYear,
    ),
    startingYear: scenario.startingYear,
    feePerKgCO2e: scenario.feePerKgCO2e,
    location: city,
    seed,
  }));
  const openingSite = (plant: ScenarioFacilityType, index: number) =>
    multiplayerOpeningSite(
      plant.name || !quoteStates
        ? plant
        : (startingFacilityQuote(quoteStates[index], plant) ?? plant),
    );
  const useLocalMix =
    regionalLocations &&
    regionalFleetsForPeers(scenario, (plant) => openingSite(plant, 0));
  const capacityW = useLocalMix
    ? initializeGrid(0, scenario.facilities).facilities.reduce(
        (total, plant) => total + plant.peakW,
        0,
      )
    : 0;
  const pinnedBackupW =
    Array.isArray(savedBackupW) &&
    savedBackupW.length === seats.length &&
    savedBackupW.every((w) => Number.isSafeInteger(w) && w >= 0)
      ? (savedBackupW as number[])
      : undefined;
  // Other cities take the host's capacity in their own blend. When that capacity serves the
  // host's first year, they get whatever backup their weather and demand still need.
  const hostServesFirstYear =
    !pinnedBackupW &&
    capacityW > 0 &&
    forecastCustomGameYearOne(scenario, spec.difficulty, seed)
      .worstShortfallW === 0;
  const occupiedHydro = new Set<string>();
  const localScenarios = regionalLocations?.map((city, index) => {
    const facilities =
      index > 0 && capacityW > 0
        ? regionalStartingFleet(
            city,
            scenario.startingYear,
            capacityW,
            "custom",
            occupiedHydro,
          )
        : scenario.facilities;
    resolveStartingHydroSites(city, facilities).forEach((id) => {
      if (id) occupiedHydro.add(id);
    });
    return {
      ...scenario,
      locationId: city.id,
      location: city,
      startingCustomers: customers,
      startingInterties: [],
      facilities,
    };
  });
  let backupW = seats.map((_, index) => {
    // Only guests with a generated local mix can have a reserve, including on restore.
    if (index === 0 || capacityW === 0 || !localScenarios) return 0;
    return (
      pinnedBackupW?.[index] ??
      (hostServesFirstYear ? startingBackupW(localScenarios[index], seed) : 0)
    );
  });

  const buildGrids = (buildingStartingGrid: boolean) => {
    const fleets = localScenarios?.map((local, index) =>
      backupW[index]
        ? withStartingBackup(local, backupW[index])
        : local.facilities,
    );
    const opening = fleets && {
      locations: [...locations],
      backupW,
      plots: fleets.map((fleet, index) => {
        const hydro = resolveStartingHydroSites(locations[index], fleet);
        return fleet.map<RegionalOpeningPlot>((plant, slot) => ({
          kind: openingSite(plant, index),
          ...(hydro[slot] && { hydroSiteId: hydro[slot] }),
          ...(plant.label !== undefined && { label: plant.label }),
        }));
      }),
    };
    return seats.map((_, index) => {
      const game = initializeGrid(
        index,
        fleets?.[index] ?? scenario.facilities,
        territorialVersion === undefined
          ? undefined
          : {
              seatIndex: index,
              seatCount: seats.length,
              version: territorialVersion,
              regionalOpening: opening,
            },
        buildingStartingGrid,
      );
      const result = cloneGrid(game);
      // Keep explicitly authored existing assets; player links replace optional outside markets.
      result.transmission = {
        ...result.transmission,
        buyingRule: "SHORTAGES",
        sellingRule: "PROFITABLE",
        lines: (result.transmission?.lines || []).filter((line) =>
          scenario.startingInterties?.includes(line.corridorId),
        ),
      };
      result.inGame = true;
      result.speed = "NORMAL";
      result.runIdentity = undefined;
      return result;
    });
  };

  // Size and check the placed regional fleets before exchanging them for construction cash.
  let grids = buildGrids(buildStartingGrid && !hostServesFirstYear);
  if (hostServesFirstYear) {
    // A plot can change wind, solar and storage dispatch. Check the real opening, including
    // after a backup changes the shared board. Restores use the saved backup and skip this pass.
    for (let correction = 0; ; correction++) {
      const neededBackupW = grids.map((grid, index) => {
        if (index === 0) return 0;
        const { cash, customers } = grid.timeline[0];
        const timeline = generateNewTimeline(
          grid,
          cash,
          customers,
          TICKS_PER_YEAR,
        );
        const { worstShortfallW } = summarizeYearOneOutlook(timeline);
        if (worstShortfallW === 0) return 0;
        const peakDemandW = Math.max(...timeline.map(({ demandW }) => demandW));
        // A small shortfall can persist until more capacity starts earlier. Size from the
        // same five percent demand allowance as the pre-placement fleet sizing check.
        return Math.ceil(
          Math.max(worstShortfallW, peakDemandW * STARTING_FLEET_SUPPLY_MARGIN),
        );
      });
      if (neededBackupW.every((watts) => watts === 0)) break;
      if (correction === 4)
        throw new Error(
          "We couldn't prepare a reliable starting grid for this location.",
        );
      backupW = backupW.map((watts, index) => watts + neededBackupW[index]);
      grids = buildGrids(false);
    }
    if (buildStartingGrid) grids = buildGrids(true);
  }
  const budgets = grids.map(
    (g) =>
      Math.max(...g.timeline.map((t) => t.demandW)) *
      MULTIPLAYER_LINK_BUDGET_FRACTION,
  );
  const edges: World["edges"] = [];
  const projects = new Map<string, ReturnType<typeof fixedIntertieProject>>();
  seats.forEach((a, i) =>
    seats.slice(i + 1).forEach((b, offset) => {
      const capacityW = Math.max(
        territorial ? 1000 : 0,
        Math.round(
          Math.min(budgets[i], budgets[i + 1 + offset]) /
            (seats.length - 1) /
            1000,
        ) * 1000,
      );
      const id = `${i}-${i + 1 + offset}`;
      const project = fixedIntertieProject({
        id: peerCorridorId(id),
        adjacentMarketId: b.id,
        name: b.name,
        routeType: "EXISTING",
        capacityW,
        buildCost: (capacityW * EDGE_COST_PER_W) / 2,
        annualOperatingCost:
          (capacityW * MULTIPLAYER_LINK_OPERATING_COST_PER_W) / 2,
        yearsToBuild: 0.5,
        ...PEER_CORRIDOR_DERATE,
      });
      projects.set(id, project);
      edges.push({
        id,
        a: a.id,
        b: b.id,
        capacityW: project.capacityW,
        annualOperatingCost: project.annualOperatingCost * 2,
        ratingW: territorial ? 0 : project.capacityW,
        flowW: 0,
        ...(territorial ? { disabled: true } : {}),
      });
    }),
  );
  grids.forEach((game, i) => {
    game.multiplayer!.peers = seats
      .filter((s) => s.id !== seats[i].id)
      .map((seat) => {
        const edge = edges.find(
          (e) =>
            [e.a, e.b].includes(seat.id) && [e.a, e.b].includes(seats[i].id),
        )!;
        const corridor = {
          ...projects.get(edge.id)!,
          adjacentMarketId: seat.id,
          name: seat.name,
        };
        if (!territorial) installPeerLine(game, corridor, 0);
        return {
          id: seat.id,
          name: seat.name,
          locationId: locations[seats.indexOf(seat)].id,
          corridor,
        };
      });
  });
  const world: World = {
    schema: 3,
    gameSchema: SAVE_SCHEMA_VERSION,
    rules: RULES,
    spec,
    outcomes: {},
    matchId,
    epoch,
    revision: 0,
    seats,
    grids,
    edges,
    selectedSpeeds: Object.fromEntries(seats.map((s) => [s.id, "PAUSED"])),
    activities: {},
    speed: "PAUSED",
    readyRequired: true,
    paused: true,
    reason: spec.buildStartingGrid ? "Building starting grids" : "Paused",
    ready: [],
    sequences: {},
    receipts: {},
    pricePerMWh: PEER_TRADE_MIN_PRICE_PER_MWH,
  };
  if (territorial) connectNeighbors(world, 0);
  return world;
}

function installPeerLine(
  game: GameType,
  corridor: ReturnType<typeof fixedIntertieProject>,
  minuteCreated: number,
) {
  game.transmission!.lines.push({
    id:
      game.transmission!.lines.reduce(
        (largest, line) => Math.max(largest, line.id),
        0,
      ) + 1,
    corridorId: corridor.id,
    name: corridor.name,
    capacityW: corridor.capacityW,
    buildCost: game.multiplayer?.territorial ? 0 : corridor.buildCost,
    annualOperatingCost: corridor.annualOperatingCost,
    yearsToBuildLeft: 0,
    minuteCreated,
    financed: false,
    loanAmountLeft: 0,
    loanMonthlyPayment: 0,
    interestRate: 0,
    currentFlowW: 0,
  });
}

/**
 * Resuming a save skips the tick that would finish an in-progress build, so its unaccrued
 * construction emissions would never reach the record. Book the remaining balance once, in the
 * resumed frame, where the completion tick would have put it. Settled lines and zero-cost links
 * book nothing.
 */
function settleCompletedLineEmissions(
  grid: GameType,
  line: TransmissionLineOperatingType,
) {
  const total = line.constructionKgco2eTotal;
  if (!total) return;
  const owed = total - (line.constructionKgco2eEmitted ?? 0);
  if (owed <= 0) return;
  line.constructionKgco2eEmitted = total;
  // The same frame the completion tick would have charged: the tick at the resumed minute.
  const now = getTimeFromTimeline(grid.date.minute, grid.timeline);
  if (!now) return;
  now.constructionKgco2e = (now.constructionKgco2e ?? 0) + owed;
  now.kgco2e += owed;
}

/** Install both ends before planning so the completion tick can carry power. */
function connectNeighbors(world: World, minute: number) {
  for (const edge of world.edges) {
    if (edge.crossing || !isActive(world, edge.a) || !isActive(world, edge.b))
      continue;
    const grids = [edge.a, edge.b].map(
      (id) => world.grids[world.seats.findIndex((seat) => seat.id === id)],
    );
    const crossing = multiplayerBorderConnection(grids[0], grids[1], minute);
    if (!crossing) continue;
    edge.crossing = crossing;
    edge.disabled = false;
    edge.ratingW = edge.capacityW;
    for (const game of grids) {
      const peer = game.multiplayer!.peers!.find(
        (p) => p.corridor.id === peerCorridorId(edge.id),
      )!;
      installPeerLine(game, peer.corridor, minute);
    }
  }
}

/** Commands run while paused too; the clock is the only thing pause stops. */
export function applyCommand(
  world: World,
  sender: string,
  envelope: CommandEnvelope,
  allowReady = true,
  now = 0,
): string | undefined {
  const previous = world.sequences[sender] || 0;
  const error = applyCommandOnce(world, sender, envelope, allowReady, now);
  syncClock(world);
  if ((world.sequences[sender] || 0) > previous)
    world.receipts[sender] = { sequence: envelope.sequence, error };
  return error;
}
function applyCommandOnce(
  world: World,
  sender: string,
  envelope: CommandEnvelope,
  allowReady: boolean,
  now: number,
): string | undefined {
  const index = world.seats.findIndex((s) => s.id === sender);
  if (
    index < 0 ||
    !envelope ||
    envelope.matchId !== world.matchId ||
    envelope.epoch !== world.epoch
  )
    return "This command belongs to another session";
  if (!Number.isSafeInteger(envelope.sequence) || envelope.sequence < 1)
    return "Invalid command sequence";
  const last = world.sequences[sender] || 0;
  if (envelope.sequence <= last)
    return world.receipts[sender]?.sequence === envelope.sequence
      ? world.receipts[sender]?.error
      : undefined;
  if (envelope.sequence !== last + 1)
    return "A command is missing; reconnect before continuing";
  world.sequences[sender] = envelope.sequence;
  world.revision++;
  const command = envelope.command;
  if (!command || typeof command !== "object") return "Invalid command";
  const game = world.grids[index];
  const building = !!game.multiplayer?.buildingStartingGrid;
  if (command.kind === "speed" || command.kind === "pause") {
    const speed = command.kind === "pause" ? "PAUSED" : command.speed;
    if (!validSpeed(speed)) return "Choose a valid game speed";
    if (world.readyRequired && speed !== "PAUSED" && !building) {
      const error = markReady(world, sender, allowReady, now);
      if (error) return error;
    }
    if (speed === "PAUSED" && building)
      withdrawStartingGridReady(world, sender, now);
    world.selectedSpeeds[sender] = speed;
    return;
  }
  if (command.kind === "activity") {
    if (command.reason !== null && !validActivityReason(command.reason))
      return "Invalid pause reason";
    if (command.reason === null) delete world.activities[sender];
    else world.activities[sender] = command.reason;
    return;
  }
  if (command.kind === "ready") {
    const error = markReady(world, sender, allowReady, now);
    if (!error && world.selectedSpeeds[sender] === "PAUSED")
      world.selectedSpeeds[sender] = "NORMAL";
    return error;
  }
  if (command.kind === "unready") {
    if (!building) return "The starting grid phase has ended";
    withdrawStartingGridReady(world, sender, now);
    world.selectedSpeeds[sender] = "PAUSED";
    return;
  }
  // A retired company can still change its speed or menus, but its grid no longer moves.
  if (!isActive(world, sender)) return "Your company's run has ended";
  if (building && world.ready.includes(sender))
    return "Clear your ready status to make more changes";
  if (command.kind === "action") {
    if (!isGameCommand(command.name)) return "That game action is unavailable";
    const name = command.name;
    // Recheck claims against the host ledger, including moves since the sender's last view.
    const checkingClaim =
      name === "acquireTile" ||
      (name === "buildFacility" &&
        !!game.multiplayer?.territorial &&
        (command.payload as { connectionQuoteKey?: unknown } | null)
          ?.connectionQuoteKey !== undefined);
    const quotingGame = checkingClaim
      ? {
          ...game,
          multiplayer: {
            ...game.multiplayer!,
            tileOwners: worldTileOwners(world),
          },
        }
      : game;
    if (
      world.spec.buildStartingGrid &&
      name === "buildFacility" &&
      typeof (command.payload as { reviewKey?: unknown } | null)?.reviewKey !==
        "string"
    )
      return "Review this project before building";
    const validation = validateGameCommand(quotingGame, name, command.payload);
    if ("error" in validation) return validation.error;
    const before = game.facilities.length;
    const reduced = reducer(
      quotingGame,
      commandAction(name, validation.payload),
    );
    const updated = commandResult(game, reduced);
    // Projection data is for the quote/reducer pass, never another persisted source of claims.
    world.grids[index] = checkingClaim
      ? {
          ...updated,
          multiplayer: {
            ...game.multiplayer!,
            territorial: updated.multiplayer!.territorial,
          },
        }
      : updated;
    if (
      name === "buildFacility" &&
      world.grids[index].facilities.length === before
    )
      return "Not enough cash or no site available";
    if (
      name === "acquireTile" &&
      world.grids[index].multiplayer?.territorial?.claims.length ===
        game.multiplayer?.territorial?.claims.length
    )
      return "This land tile is no longer available";
    if (checkingClaim && building) connectNeighbors(world, game.date.minute);
    return;
  }
  if (command.kind === "rate") {
    // The same range the single-player rate slider offers for this scenario and date.
    const scenario = getScenario(game.scenarioId, game.customScenario)!;
    const max = publicRateCap(
      scenario.dollarsPerkWh,
      game.date,
      game.startingYear,
      game.seed,
    );
    if (
      !Number.isFinite(command.value) ||
      command.value < 0 ||
      command.value > max
    )
      return `Choose a rate between ${formatMoneyFull(0, currencyForLocation(game.location, game.startingYear))} and ${formatMoneyFull(max, currencyForLocation(game.location, game.startingYear))}/kWh`;
    world.grids[index] = commandResult(
      game,
      reducer(game, delta({ dollarsPerkWh: command.value })),
    );
    return;
  }
  return "Unknown command";
}

export function stepWorld(world: World): void {
  syncClock(world);
  if (world.paused) return;
  const active = world.seats.flatMap((seat, i) =>
    isActive(world, seat.id) ? [i] : [],
  );
  const minute = world.grids[active[0]].date.minute;
  if (active.some((i) => world.grids[i].date.minute !== minute))
    throw new Error("Shared clock diverged");
  const endMinute = minute + TICK_MINUTES;
  if (
    world.spec.territorialVersion !== undefined &&
    active.some((i) => {
      const grid = world.grids[i];
      return grid.multiplayer!.territorial!.claims.some(
        (claim) => claimConnectionMinute(claim, grid.difficulty) === endMinute,
      );
    })
  )
    connectNeighbors(world, endMinute);
  world.pricePerMWh = Math.max(
    ...active.map((i) => basePeerTradePrice(currentTick(world.grids[i])!)),
  );
  const tradingPlan = (plan: PeerPlan, i: number) => {
    plan = { ...plan };
    const grid = world.grids[i];
    if (grid.transmission?.sellingRule === "NONE") plan.offerW = 0;
    if (grid.transmission?.buyingRule === "NONE") {
      plan.shortageW = 0;
      plan.storageChargeW = 0;
    }
    return plan;
  };
  // Resolve logos only on ticks when a peer line actually opens.
  let logos: UtilityLogoClaims | undefined;
  const companyName: CompanyName = (id) =>
    utilityLogoName((logos ??= worldUtilityLogos(world))[id]);
  const phases = world.grids.map((g, i) => {
    // A retired company neither buys nor sells; its frozen grid only keeps its seat.
    if (!active.includes(i))
      return {
        phase: undefined,
        plan: {
          offerW: 0,
          shortageW: 0,
          pricePerMWh: world.pricePerMWh,
          temperatureC: 0,
          solarIrradianceWM2: 0,
          emissionsAt: () => 0,
        },
      };
    g.multiplayer!.pricePerMWh = world.pricePerMWh;
    const phase = tickStatePhases(g, undefined, { companyName });
    const planned = phase.next();
    if (planned.done || !("offerW" in planned.value))
      throw new Error("A grid could not prepare its shared tick");
    return { phase, plan: tradingPlan(planned.value, i) };
  });
  // Construction advances during planning, so newly completed crossings can trade this tick.
  world.edges.forEach((edge) => {
    const lines = world.grids.flatMap(
      (g) =>
        g.transmission?.lines.filter(
          (l) => l.corridorId === peerCorridorId(edge.id),
        ) ?? [],
    );
    edge.disabled =
      lines.length !== 2 ||
      lines.some(
        (l) =>
          l.paused ||
          (world.spec.territorialVersion !== undefined &&
            l.yearsToBuildLeft > 0),
      ) ||
      !isActive(world, edge.a) ||
      !isActive(world, edge.b);
  });
  const settlements = clearPeerMarket(
    world.seats.map((s) => s.id),
    phases.map(({ plan }) => plan),
    world.edges,
  );
  phases.forEach(({ phase }, i) => {
    if (!phase) return;
    if (!phase.next(settlements[i]).done)
      throw new Error("A grid did not finish its shared settlement");
  });
  phases.forEach(({ phase }, i) => {
    if (!phase) return;
    const grid = world.grids[i];
    let capacity = currentTick(grid)!.transmissionCapacityW || 0;
    grid.transmission?.lines.forEach((line) => {
      const edgeId = edgeIdFromPeerCorridor(line.corridorId);
      const edge = world.edges.find((e) => e.id === edgeId);
      if (edge) {
        line.currentFlowW =
          edge.a === world.seats[i].id ? -edge.flowW : edge.flowW;
        capacity += edge.ratingW;
      }
    });
    currentTick(grid)!.transmissionCapacityW = capacity;
  });
  if (active.some((i) => world.grids[i].date.minute !== minute + TICK_MINUTES))
    throw new Error("Shared clock diverged");
  // A company whose run ended at this rollover retires: its clock, links and votes stop here.
  active.forEach((i) => {
    const seat = world.seats[i];
    const ending = world.grids[i].multiplayer!.ending;
    if (!ending) return;
    world.outcomes[seat.id] = ending;
    delete world.activities[seat.id];
    world.ready = world.ready.filter((id) => id !== seat.id);
    world.grids[i].transmission?.lines.forEach((line) => {
      line.currentFlowW = 0;
    });
  });
  if (world.spec.territorialVersion !== undefined)
    for (const edge of world.edges) {
      if (isActive(world, edge.a) && isActive(world, edge.b)) continue;
      edge.disabled = true;
      edge.ratingW = 0;
      edge.flowW = 0;
      for (const grid of world.grids) {
        const line = grid.transmission?.lines.find(
          (entry) => entry.corridorId === peerCorridorId(edge.id),
        );
        if (line) line.currentFlowW = 0;
      }
    }
  world.revision++;
  syncClock(world);
}

/** One row per company whose run has ended, for the co-op result table. */
function companyResults(
  world: World,
  companyName: CompanyName,
): CompanyResultType[] {
  return world.seats.flatMap((seat, i) => {
    const outcome = world.outcomes[seat.id];
    if (!outcome) return [];
    const grid = world.grids[i];
    const summary = summarizeHistory(grid.monthlyHistory);
    return [
      {
        ...outcome,
        id: seat.id,
        name: companyName(seat.id),
        score: companyScore(grid, summary),
        location: grid.location,
        cash: currentTick(grid)?.cash ?? 0,
        kgco2e: summary.kgco2e,
        reliability:
          summary.demandWh > 0 ? summary.supplyWh / summary.demandWh : 1,
        objectiveResults: cloneDeep(gameObjectiveResults(grid)),
      },
    ];
  });
}

/** Share derivations only within a synchronous publication. */
export function roomViewBuilder(world: World) {
  let branding: ReturnType<typeof roomBranding> | undefined;
  return (seatId: string): RoomView =>
    buildRoomView(world, seatId, (branding ??= roomBranding(world)));
}

function worldUtilityLogos(world: World): UtilityLogoClaims {
  return assignUtilityLogos(storyHash(world.matchId), world.seats);
}

function roomBranding(world: World) {
  const utilityLogos = worldUtilityLogos(world);
  const companyName: CompanyName = (id) => utilityLogoName(utilityLogos[id]);
  const active = activeSeats(world);
  const reason =
    active.length && !world.readyRequired
      ? clockReason(world, clockHolds(world, active), companyName)
      : world.reason;
  return {
    utilityLogos,
    companyName,
    reason,
    tileOwners: worldTileOwners(world, utilityLogos),
    results: companyResults(world, companyName),
  };
}

export function roomView(world: World, seatId: string): RoomView {
  return roomViewBuilder(world)(seatId);
}

function publicFacility(facility: FacilityOperatingType, seat: string) {
  return {
    seat,
    name: facility.name,
    peakW: facility.peakW,
    yearsToBuildLeft: facility.yearsToBuildLeft,
    ...(facility.yearsToBuildLeft > 0
      ? { yearsToBuild: facility.yearsToBuild }
      : {}),
    ...(facility.fuel !== undefined ? { fuel: facility.fuel } : {}),
    ...(facility.peakWh !== undefined ? { peakWh: facility.peakWh } : {}),
  };
}

function crossingForSeat(crossing: BorderConnection, edge: Edge, seat: string) {
  return seat === edge.a
    ? { here: crossing.a, there: crossing.b }
    : { here: crossing.b, there: crossing.a };
}

function buildRoomView(
  world: World,
  seatId: string,
  {
    tileOwners,
    utilityLogos,
    companyName,
    reason,
    results,
  }: ReturnType<typeof roomBranding>,
): RoomView {
  const index = world.seats.findIndex((s) => s.id === seatId);
  if (index < 0) throw new Error("Player is not in this match");
  const game = { ...world.grids[index] };
  const territorial = game.multiplayer?.territorial !== undefined;
  const peerLineNames = new Map(
    game.multiplayer?.peers?.map((peer) => [
      peer.corridor.id,
      companyName(peer.id),
    ]),
  );
  if (game.transmission) {
    game.transmission = {
      ...game.transmission,
      lines: game.transmission.lines.map((line) => {
        const name = peerLineNames.get(line.corridorId);
        return name ? { ...line, name } : line;
      }),
    };
  }
  game.multiplayer = {
    ...game.multiplayer!,
    seatOrder: world.seats.map(({ id }) => id),
    utilityLogos,
    peers: game.multiplayer!.peers?.map((peer) => {
      const other =
        world.grids[world.seats.findIndex((seat) => seat.id === peer.id)];
      const tick = currentTick(other)!;
      const edgeId = edgeIdFromPeerCorridor(peer.corridor.id);
      const edge = world.edges.find((e) => e.id === edgeId)!;
      const retired = !isActive(world, peer.id);
      const connected =
        !retired &&
        isActive(world, seatId) &&
        (!territorial || !!edge.crossing) &&
        [game, other].every((grid) =>
          grid.transmission?.lines.some(
            (line) =>
              line.corridorId === peer.corridor.id &&
              !line.paused &&
              line.yearsToBuildLeft <= 0 &&
              line.capacityW > 0 &&
              line.minuteCreated <= game.date.minute,
          ),
        );
      const crossing =
        edge.crossing ??
        (territorial && !retired && isActive(world, seatId)
          ? seatId === edge.a
            ? multiplayerBorderConnection(game, other)
            : multiplayerBorderConnection(other, game)
          : undefined);
      return {
        ...peer,
        name: companyName(peer.id),
        corridor: { ...peer.corridor, name: companyName(peer.id) },
        retired,
        connected,
        ratingW: retired ? 0 : edge.ratingW,
        availableSupplyW:
          retired || (territorial && !connected)
            ? 0
            : Math.max(0, tick.exportedW || 0, tick.supplyW - tick.demandW),
        ...(crossing && { border: crossingForSeat(crossing, edge, seatId) }),
        ...(edge.crossing && {
          endpoints: crossingForSeat(edge.crossing, edge, seatId),
        }),
      };
    }),
    results: results.length ? results : undefined,
    tileOwners,
    ...(territorial && {
      tileReservoirs: [
        ...new Set(
          world.grids.flatMap(
            ({ commissionedHydroSiteIds }) => commissionedHydroSiteIds,
          ),
        ),
      ],
      tileFacilities: Object.fromEntries(
        world.grids.flatMap((grid, owner) =>
          grid.facilities.flatMap((facility) => {
            const id = facility.tileId;
            const seat = world.seats[owner].id;
            return id && tileOwners[id]?.seat === seat
              ? [[id, publicFacility(facility, seat)]]
              : [];
          }),
        ),
      ),
    }),
    clock: {
      activeSpeed: world.speed,
      selectedSpeed: world.selectedSpeeds[seatId],
      reason,
      readyRequired: world.readyRequired,
      ready: world.ready.includes(seatId),
      ...(game.multiplayer!.buildingStartingGrid && {
        readyCount: world.ready.length,
        startingGridDeadline: world.startingGridDeadline,
      }),
      // Retired companies no longer hold the clock, so they leave the speed control.
      players: activeSeats(world).map((seat) => ({
        id: seat.id,
        name: companyName(seat.id),
        selectedSpeed: world.selectedSpeeds[seat.id],
        pauseReason:
          (pendingScenarioChoice(world.grids[world.seats.indexOf(seat)])
            ? "Choosing a response"
            : undefined) ||
          world.activities[seat.id] ||
          (world.readyRequired && !world.ready.includes(seat.id)
            ? "Paused"
            : undefined),
      })),
    },
  };
  return {
    // Filter host-only geography before cloning the seat's detached view.
    game: cloneGrid(game),
    speed: world.speed,
    readyRequired: world.readyRequired,
    disconnected: [],
    matchId: world.matchId,
    epoch: world.epoch,
    revision: world.revision,
    reason,
    ready: [...world.ready],
    lastSequence: world.sequences[seatId] || 0,
    receipt: world.receipts[seatId],
    grids: world.seats.map((seat) => ({
      seat: {
        ...seat,
        name: companyName(seat.id),
        utilityLogo: utilityLogos[seat.id],
      },
      selectedSpeed: world.selectedSpeeds[seat.id],
      pauseReason: world.activities[seat.id],
      ...(!isActive(world, seat.id) && { retired: true }),
    })),
  };
}

/** All grids and dispatch plans are saved together, at one structural version. */
export function checkpointWorld(world: World): World {
  return {
    ...world,
    commitments: world.grids.map(
      (g) => serializeCommitmentMetadata(g.timeline) || null,
    ),
  };
}

const INCOMPLETE_SAVE =
  "This co-op save is incomplete or uses an unsupported format. Your original save is preserved.";
const INVALID_GRIDS = "Multiplayer save contains invalid grids or connections";

/** Current structure, a playable match spec and a two-to-four player roster. */
function validRoster(world: World) {
  if (
    !world ||
    world.schema !== 3 ||
    world.rules !== RULES ||
    typeof world.matchId !== "string" ||
    !world.matchId ||
    typeof world.epoch !== "string" ||
    !world.epoch ||
    !Number.isFinite(world.pricePerMWh) ||
    world.pricePerMWh < 0 ||
    world.gameSchema !== SAVE_SCHEMA_VERSION ||
    !Array.isArray(world.seats) ||
    world.seats.length < 2 ||
    world.seats.length > 4 ||
    !world.seats.every(hasPersistedSeatFields) ||
    new Set(world.seats.map((s) => s.id)).size !== world.seats.length ||
    !validUtilityLogoRoster(world.seats)
  )
    return false;
  try {
    matchScenario(world.spec);
    return true;
  } catch {
    return false;
  }
}

const OUTCOMES = ["bankrupt", "fired", "completed"];
/** Every ended run belongs to a seat and records how and when it ended. */
function validOutcomes(world: World, ids: Set<string>) {
  return (
    !!world.outcomes &&
    typeof world.outcomes === "object" &&
    Object.entries(world.outcomes).every(
      ([id, ending]) =>
        ids.has(id) &&
        !!ending &&
        OUTCOMES.includes(ending.outcome) &&
        typeof ending.title === "string" &&
        ending.title.length <= 200 &&
        (ending.reason === undefined ||
          (typeof ending.reason === "string" && ending.reason.length <= 500)) &&
        Number.isSafeInteger(ending.month) &&
        ending.month >= 0,
    )
  );
}

/** Command bookkeeping, revision and one grid per seat with one link per pair. */
function validShape(world: World) {
  return (
    !!world.sequences &&
    typeof world.sequences === "object" &&
    !!world.receipts &&
    typeof world.receipts === "object" &&
    Number.isSafeInteger(world.revision) &&
    world.revision >= 0 &&
    Array.isArray(world.grids) &&
    world.grids.length === world.seats.length &&
    Array.isArray(world.edges) &&
    world.edges.length === (world.seats.length * (world.seats.length - 1)) / 2
  );
}

/** Every grid plays the match's scenario for its seat; companies still playing share a clock. */
function validGridHeaders(world: World) {
  const { scenario, location, regionalLocations } = matchScenario(world.spec);
  if (regionalLocations && regionalLocations.length !== world.grids.length)
    return false;
  const building = world.grids[0]?.multiplayer?.buildingStartingGrid;
  if (
    building !== undefined &&
    (building !== true ||
      !world.spec.buildStartingGrid ||
      !world.readyRequired ||
      !world.paused ||
      world.speed !== "PAUSED" ||
      Object.keys(world.outcomes).length ||
      !Array.isArray(world.ready) ||
      world.ready.length >= world.seats.length ||
      new Set(world.ready).size !== world.ready.length ||
      world.ready.some((id) => !world.seats.some((seat) => seat.id === id)))
  )
    return false;
  const deadline = world.startingGridDeadline;
  if (
    deadline !== undefined &&
    (!building ||
      !world.ready.length ||
      !Number.isSafeInteger(deadline) ||
      deadline < STARTING_GRID_COUNTDOWN_MS)
  )
    return false;
  const clock = world.grids.find((g, i) => !world.outcomes?.[world.seats[i].id])
    ?.date?.minute;
  return world.grids.every(
    (g, i) =>
      !!g?.multiplayer &&
      g.multiplayer.buildingStartingGrid === building &&
      (!building ||
        g.date?.minute ===
          ((scenario.startingMonth ?? 1) - 1) * MINUTES_PER_MONTH) &&
      g.scenarioId === world.spec.scenarioId &&
      g.difficulty === world.spec.difficulty &&
      JSON.stringify(g.customScenario) ===
        JSON.stringify(world.spec.customScenario) &&
      g.startingYear === scenario.startingYear &&
      JSON.stringify(g.location) ===
        JSON.stringify(regionalLocations?.[i] ?? location) &&
      g.multiplayer.seat === world.seats[i].id &&
      g.seed === world.grids[0].seed &&
      !!g.timeline?.length &&
      Number.isFinite(g.date?.minute) &&
      (world.outcomes?.[world.seats[i].id]
        ? clock === undefined || g.date.minute <= clock
        : g.date.minute === clock) &&
      Number.isFinite(currentTick(g)?.cash),
  );
}

function validClock(world: World, ids: Set<string>) {
  return (
    !!world.selectedSpeeds &&
    typeof world.selectedSpeeds === "object" &&
    Object.keys(world.selectedSpeeds).length === ids.size &&
    world.seats.every((s) => validSpeed(world.selectedSpeeds[s.id])) &&
    Object.keys(world.selectedSpeeds).every((id) => ids.has(id)) &&
    !!world.activities &&
    typeof world.activities === "object" &&
    Object.entries(world.activities).every(
      ([id, reason]) => ids.has(id) && validActivityReason(reason),
    )
  );
}

function validReceipts(world: World, ids: Set<string>) {
  return (
    Object.entries(world.sequences).every(
      ([id, sequence]) =>
        ids.has(id) && Number.isSafeInteger(sequence) && sequence >= 0,
    ) &&
    Object.entries(world.receipts).every(
      ([id, receipt]) =>
        ids.has(id) &&
        !!receipt &&
        Number.isSafeInteger(receipt.sequence) &&
        receipt.sequence >= 0 &&
        (receipt.error === undefined || typeof receipt.error === "string"),
    )
  );
}

/** A saved grid is a valid single-player save plus exactly this match's peer links. */
function validGrid(world: World, initial: World, i: number) {
  const g = world.grids[i];
  const outcome = world.outcomes[world.seats[i].id];
  const ending = g.multiplayer?.ending;
  if (
    ending !== undefined &&
    (!outcome ||
      ending?.outcome !== outcome.outcome ||
      ending.title !== outcome.title ||
      ending.month !== outcome.month ||
      ending.reason !== outcome.reason)
  )
    return false;
  const transmission = g.transmission;
  if (
    !transmission ||
    transmission.acceptedAgreements !== undefined ||
    transmission.agreementAccounts !== undefined ||
    transmission.agreementDispatchOrder !== undefined
  )
    return false;
  const scenario = getScenario(g.scenarioId, g.customScenario)!;
  const territorial = world.spec.territorialVersion !== undefined;
  const expectedConnections = initial.grids[i].transmission!.lines.filter(
    (line) => !territorial || !isPeerCorridorId(line.corridorId),
  );
  const constructedPeerCorridors = territorial
    ? world.edges.flatMap((edge) =>
        edge.crossing &&
        (edge.a === g.multiplayer?.seat || edge.b === g.multiplayer?.seat)
          ? [peerCorridorId(edge.id)]
          : [],
      )
    : [];
  const lineCount =
    expectedConnections.length + constructedPeerCorridors.length;
  // Published matches can still carry debt from a paid crossing. Keep those
  // original project terms, but validate automatic links as zero-cost assets.
  const context = accessContextForGame(g);
  if (
    territorial &&
    Array.isArray(context.peers) &&
    Array.isArray(transmission.lines)
  ) {
    context.peers = context.peers.map((peer) =>
      transmission.lines.some(
        (line) =>
          line?.corridorId === peer?.corridor?.id && line?.buildCost === 0,
      )
        ? {
            ...peer,
            corridor: {
              ...peer.corridor,
              buildCost: 0,
              yearsToBuild: 0,
              constructionKgco2eTotal: 0,
            },
          }
        : peer,
    );
  }
  // Read from the full grid: the single-player copy below drops its place on the shared board.
  const territorySites = multiplayerOwnedTileIds(g).flatMap((id) => {
    const tile = multiplayerTerritoryTile(g, id);
    return [tile?.hydroSiteId, tile?.inheritedDam?.hydroSiteId].filter(
      (siteId): siteId is string => siteId !== undefined,
    );
  });
  return (
    !!parseSave(
      serializeSave({
        ...g,
        multiplayer: undefined,
        ...(territorial && {
          facilities: g.facilities.map((facility) => ({
            ...facility,
            tileId: undefined,
          })),
        }),
        transmission: intertiesEnabledForScenario(scenario, g.location)
          ? {
              buyingRule: g.transmission!.buyingRule,
              sellingRule: g.transmission!.sellingRule,
              lines: [],
            }
          : undefined,
      }),
      territorySites,
    ) &&
    g.multiplayer?.peers?.length === world.seats.length - 1 &&
    g.transmission?.lines.length === lineCount &&
    new Set(g.multiplayer.peers.map((peer) => peer.id)).size ===
      world.seats.length - 1 &&
    new Set(g.transmission.lines.map((line) => line.corridorId)).size ===
      lineCount &&
    new Set(g.transmission.lines.map((line) => line.id)).size === lineCount &&
    g.multiplayer.peers.every((peer) => {
      const expected = initial.grids[i].multiplayer!.peers!.find(
        (p) => p.id === peer.id,
      );
      return (
        !!expected &&
        peer.name === expected.name &&
        peer.locationId === expected.locationId &&
        !!peer.corridor &&
        [
          peer.corridor.capacityW,
          peer.corridor.buildCost,
          peer.corridor.annualOperatingCost,
        ].every((n) => Number.isFinite(n) && n >= 0) &&
        peer.corridor.capacityW > 0 &&
        (!territorial ||
          Object.keys(peer).length === Object.keys(expected).length) &&
        Object.keys(peer.corridor).length ===
          Object.keys(expected.corridor).length &&
        Object.entries(expected.corridor).every(
          ([key, value]) =>
            (!territorial &&
              ["capacityW", "buildCost", "annualOperatingCost"].includes(
                key,
              )) ||
            peer.corridor[key as keyof typeof peer.corridor] === value,
        )
      );
    }) &&
    g.transmission.lines.every(
      (line) =>
        (expectedConnections.some(
          (expected) => expected.corridorId === line.corridorId,
        ) ||
          constructedPeerCorridors.includes(line.corridorId)) &&
        validTransmissionLine(line, context),
    )
  );
}

/** One link per distinct pair of seats, flowing within its rating. */
function validEdges(world: World, ids: Set<string>, initial: World) {
  const pairs = new Set<string>();
  return world.edges.every((edge) => {
    if (!edge || typeof edge !== "object") return false;
    const territorial = world.spec.territorialVersion !== undefined;
    const pair = [edge.a, edge.b].sort().join(":");
    const expected = initial.edges.find((e) => e.id === edge.id);
    const endpoints = [edge.a, edge.b].map(
      (id) => world.grids[world.seats.findIndex((s) => s.id === id)],
    );
    const corridors = endpoints.map(
      (grid) =>
        grid?.multiplayer?.peers?.find(
          (peer) => peer.corridor.id === peerCorridorId(edge.id),
        )?.corridor,
    );
    const lines = endpoints.map((grid) =>
      grid?.transmission?.lines.find(
        (line) => line.corridorId === peerCorridorId(edge.id),
      ),
    );
    const unbuilt = territorial && !edge.crossing;
    if (
      "proposal" in edge ||
      !expected ||
      pair !== [expected.a, expected.b].sort().join(":") ||
      corridors.some((corridor) => !corridor) ||
      !(["capacityW", "buildCost", "annualOperatingCost"] as const).every(
        (key) => corridors[0]?.[key] === corridors[1]?.[key],
      ) ||
      !ids.has(edge.a) ||
      !ids.has(edge.b) ||
      edge.a === edge.b ||
      pairs.has(pair) ||
      !Number.isFinite(edge.capacityW) ||
      edge.capacityW <= 0 ||
      !Number.isFinite(edge.ratingW) ||
      edge.ratingW < 0 ||
      edge.ratingW > edge.capacityW ||
      !Number.isFinite(edge.flowW) ||
      Math.abs(edge.flowW) > edge.ratingW + 1 ||
      !Number.isFinite(edge.annualOperatingCost) ||
      edge.annualOperatingCost < 0
    )
      return false;
    if (unbuilt) {
      if (
        lines.some(Boolean) ||
        edge.capacityW !== expected.capacityW ||
        edge.annualOperatingCost !== expected.annualOperatingCost
      )
        return false;
    } else if (
      lines.some((line) => !line) ||
      edge.capacityW !== Math.min(...lines.map((line) => line!.capacityW)) ||
      edge.annualOperatingCost !==
        lines.reduce((sum, line) => sum + line!.annualOperatingCost, 0)
    )
      return false;
    if (
      territorial
        ? !validTerritorialCrossing(world, edge, expected, endpoints)
        : edge.crossing !== undefined
    )
      return false;
    pairs.add(pair);
    return true;
  });
}

/** Reattach each grid's saved dispatch plans to the restored timeline. */
function restoreCommitments(world: World, result: World) {
  if (
    !Array.isArray(world.commitments) ||
    world.commitments.length !== world.grids.length
  )
    throw new Error("Multiplayer save is missing its dispatch plans");
  world.commitments.forEach((saved, i) => {
    if (saved === null) return;
    if (!validCommitmentMetadata(saved, result.grids[i].timeline.length))
      throw new Error("Multiplayer save has invalid dispatch plans");
    restoreCommitmentMetadata(result.grids[i].timeline, saved);
  });
  delete result.commitments;
}

/**
 * Hands each saved company to the player resuming it, in saved order. Every reference to a
 * seat's id or name moves with it, so the result validates as though it had been saved so.
 */
function reassignSeats(world: World, seats: Seat[]) {
  if (
    seats.length !== world.seats.length ||
    new Set(seats.map((s) => s.id)).size !== seats.length ||
    !seats.every(
      (s) =>
        /^[a-zA-Z0-9-]{1,64}$/.test(s?.id) &&
        typeof s.name === "string" &&
        s.name.length <= 200,
    )
  )
    throw new Error("Every saved company needs one player");
  const ids = new Map(world.seats.map((seat, i) => [seat.id, seats[i].id]));
  const id = (old: string) => ids.get(old) ?? old;
  const rekey = <T>(record: Record<string, T>) =>
    Object.fromEntries(Object.entries(record).map(([k, v]) => [id(k), v]));
  world.seats = seats.map(({ id, name }, index) => {
    const { utilityLogo } = world.seats[index];
    return { id, name, ...(utilityLogo && { utilityLogo }) };
  });
  const names = new Map(world.seats.map((seat) => [seat.id, seat.name]));
  world.outcomes = rekey(world.outcomes);
  world.selectedSpeeds = rekey(world.selectedSpeeds);
  world.activities = rekey(world.activities);
  world.ready = world.ready.map(id);
  world.edges.forEach((edge) => {
    edge.a = id(edge.a);
    edge.b = id(edge.b);
  });
  world.grids.forEach((grid) => {
    const multiplayer = grid.multiplayer!;
    multiplayer.seat = id(multiplayer.seat);
    multiplayer.peers?.forEach((peer) => {
      const line = grid.transmission?.lines.find(
        (l) => l.corridorId === peer.corridor.id,
      );
      peer.id = id(peer.id);
      peer.name = names.get(peer.id)!;
      peer.corridor.adjacentMarketId = peer.id;
      peer.corridor.name = peer.name;
      if (line) line.name = peer.name;
    });
  });
}

/** Validate and detach a live checkpoint without changing its epoch or player state. */
export function hydrateWorld(value: unknown): World {
  savedMatchSpec(value);
  const world = upgradeTerritoryWorld(value) as World;
  const ids = new Set(world?.seats?.map?.((s) => s?.id));
  if (
    !validRoster(world) ||
    !validShape(world) ||
    !validOutcomes(world, ids) ||
    !validGridHeaders(world)
  )
    throw new Error(INCOMPLETE_SAVE);
  if (!validClock(world, ids))
    throw new Error(
      "Multiplayer save contains invalid player speeds or pauses",
    );
  if (!validReceipts(world, ids))
    throw new Error("Multiplayer save contains invalid command receipts");
  const initial = createWorld(
    world.spec,
    world.seats,
    world.matchId,
    world.epoch,
    world.grids[0].multiplayer?.territorial?.regionalOpening?.backupW,
  );
  const result = cloneDeep(world);
  // Older matches only stored inherited dam records during custom grid setup.
  if (!world.spec.buildStartingGrid) {
    result.grids.forEach(({ multiplayer }, index) => {
      const state = multiplayer?.territorial;
      const inherited =
        initial.grids[index].multiplayer?.territorial?.inheritedDams;
      if (state && inherited && !Object.hasOwn(state, "inheritedDams"))
        state.inheritedDams = inherited;
    });
  }
  // Published matches predate the tile construction timer, so every legacy claim
  // developed its tile on its own minute, whether it was made in setup or after Ready.
  // Resume them all completed, and keep the legacy stamp on the receipt so a resumed
  // world that saves again still validates; new claims still take the normal delay.
  if (world !== value) {
    result.grids.forEach(({ multiplayer }) => {
      const claims = multiplayer?.territorial?.claims;
      if (!Array.isArray(claims)) return;
      for (const claim of claims) {
        if (claim) {
          claim.setup = true;
          claim.legacy = true;
        }
      }
    });
  }
  if (!validTerritorialOwnership(result, initial))
    throw new Error(INVALID_GRIDS);
  if (world !== value && world.spec.territorialVersion !== undefined) {
    // Prior releases allowed instant claims and paid proposals. Retain booked
    // loans and operating flows, discard unsigned offers and open eligible borders.
    for (const edge of result.edges) {
      if (!edge || typeof edge !== "object") throw new Error(INVALID_GRIDS);
      if ("proposal" in edge) {
        delete edge.proposal;
        delete edge.crossing;
      }
      if (!edge.crossing) continue;
      for (const grid of result.grids) {
        const line = grid.transmission?.lines.find(
          (l) => l.corridorId === peerCorridorId(edge.id),
        );
        if (line && line.yearsToBuildLeft > 0) {
          line.yearsToBuildLeft = 0;
          settleCompletedLineEmissions(grid, line);
          if (isActive(result, edge.a) && isActive(result, edge.b)) {
            edge.disabled = false;
            edge.ratingW = edge.capacityW;
          }
        }
      }
    }
    connectNeighbors(
      result,
      result.grids.find((g) => isActive(result, g.multiplayer!.seat))?.date
        .minute ?? 0,
    );
  }
  if (
    // A malformed territorial edge must be rejected before deriving any per-company line list.
    !world.edges.every((edge) => edge && typeof edge === "object") ||
    !result.grids.every((_grid, i) => validGrid(result, initial, i)) ||
    !validEdges(result, ids, initial)
  )
    throw new Error(INVALID_GRIDS);
  // Some checkpoints record retirement only in the world's seat outcomes.
  result.grids.forEach((grid) => {
    const multiplayer = grid.multiplayer!;
    const outcome = result.outcomes[multiplayer.seat];
    if (outcome) multiplayer.ending = outcome;
  });
  restoreCommitments(world, result);
  return result;
}

export function restoreWorld(
  value: unknown,
  epoch: string,
  seats?: Seat[],
): World {
  const result = hydrateWorld(value);
  if (seats) reassignSeats(result, seats);
  result.epoch = epoch;
  // A restored renderer starts on the grid view, so prior menus cannot keep it stuck paused.
  result.activities = {};
  result.selectedSpeeds = Object.fromEntries(
    result.seats.map((seat) => [seat.id, "PAUSED"]),
  );
  pauseWorld(
    result,
    result.grids[0].multiplayer?.buildingStartingGrid
      ? "Building starting grids"
      : "Paused",
  );
  result.sequences = {};
  result.receipts = {};
  return result;
}

function worldTileOwners(
  world: World,
  utilityLogos: UtilityLogoClaims = worldUtilityLogos(world),
): NonNullable<NonNullable<GameType["multiplayer"]>["tileOwners"]> {
  return Object.fromEntries(
    world.grids.flatMap((grid, index) => {
      const seatId = world.seats[index].id;
      // A retired company's clock is frozen, so its unfinished connections
      // never finish: project its tiles as owned but unconnected.
      const pending = isActive(world, seatId)
        ? pendingTileConnections(grid)
        : new Map();
      return multiplayerOwnedTileIds(grid).map((id) => [
        id,
        {
          seat: seatId,
          name: utilityLogoName(utilityLogos[seatId]),
          ...(pending.has(id) && { connection: pending.get(id) }),
        },
      ]);
    }),
  );
}

/** Recognized published worlds follow ordered migrations; arbitrary runtime identities never do. */
function upgradeTerritoryWorld(value: unknown): unknown {
  const old = value as Partial<World> | null;
  const publishedOnline =
    typeof old?.rules === "string" &&
    Object.hasOwn(publishedOnlineRules, old.rules) &&
    old.gameSchema ===
      publishedOnlineRules[old.rules as keyof typeof publishedOnlineRules];
  if (
    !old ||
    old.schema !== 3 ||
    !publishedOnline ||
    !Array.isArray(old.grids) ||
    !old.grids.every((grid) => grid && typeof grid === "object")
  )
    return value;
  const result = cloneDeep(old) as World;
  if (old.gameSchema === 30 && Array.isArray(result.seats)) {
    for (const seat of result.seats) {
      if (seat && isRetiredUtilityLogo(seat.utilityLogo))
        delete seat.utilityLogo;
    }
  }
  for (let i = 0; i < result.grids.length; i++) {
    const upgraded = upgradeSave({
      schemaVersion: old.gameSchema,
      game: result.grids[i],
    });
    if (!upgraded) return value;
    result.grids[i] = upgraded.game as GameType;
  }
  result.gameSchema = SAVE_SCHEMA_VERSION;
  result.rules = RULES;
  return result;
}
/** Check the envelope before the worker attempts to load another version's scenario data. */
export function savedMatchSpec(value: unknown): MatchSpec {
  const raw = upgradeTerritoryWorld(value) as {
    schema?: number;
    gameSchema?: number;
    spec?: MatchSpec;
    rules?: string;
  } | null;
  if (
    !raw?.spec ||
    raw.schema !== 3 ||
    raw.gameSchema !== SAVE_SCHEMA_VERSION ||
    raw.rules !== RULES ||
    (raw.spec.territorialVersion !== undefined &&
      !isTerritorialMapVersion(raw.spec.territorialVersion))
  )
    throw new Error(INCOMPLETE_SAVE);
  matchScenario(raw.spec);
  return raw.spec;
}
