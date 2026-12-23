import { reviewedRenewal, renewalTerms } from "../helpers/FacilityRenewal";
import { openingMunicipalities } from "../helpers/RegionalMap";
import { purchaseRegionalConnection } from "../helpers/RegionalConnections";
import { expandFacility, cancelFacilityExpansion } from "./GameActions";
import {
  createMultiplayerTerritory,
  type TerritorialState,
  multiplayerClaimQuote,
  multiplayerClaimReceipt,
} from "../helpers/MultiplayerTerritory";
import { currencyForLocation } from "../helpers/Currency";
import {
  LEGACY_CAMPAIGN_ID,
  LEGACY_GENERATIONS,
  legacyGenerationTitle,
  isLegacyCampaignScenario,
} from "../data/LegacyCampaign";
import { initializeLegacyCampaign } from "../helpers/LegacyCampaign";
import { utilityMarketFor } from "../helpers/UtilityMarket";
import { canUseRegionalContracts } from "../helpers/RegionalPowerContracts";
import {
  acquireUtility,
  acceptPowerAgreement,
  acquireTile,
} from "./GameActions";
import {
  acceptAgreement,
  movedAgreementOrder,
} from "../helpers/PowerAgreements";
import {
  matchesStartingFacility,
  startingFacilitySearch,
  startingFacilityQuote,
} from "../helpers/StartingFacilities";
import { validScenarioMod } from "../helpers/ScenarioMod";
import {
  scenarioRules,
  needsObjectiveEnergyMeters,
  isOfficialCatalogRules,
} from "../helpers/ScenarioRules";
import { canonicalRuleJson } from "../helpers/RuleIdentity";
import { getScenarioLocation } from "../helpers/Locations";
import { getStartingCustomers } from "../data/LocationProfiles";
import { desktopSimulationHooks } from "../achievements/SimulationHooks";
import {
  accessContextForGame,
  effectiveCorridor,
} from "../data/IntertieAccess";
import { beginIntertieStress } from "./GameActions";
import {
  getHydroInventoryKey,
  resolveStartingHydroSites,
} from "../data/HydroSites";
import { captureRunIdentity, validRunIdentity } from "../helpers/RunIdentity";
import { launchRun } from "./GameActions";
import { validInvitation } from "../helpers/ChallengeInvitation";
import { initializeGameObjectiveProgress } from "../helpers/ObjectiveRules";
import { chooseScenarioResponse } from "./GameActions";
import { landmarkFleet, landmarkPlant } from "../helpers/LandmarkPlants";
import { pendingScenarioChoice } from "../helpers/ScenarioChoices";
import { schedulePolicy, cancelPolicy } from "./GameActions";
import type { AppDispatch } from "../Store";
import cloneDeep from "lodash.clonedeep";
import {
  createSlice,
  current,
  original,
  PayloadAction,
} from "@reduxjs/toolkit";
import {
  deriveExpandedSummary,
  getDateFromMinute,
  getTimeFromTimeline,
  scenarioOpeningMinute,
  summarizeTimeline,
} from "../helpers/DateTime";
import {
  facilityPermanentlyShutdown,
  getCreditInputs,
  getCreditPremium,
  purchaseTerms,
} from "../helpers/Financials";
import { getPrimeRate } from "../data/Economy";
import { CUSTOMER_MARKET_MULTIPLIER } from "../helpers/Customers";
import { formatMoneyConcise } from "../helpers/Format";
import { newSeed } from "../helpers/Math";
import { getTerrainModifiers } from "../helpers/TerrainModifiers";
import { fleetCapacity } from "../helpers/Debrief";
import { recordMeaningfulDecision } from "../helpers/MeaningfulDecisions";
import {
  emptyTransmissionState,
  intertiesEnabledForScenario,
} from "../data/AdjacentMarkets";
import {
  FORECASTING_HEAT_WAVE_KEY,
  FORECASTING_HEAT_WAVE_MONTH,
} from "../data/OfficialScenarioRules";
import { isSoloRegionalGame, soloMapVersion } from "../helpers/SoloMapVersion";
import {
  INTEREST_RATE_YEARLY,
  LOCATIONS,
  WEATHER_DEPENDENT_FUELS,
} from "../Constants";
import { GENERATORS, STORAGE } from "../data/Facilities";
import {
  copyCommitmentMetadata,
  hasPreparedGeneratorCommitment,
} from "../helpers/Commitment";
import { FORECASTING_TUTORIAL_ID } from "../data/TutorialConstruction";
import {
  CUSTOM_SCENARIO_ID,
  FINANCES_TUTORIAL_ID,
  getScenario,
  getTutorialStep,
  SCENARIOS,
} from "../data/Scenarios";
import {
  start,
  loaded,
  quit,
  resume,
  multiplayerSnapshot,
} from "./GameActions";
import { takeLiveTickReceipt } from "../LiveTick";
import {
  DifficultyType,
  FacilityOperatingType,
  FacilityShoppingType,
  GameEventType,
  LocationType,
  GameType,
  MonthlyHistoryType,
  ScenarioFacilityType,
  ScenarioType,
  SpeedType,
  TickPresentFutureType,
  RenewFacilityAction,
  RetrofitFacilityAction,
  BuyingRuleType,
  SellingRuleType,
} from "../Types";
import {
  tickWorkingState,
  tickWorkingStateStep,
  adoptTickWorkingState,
} from "../engine/Tick";
import { facilityCompletionsSince, logGameEvent } from "../engine/Notices";
import { normalizeRateDelta, canFollowInflation } from "../engine/Rates";
import {
  generateNewTimeline,
  preRollOpeningSupply,
  reforecastSupply,
} from "../engine/Forecast";
import {
  buildFacilityHelper,
  type BuildFacilityAction,
  applyBuildFacility,
  applySellFacility,
  applyTogglePauseFacility,
  type ReprioritizeAction,
  applyReprioritizeFacility,
  applyExpandFacility,
  applyCancelFacilityExpansion,
} from "../engine/Projects";
import { reforecastDemand, reforecastWeatherAndPrices } from "../engine/Demand";
import { refreshInterestRate } from "../engine/Finance";
import { updateWorldEvents, openingRuleTransactions } from "../engine/Stories";
import {
  resolveAutomaticScenarioChoices,
  applyScenarioResponse,
} from "../engine/Decisions";
import { currentFuelCosts } from "../engine/FuelCosts";
import { nextLegacyTermOpening } from "../engine/Campaign";
import {
  type BuildTransmissionLineAction,
  applyBuildTransmissionLine,
  applyCancelTransmissionLine,
  applyTogglePauseTransmissionLine,
  applyTradingRule,
} from "../engine/Interties";
import {
  recordRetrofitTransaction,
  applyRetrofitFacility,
  applyCancelRetrofit,
} from "../engine/Upgrades";
import { applyAcquireUtility } from "../engine/Acquisition";
import { applyPolicyEdit } from "../engine/Programs";

// The engine owns these. They stay importable from the reducer because tests and screens
// already import them from here; new code should import from src/engine directly. Keep the
// Previews exports: they hold Previews.ts in the run-compatibility graph (scripts/run-compatibility.js).
export { facilityCompletionsSince } from "../engine/Notices";
export { logFuelCrossovers } from "../engine/FuelCosts";
export { recordExpansionMilestones } from "../engine/Notices";
export { applyAcquireUtility } from "../engine/Acquisition";
export type { UtilityAcquisitionPreview } from "../engine/Previews";
export { previewUtilityAcquisition } from "../engine/Previews";
export { previewFacilityBuild } from "../engine/Previews";
export type { BuildComparison } from "../engine/Previews";
export { previewBuildComparison } from "../engine/Previews";
export { previewCoalRepowerImpact } from "../engine/Previews";
export { nextLegacyTermOpening } from "../engine/Campaign";
export type { CompletedMonthObserver } from "../engine/WorkingState";
export { tickState } from "../engine/Tick";
export { tickStatePhases } from "../engine/Tick";
export { generateResourceForecast } from "../engine/Demand";
export { basePeerTradePrice } from "../engine/DispatchPlan";
export { peerTradePrice } from "../engine/DispatchPlan";
export { forecastMonthClosingTimelineAtCustomerRate } from "../engine/Forecast";
export { forecastMonthClosingCashAtCustomerRate } from "../engine/Forecast";
export { generateNewTimeline } from "../engine/Forecast";
export { generateForecastTimeline } from "../engine/Forecast";
export { openStartingGrid } from "../engine/Forecast";

interface NewGameAction {
  facilities: ScenarioFacilityType[];
  cash: number;
  customers: number;
  location: LocationType;
  startingInterties?: ScenarioType["startingInterties"];
  seed?: number; // Omitted in normal play; pin it to get a reproducible run (headless sim, bug repros)
  territorialStart?: Pick<
    TerritorialState,
    "seatIndex" | "seatCount" | "version" | "regionalOpening"
  >;
}

const initialGame: GameType = {
  seed: newSeed(),
  scenarioId: 0,
  location: LOCATIONS["SF"],
  difficulty: "Employee",
  speed: "PAUSED",
  inGame: false,
  feePerKgCO2e: 0, // Start on easy mode
  dollarsPerkWh: 0.07,
  customerMarketSize: 0,
  customerRate: 0.07,
  startingDemandScale: 1,
  loadAdditions: [],
  // Placeholders until initGame prices the company against the year it actually starts in. The
  // new game screens read these before any economic data has been loaded.
  interestRate: INTEREST_RATE_YEARLY,
  creditPremium: 1,
  tutorialStep: -1, // Not set to 0 until after card transition, so that the target element exists
  commissionedHydroSiteIds: [],
  facilities: [] as FacilityOperatingType[],
  startingYear: 2020,
  date: getDateFromMinute(0, 2020),
  timeline: [] as TickPresentFutureType[],
  monthlyHistory: [] as MonthlyHistoryType[],
  eventLog: [] as GameEventType[],
  reportedEventKeys: [],
  eventLogReadThroughId: 0,
  worldEvents: { active: [], occurrences: [], checkedKeys: [] },
  transmission: emptyTransmissionState(),
  meaningfulDecisions: [],
  meaningfulDecisionGateWaived: false,
};

export const gameSlice = createSlice({
  name: "game",
  initialState: initialGame,
  reducers: {
    tick: (state, action: PayloadAction<boolean | undefined>) => {
      const live = takeLiveTickReceipt(action);
      if (!state.inGame || state.speed === "PAUSED" || state.multiplayer)
        return;
      const steps = live?.steps ?? 1;
      if (!steps) return;
      const lessonPauseMinute =
        state.tutorialStep >= 0
          ? getTutorialStep(state)?.pauseAtMinute?.(state)
          : undefined;
      // Catch-up ticks share one private state. Snapshotting the modified draft again for every
      // step recursively copied the whole forecast and fleet, magnifying a dropped frame into
      // a more expensive next frame.
      const snapshot = current(state);
      const working = tickWorkingState(snapshot);
      for (let i = 0; i < steps; i++) {
        const previousEventId = working.eventLog[0]?.id ?? 0;
        const verdict = tickWorkingStateStep(working, undefined, { live });
        if (live && verdict && verdict.outcome !== "inProgress")
          live.verdict = verdict;
        if (
          lessonPauseMinute !== undefined &&
          working.date.minute >= lessonPauseMinute
        )
          working.speed = "PAUSED";
        if (
          action.payload &&
          working.eventLog[0]?.id !== previousEventId &&
          facilityCompletionsSince(working.eventLog, previousEventId).length
        ) {
          working.speed = "PAUSED";
        }
        if (!working.inGame || (working.speed as SpeedType) === "PAUSED") break;
        // Publish the closing tick before the live result dialog pauses the clock.
        if (verdict && verdict.outcome !== "inProgress") break;
      }

      adoptTickWorkingState(state, snapshot, working);
    },
    delta: (state, action: PayloadAction<Partial<GameType>>) => {
      // Mutate the draft for a partial merge; Immer rejects mutating and replacing it together.
      const {
        policies: _policies,
        policyPause: _policyPause,
        scenarioChoicePause: _scenarioChoicePause,
        objectiveProgress: _objectiveProgress,
        campaign: _campaign,
        rulesChanged: _rulesChanged,
        ...payload
      } = action.payload;
      if (
        state.runIdentity &&
        [
          "seed",
          "difficulty",
          "scenarioId",
          "customScenario",
          "location",
          "storyEffectsDisabled",
          "weatherHazardsDisabled",
          "meaningfulDecisionGateWaived",
        ].some((key) =>
          Object.prototype.hasOwnProperty.call(action.payload, key),
        )
      ) {
        state.runIdentity = undefined;
      }
      normalizeRateDelta(state, payload);
      const rateBefore = state.dollarsPerkWh;
      Object.assign(state, payload);
      const rateChanged =
        typeof payload.dollarsPerkWh === "number" &&
        Number.isFinite(payload.dollarsPerkWh) &&
        payload.dollarsPerkWh >= 0 &&
        payload.dollarsPerkWh !== rateBefore;
      if (rateChanged) {
        recordMeaningfulDecision(state, {
          lever: "rate",
          label: "Set the customer electricity rate",
          kind: "rate",
          before: String(rateBefore),
          after: String(payload.dollarsPerkWh),
        });
      }
    },
    initGame: (state, action: PayloadAction<NewGameAction>) => {
      delete state.regionalConnections;
      delete state.retiredRegionalDams;
      delete state.regionalMapVersion;
      delete state.regionalHydroSitingVersion;
      delete state.territoryWeather;
      delete state.campaign;
      delete state.desktopAchievements;
      delete state.lowCashWarningMonth;
      delete state.objectiveProgress;
      delete state.tutorialIntertieStress;
      delete state.utilityExpansion;
      delete state.municipalUtilities;
      delete state.regionalContracts;
      delete state.policies;
      delete state.policyPause;
      const a = action.payload;
      delete state.blackout;
      delete state.fuelPriceBaseline;
      state.eventLog = [];
      state.reportedEventKeys = [];
      state.eventLogReadThroughId = 0;
      state.worldEvents = { active: [], occurrences: [], checkedKeys: [] };
      state.fuelCostSnapshot = undefined;
      state.meaningfulDecisions = [];
      state.transmission = undefined;
      state.timeline = [];
      state.seed = a.seed !== undefined ? a.seed : newSeed();
      const scenario =
        getScenario(state.scenarioId, state.customScenario) || SCENARIOS[0];
      if (isLegacyCampaignScenario(scenario.id) && state.customScenario)
        throw new Error(
          "Campaign generations require the trusted native setup.",
        );
      if (scenario.id === CUSTOM_SCENARIO_ID && scenario.rules !== undefined)
        throw new Error(
          "Community rules require a validated Modded · Unranked snapshot.",
        );
      if (
        scenario.mod &&
        (!validScenarioMod(scenario.mod, scenario) ||
          scenario.mod.parameters.difficulty !== state.difficulty ||
          scenario.mod.parameters.seed !== state.seed ||
          a.cash !== scenario.cash ||
          a.customers !==
            (scenario.startingCustomers ??
              getStartingCustomers(getScenarioLocation(scenario))) ||
          canonicalRuleJson(a.facilities) !==
            canonicalRuleJson(scenario.facilities) ||
          canonicalRuleJson(a.location) !==
            canonicalRuleJson(getScenarioLocation(scenario)))
      )
        throw new Error(
          "This mod's runtime snapshot is invalid. Reimport a valid package before playing.",
        );
      const canonicalIdentity = captureRunIdentity(
        scenario,
        state.seed,
        state.difficulty,
        {
          location: a.location,
          facilities: a.facilities,
          cash: a.cash,
          customers: a.customers,
          meaningfulDecisionGateWaived: !!state.meaningfulDecisionGateWaived,
        },
        scenario.tutorialSteps
          ? "tutorial"
          : state.customScenario
            ? "custom"
            : "authored",
      );
      state.runIdentity =
        !state.storyEffectsDisabled && validRunIdentity(canonicalIdentity)
          ? canonicalIdentity
          : undefined;
      const checkpoint =
        scenario.tutorialSteps?.[state.tutorialStep]?.capstone?.checkpoint;
      const startingCash = checkpoint?.cash ?? a.cash;
      const startingCustomers = checkpoint?.startingCustomers ?? a.customers;
      const landmark = scenario.mod
        ? undefined
        : landmarkPlant(a.location.id, scenario.startingYear);
      const startingFacilities =
        checkpoint?.facilities ??
        (landmark
          ? landmarkFleet(
              a.facilities,
              a.location.id,
              scenario.startingYear,
              scenario.startingFleetSource === "manual",
            )
          : a.facilities);
      const startingRate = checkpoint?.dollarsPerkWh ?? scenario.dollarsPerkWh;
      state.startingMonth = scenario.startingMonth;
      state.date = getDateFromMinute(
        scenarioOpeningMinute(scenario.startingMonth),
        scenario.startingYear,
      );
      state.startingYear = scenario.startingYear;
      // A company on day one has no track record, no debt and nothing but cash, so it borrows at
      // whatever prime was in the year the scenario opens -- 4.75% in 2019, 21.5% in 1980. It is
      // repriced when it borrows and against its results at each month rollover.
      state.creditPremium = getCreditPremium(
        getCreditInputs([], startingCash, startingCash, []),
      );
      state.interestRate =
        getPrimeRate(state.date, state.seed) * state.creditPremium;
      state.feePerKgCO2e = scenario.feePerKgCO2e;
      // The rate the scenario advertises on the new game screen, and the rate Public scenarios are
      // scored against, so the game has to actually start there rather than at the slice default
      state.dollarsPerkWh = startingRate;
      state.customerRate = startingRate;
      // A tutorial checkpoint's rate is part of its lesson, so it stays where it was authored.
      state.rateFollowsInflation =
        !checkpoint &&
        scenario.ownership === "Public" &&
        canFollowInflation(state);
      state.customerMarketSize = startingCustomers * CUSTOMER_MARKET_MULTIPLIER;
      initializeGameObjectiveProgress(state);
      state.startingDemandScale = scenario.startingDemandScale ?? 1;
      state.demandShapeExponent = scenario.demandShapeExponent;
      state.loadAdditions = cloneDeep(scenario.loadAdditions || []);
      state.location = a.location;
      state.commissionedHydroSiteIds = [];
      const hydroAssignments = resolveStartingHydroSites(
        state.location,
        startingFacilities,
        getHydroInventoryKey(state),
      );
      if (scenario.mod) {
        const missing = startingFacilities.flatMap((search, index) =>
          startingFacilityQuote(state, search)
            ? []
            : [
                `Starting asset ${index + 1} (${search.label || search.name || search.fuel || "facility"}) is unavailable in ${scenario.startingYear}.`,
              ],
        );
        if (missing.length) throw new Error(missing.join("\n"));
      }
      if (scenario.startingYear <= 1882 && hydroAssignments.some(Boolean))
        throw new Error(
          "Starting Hydro technology is unavailable before 1883.",
        );
      state.transmission = intertiesEnabledForScenario(scenario, a.location)
        ? emptyTransmissionState()
        : undefined;
      if (!a.territorialStart && canUseRegionalContracts(state))
        state.regionalContracts = true;
      state.timeline = generateNewTimeline(
        state,
        startingCash,
        startingCustomers,
      );

      startingFacilities.forEach(
        (search: ScenarioFacilityType, startingIndex: number) => {
          // Age is scenario metadata rather than a catalog property, so exclude it from the exact
          // technology match and pass it to the completed operating asset separately.
          const {
            initialAgeYears = 0,
            initialReservoirFraction,
            label,
          } = search;
          const facilitySearch = startingFacilitySearch(search);
          const inheritedSite =
            landmark && search.assetId === landmark.facility.assetId
              ? landmark
              : undefined;
          // Hydro keeps its exact selected capacity. Other landmark sizes bypass catalogue rounding.
          if (inheritedSite && !inheritedSite.hydroSiteId)
            facilitySearch.peakW = inheritedSite.peakW;
          const generator = GENERATORS(
            // These are inherited assets, already committed before month-one timed discounts.
            // Static package factors still apply through the retained custom scenario.
            scenarioRules(scenario, state)?.namespace.kind === "mod"
              ? { ...state, storyEffectsDisabled: true }
              : state,
            facilitySearch.peakW || 1000000,
            [],
            [],
            [],
            [],
            undefined,
            undefined,
            { inherited: true, landmark: inheritedSite },
          ).find((g: FacilityShoppingType) =>
            matchesStartingFacility(g, facilitySearch),
          );
          if (hydroAssignments[startingIndex] && !generator)
            throw new Error(
              `Starting Hydro plant ${startingIndex + 1} is unavailable in ${scenario.startingYear} or has inconsistent technology settings.`,
            );
          if (generator) {
            const existingIds = new Set(state.facilities.map(({ id }) => id));
            state = buildFacilityHelper(state, generator, {
              financed: false,
              newGame: true,
              initialAgeYears,
              initialReservoirFraction,
              hydroSiteId: hydroAssignments[startingIndex],
            });
            if (
              label ||
              search.assetId ||
              search.cashBackMultiplier !== undefined ||
              search.saleRestricted !== undefined ||
              search.maintenanceObligation !== undefined ||
              search.permanentShutdownMonth !== undefined
            ) {
              const built = state.facilities.find(
                ({ id }) => !existingIds.has(id),
              );
              if (built) {
                if (label) built.name = label;
                if (inheritedSite?.paused) built.paused = true;
                if (search.assetId) built.startingAssetId = search.assetId;
                if (search.cashBackMultiplier !== undefined)
                  built.cashBackMultiplier = search.cashBackMultiplier;
                if (search.saleRestricted !== undefined)
                  built.saleRestricted = search.saleRestricted;
                if (search.maintenanceObligation !== undefined)
                  built.maintenanceObligation = {
                    ...search.maintenanceObligation,
                  };
                if (search.permanentShutdownMonth !== undefined)
                  built.permanentShutdownMonth = search.permanentShutdownMonth;
                if (facilityPermanentlyShutdown(built, state.date.minute))
                  built.paused = true;
              }
            }
          } else {
            const storage = STORAGE(
              state,
              facilitySearch.peakWh || 1000000,
              undefined,
              { inherited: true },
            ).find((g: FacilityShoppingType) =>
              matchesStartingFacility(g, facilitySearch),
            );
            if (storage) {
              const existingIds = new Set(state.facilities.map(({ id }) => id));
              state = buildFacilityHelper(state, storage, {
                financed: false,
                newGame: true,
                initialAgeYears,
                initialReservoirFraction,
              });
              if (
                label ||
                search.assetId ||
                search.cashBackMultiplier !== undefined ||
                search.saleRestricted !== undefined ||
                search.maintenanceObligation !== undefined ||
                search.permanentShutdownMonth !== undefined
              ) {
                const built = state.facilities.find(
                  ({ id }) => !existingIds.has(id),
                );
                if (built) {
                  if (label) built.name = label;
                  if (search.assetId) built.startingAssetId = search.assetId;
                  if (search.cashBackMultiplier !== undefined)
                    built.cashBackMultiplier = search.cashBackMultiplier;
                  if (search.saleRestricted !== undefined)
                    built.saleRestricted = search.saleRestricted;
                  if (search.maintenanceObligation !== undefined)
                    built.maintenanceObligation = {
                      ...search.maintenanceObligation,
                    };
                  if (search.permanentShutdownMonth !== undefined)
                    built.permanentShutdownMonth =
                      search.permanentShutdownMonth;
                  if (facilityPermanentlyShutdown(built, state.date.minute))
                    built.paused = true;
                }
              }
            } else {
              // A spec that matches nothing used to vanish without a trace, which is a rough way to
              // find out that the technology you picked wasn't invented yet in the year you started
              console.warn(
                `No facility matches ${JSON.stringify(search)} in ${scenario.startingYear}, skipping it`,
              );
            }
          }
        },
      );

      if (!scenario.tutorialSteps || scenario.intertiesEnabled) {
        // buildFacilityHelper prepends generators because player-built capacity should dispatch
        // by default. For authored starting fleets, however, the scenario order is deliberate:
        // reverse just the resulting generator block back into that order while storage remains
        // at the bottom. Building in the original sequence keeps IDs tied to authored entries.
        const generators = state.facilities.filter(
          (facility) => facility.peakWh === undefined,
        );
        const storage = state.facilities.filter(
          (facility) => facility.peakWh !== undefined,
        );
        state.facilities = [...generators.reverse(), ...storage];
      }

      if (scenario.authoredStartingDispatch) {
        // Facilities receive ascending IDs as the starting list is built.
        state.facilities.sort((left, right) => left.id - right.id);
      }

      // Variable generation must be counted before dispatchable plants cover the
      // remaining demand. Apply to every starting fleet, including tutorials and custom games,
      // while preserving the relative order within both groups and leaving storage at the end.
      const variable = (facility: FacilityOperatingType) =>
        facility.fuel !== undefined &&
        WEATHER_DEPENDENT_FUELS.includes(facility.fuel);
      state.facilities = [
        ...state.facilities.filter(variable),
        ...state.facilities.filter((facility) => !variable(facility)),
      ];

      if (state.transmission) {
        state.transmission.lines = (
          a.startingInterties ?? [
            ...new Set([
              ...(scenario.startingInterties ?? []),
              ...(scenario.startingAgreements
                ? [scenario.startingAgreements.corridorId]
                : []),
            ]),
          ]
        ).map((corridorId, index) => {
          const quote = effectiveCorridor(
            corridorId,
            accessContextForGame(state),
          );
          if (!quote)
            throw new Error(`Invalid starting intertie: ${corridorId}`);
          return {
            id: index + 1,
            corridorId,
            name: quote.name,
            capacityW: quote.capacityW,
            buildCost: quote.buildCost,
            annualOperatingCost: quote.annualOperatingCost,
            yearsToBuildLeft: 0,
            minuteCreated: 0,
            financed: false,
            loanAmountLeft: 0,
            loanMonthlyPayment: 0,
            interestRate: 0,
            currentFlowW: 0,
          };
        });
      }

      const market = utilityMarketFor(state);
      const mapVersion = soloMapVersion(state);
      if (mapVersion !== undefined) {
        state.regionalMapVersion = mapVersion;
        if (!market && !a.territorialStart && !scenario.tutorialSteps)
          state.municipalUtilities = openingMunicipalities(state);
      }
      if (isSoloRegionalGame(state)) state.regionalHydroSitingVersion = 1;
      if (market) {
        state.utilityExpansion = {
          networkAssets: [],
          loans: [],
          acquisitions: [],
        };

        state.timeline = reforecastDemand(state);
      }
      if (a.territorialStart) {
        const { seatIndex, seatCount, version, regionalOpening } =
          a.territorialStart;
        const { facilities, multiplayer } = createMultiplayerTerritory(
          state,
          seatIndex,
          seatCount,
          version,
          regionalOpening,
        );
        state.facilities = facilities;
        state.multiplayer = multiplayer;
      }
      if (state.multiplayer?.buildingStartingGrid) {
        // The landmark stays in the fleet. Only exchanged assets fund construction.
        const retained = state.facilities.filter(
          (f) => landmark && f.startingAssetId === landmark.facility.assetId,
        );
        const opening = state.timeline[0];
        opening.customers = startingCustomers;
        opening.customerRate = startingRate;
        opening.cash = Math.round(
          startingCash +
            state.facilities
              .filter((f) => !retained.includes(f))
              .reduce(
                (total, plant) =>
                  total +
                  plant.buildCost *
                    getTerrainModifiers(state, plant.fuel, plant.tileId)
                      .buildCost,
                0,
              ),
        );
        state.facilities = retained;
        if (state.transmission) state.transmission.lines = [];
        state.commissionedHydroSiteIds = retained.flatMap((f) =>
          f.hydroSiteId ? [f.hydroSiteId] : [],
        );
        refreshInterestRate(state, opening.cash, opening.cash);
      }
      desktopSimulationHooks()?.initialize(state);
      const rules = scenarioRules(scenario, state);
      if (rules && !isOfficialCatalogRules(rules)) {
        updateWorldEvents(state);
        const opening = state.timeline[0];
        const transaction = openingRuleTransactions(state);
        opening.cash += transaction;
        opening.netWorth += transaction;
      }
      // The first blank timeline is created before the authored fleet is resolved. Hydrology is
      // intentionally skipped for a fleet with no Hydro, so refresh it now that a starting dam
      // may exist; otherwise its first forecast has zero inflow for every month.
      if (
        rules ||
        state.facilities.some((facility) => facility.fuel === "Hydro")
      ) {
        state.timeline = reforecastWeatherAndPrices(state);
      }
      // Pre-roll a few frames once we have weather and demand info so generators and batteries start in a more accurate state
      preRollOpeningSupply(state);
      state.timeline = reforecastSupply(state);
      if (state.scenarioId === FINANCES_TUTORIAL_ID && !state.customScenario) {
        state.tutorialFinanceOpeningProfit = deriveExpandedSummary(
          summarizeTimeline(state.timeline, state.startingYear),
        ).profit;
      }
      resolveAutomaticScenarioChoices(state);
      if (pendingScenarioChoice(state)) state.speed = "PAUSED";
      // Establish the comparison before time moves. A fleet that was already dearer on day one
      // has not crossed anything; the first monthly ordering change is the event.
      state.fuelCostSnapshot = currentFuelCosts(state);
      if (state.scenarioId === LEGACY_CAMPAIGN_ID && !state.customScenario) {
        if (a.cash === scenario.cash) {
          const steam = state.facilities.find(
            (facility) => facility.startingAssetId === "legacy-first-steam",
          );
          if (steam) {
            const month = summarizeTimeline(
              state.timeline,
              state.startingYear,
              undefined,
              needsObjectiveEnergyMeters(state),
            );
            const operatingOutlay =
              month.expensesFuel +
              month.expensesOM +
              month.expensesInterest +
              (month.expensesPolicy ?? 0);
            const cash =
              purchaseTerms(steam.buildCost, true, state.interestRate)
                .amountDue +
              6 * operatingOutlay;
            state.timeline = generateNewTimeline(
              state,
              cash,
              startingCustomers,
            );
          }
        }
        initializeLegacyCampaign(
          state,
          startingCustomers,
          fleetCapacity(state.facilities),
        );
        initializeGameObjectiveProgress(state);
      }
    },
    continueLegacyCampaign: (state) => {
      const opening = nextLegacyTermOpening(current(state));
      if (!opening) return;
      const { cash, customers, ...term } = opening;
      Object.assign(state, term);
      const nextIndex = term.campaign.generationIndex;
      if (
        LEGACY_GENERATIONS[nextIndex].startYear >= 1962 &&
        !state.transmission
      ) {
        state.transmission = emptyTransmissionState();
        if (canUseRegionalContracts(state)) state.regionalContracts = true;
      }
      initializeGameObjectiveProgress(state);
      delete state.runIdentity;
      delete state.challenge;
      state.timeline = generateNewTimeline(state, cash, customers);
      updateWorldEvents(state);
      state.timeline = reforecastSupply(state);
      state.speed = "PAUSED";
      logGameEvent(
        state,
        "WORLD_EVENT",
        `A new CEO takes over for ${LEGACY_GENERATIONS[nextIndex].startYear}–${LEGACY_GENERATIONS[nextIndex].startYear + 19}. Your company and its commitments continue.`,
        {
          title: legacyGenerationTitle(LEGACY_GENERATIONS[nextIndex]),
          importance: "NOTABLE",
        },
      );
    },
    buildFacility: (state, action: PayloadAction<BuildFacilityAction>) => {
      applyBuildFacility(state, action.payload);
    },
    buildTransmissionLine: (
      state,
      action: PayloadAction<BuildTransmissionLineAction>,
    ) => {
      applyBuildTransmissionLine(state, action.payload);
    },
    cancelTransmissionLine: (state, action: PayloadAction<number>) => {
      applyCancelTransmissionLine(state, action.payload);
    },
    togglePauseTransmissionLine: (state, action: PayloadAction<number>) => {
      applyTogglePauseTransmissionLine(state, action.payload);
    },
    reprioritizePowerAgreement: (
      state,
      action: PayloadAction<
        import("../Types").ReprioritizePowerAgreementAction
      >,
    ) => {
      const order = movedAgreementOrder(state, action.payload);
      if (!order || !state.transmission) return;
      state.transmission.agreementDispatchOrder = order;
      state.timeline = reforecastSupply(state);
    },
    setBuyingRule: (state, action: PayloadAction<BuyingRuleType>) => {
      applyTradingRule(state, "buyingRule", action.payload);
    },
    setSellingRule: (state, action: PayloadAction<SellingRuleType>) => {
      applyTradingRule(state, "sellingRule", action.payload);
    },
    sellFacility: (state, action: PayloadAction<number>) => {
      applySellFacility(state, action.payload);
    },
    togglePauseFacility: (state, action: PayloadAction<number>) => {
      applyTogglePauseFacility(state, action.payload);
    },
    reprioritizeFacility: (
      state,
      action: PayloadAction<ReprioritizeAction>,
    ) => {
      applyReprioritizeFacility(state, action.payload);
    },
    renewFacility: (state, action: PayloadAction<RenewFacilityAction>) => {
      const reviewed = reviewedRenewal(state, action.payload);
      const now = getTimeFromTimeline(state.date.minute, state.timeline);
      if (!reviewed || !now) return;
      const { facility, cost } = reviewed;
      const minute = state.date.minute;
      const { renewal, valueGain } = renewalTerms(facility, minute, cost);
      facility.renewal = renewal;
      now.cash -= cost;
      now.netWorth += valueGain - cost;
      now.expensesOM += cost;
      facility.lifetimeExpenses += cost;
      recordRetrofitTransaction(state, facility.id, "renewal", cost);
      const price = formatMoneyConcise(
        cost,
        currencyForLocation(state.location, state.startingYear),
      );
      logGameEvent(
        state,
        "BUILD",
        `Retrofitted ${facility.name} for ${price}. Age reset to zero.`,
        {
          importance: "NOTABLE",
          actionTarget: { card: "FACILITIES", view: "FLEET" },
        },
      );
      recordMeaningfulDecision(state, {
        lever: `renewal:${facility.id}`,
        label: `Retrofit ${facility.name}`,
        kind: "asset",
        before: "aged",
        after: "renewed",
      });
      state.timeline = reforecastSupply(state, { simulated: true });
    },
    retrofitFacility: (
      state,
      action: PayloadAction<RetrofitFacilityAction>,
    ) => {
      applyRetrofitFacility(state, action.payload);
    },
    cancelRetrofit: (state, action: PayloadAction<number>) => {
      applyCancelRetrofit(state, action.payload);
    },
    setSpeed: (state, action: PayloadAction<SpeedType>) => {
      if (action.payload !== "PAUSED" && getTutorialStep(state)?.resultReview)
        return;
      if (
        state.tutorialIntertieStress?.active &&
        getTutorialStep(state)?.phase !== "INTERTIE_STRESS_SUPPLY" &&
        action.payload !== "PAUSED"
      )
        return;
      if (pendingScenarioChoice(state) && action.payload !== "PAUSED") return;
      delete state.policyPause;
      state.speed = action.payload;
    },
    markEventsRead: (state) => {
      state.eventLogReadThroughId = state.eventLog[0]?.id || 0;
    },
  },
  // start, loaded and quit are declared in GameActions so that Card and UI can react to them
  // without importing this module -- see the note there
  extraReducers: (builder) => {
    builder.addCase(expandFacility, (state, action) => {
      applyExpandFacility(state, action.payload);
    });
    builder.addCase(cancelFacilityExpansion, (state, action) => {
      applyCancelFacilityExpansion(state, action.payload);
    });
    builder.addCase(multiplayerSnapshot, (state, action) => {
      const incoming = action.payload;
      const sameGrid =
        !!state.multiplayer &&
        state.multiplayer.seat === incoming.multiplayer?.seat &&
        state.seed === incoming.seed &&
        state.location.id === incoming.location.id &&
        state.scenarioId === incoming.scenarioId &&
        state.startingYear === incoming.startingYear;
      // The worker/transport clones every view. An unchanged four-player clock should not
      // rebuild the speed controls on every ordinary snapshot while the player is clicking.
      const clock =
        sameGrid &&
        JSON.stringify(state.multiplayer?.clock) ===
          JSON.stringify(incoming.multiplayer?.clock)
          ? state.multiplayer?.clock
          : incoming.multiplayer?.clock;
      return {
        ...incoming,
        multiplayer: incoming.multiplayer && { ...incoming.multiplayer, clock },
        // Completed months and the authored location are immutable. Keeping their identity lets
        // normal forecasts finish while authoritative tick snapshots continue to arrive.
        location: sameGrid ? state.location : incoming.location,
        monthlyHistory:
          sameGrid &&
          state.date.monthsElapsed === incoming.date.monthsElapsed &&
          state.monthlyHistory.length === incoming.monthlyHistory.length
            ? state.monthlyHistory
            : incoming.monthlyHistory,
        // Reading state belongs to this renderer and survives network updates.
        eventLogReadThroughId: sameGrid ? state.eventLogReadThroughId : 0,
        lowCashWarningMonth:
          sameGrid && !action.meta.resetLowCashWarning
            ? state.lowCashWarningMonth
            : undefined,
        speed: action.payload.multiplayer?.clock?.activeSpeed ?? "PAUSED",
        policyPause: sameGrid ? state.policyPause : undefined,
        inGame: true,
      };
    });
    builder.addCase(beginIntertieStress, (state) => {
      if (
        state.scenarioId !== 112 ||
        state.customScenario ||
        getTutorialStep(state)?.phase !== "INTERTIE_STRESS_PREPARE" ||
        state.tutorialIntertieStress
      )
        return;
      state.speed = "PAUSED";
      state.tutorialIntertieStress = {
        active: true,
        startsMinute: state.date.minute,
        suppliedTicks: 0,
        completed: false,
      };
      state.timeline = reforecastSupply(state, { simulated: true });
    });
    builder.addCase(launchRun, (_state, action) => {
      const challenge = action.payload;
      if (!validInvitation(challenge)) return;
      return {
        ...cloneDeep(initialGame),
        scenarioId: challenge.scenarioId,
        difficulty: challenge.difficulty,
        challenge: cloneDeep(challenge),
      };
    });
    builder.addCase(start, (state, action) => {
      if (isLegacyCampaignScenario(action.payload))
        return {
          ...cloneDeep(initialGame),
          difficulty: state.difficulty,
          ...(state.utilityColor && { utilityColor: state.utilityColor }),
          ...(state.utilityLogo && { utilityLogo: state.utilityLogo }),
          scenarioId: LEGACY_CAMPAIGN_ID,
          startingYear: LEGACY_GENERATIONS[0].startYear,
          date: getDateFromMinute(0, LEGACY_GENERATIONS[0].startYear),
        };
      delete state.desktopAchievements;
      state.runIdentity = undefined;
      state.challenge = undefined;
      delete state.rulesChanged;
      state.scenarioId = action.payload;
      // An empty timeline is how the loading screen tells a new game from a resumed one, so make
      // that true by construction rather than by whichever paths happen to lead here
      state.timeline = [];
    });
    builder.addCase("game/completeTutorial", (state) => {
      desktopSimulationHooks()?.tutorial(state);
    });
    builder.addCase(resume, (_state, action) => {
      const restored = cloneDeep(action.payload);
      // cloneDeep drops the non-enumerable commitment forecast parseSave reattached
      action.payload.timeline.forEach((tick, i) =>
        copyCommitmentMetadata(tick, restored.timeline[i]),
      );
      // Never resume mid-tick; loaded() flips inGame once the CSVs are back
      restored.speed = "PAUSED";
      restored.inGame = false;
      if (!restored.desktopAchievements)
        desktopSimulationHooks()?.initialize(restored);
      return restored;
    });
    builder.addCase(loaded, (state) => {
      // Saves made during August before the tutorial had a scheduled heat wave missed its
      // month-boundary activation. Announce it on load and change only the remaining frames.
      const restoreHeatWave =
        state.scenarioId === FORECASTING_TUTORIAL_ID &&
        !state.storyEffectsDisabled &&
        state.date.monthsElapsed === FORECASTING_HEAT_WAVE_MONTH - 1 &&
        !state.worldEvents.checkedKeys.includes(FORECASTING_HEAT_WAVE_KEY) &&
        !state.reportedEventKeys.includes(FORECASTING_HEAT_WAVE_KEY) &&
        !state.worldEvents.occurrences.some(
          ({ key }) => key === FORECASTING_HEAT_WAVE_KEY,
        );
      if (restoreHeatWave) updateWorldEvents(state);
      const refreshFuture = state.rulesChanged || restoreHeatWave;
      // A continued run's stored future belongs to another simulation. Once the data tables have
      // loaded, recompute every future stage under this runtime while retaining the frame already
      // played and all history. Repeating this on later loads also handles subsequent rule changes
      // after the original shareable identity has been removed.
      if (refreshFuture) {
        state.timeline = reforecastWeatherAndPrices(state, false, true);
        state.timeline = reforecastDemand(state, 1, [], [], undefined, true);
        state.timeline = reforecastSupply(state, {
          simulated: true,
          preserveCurrentFrame: true,
        });
      }
      // Saves carry the commitment forecast, so this only runs for one that somehow lacks it.
      // Rebuild just that metadata after the data tables have loaded, and keep every recorded
      // value: a full reforecast re-dispatches the tick that already happened, rewriting its
      // supply, fuel and emissions and everything the next tick carries forward from them.
      const currentTick = getTimeFromTimeline(
        state.date.minute,
        state.timeline,
      );
      const needsCommitmentForecast = state.facilities.some((facility) => {
        return (
          (facility.minimumStableOutput || 0) > 0 &&
          !hasPreparedGeneratorCommitment(currentTick, facility.id)
        );
      });
      if (!refreshFuture && needsCommitmentForecast) {
        const forecast = reforecastSupply(state, { simulated: true });
        state.timeline = original(state.timeline)!.map((tick, i) => {
          const recorded = { ...tick };
          copyCommitmentMetadata(forecast[i], recorded);
          return recorded;
        });
      }
      state.inGame = true;
    });
    builder.addCase(quit, () => cloneDeep(initialGame));
    builder.addCase(acceptPowerAgreement, (state, action) => {
      if (acceptAgreement(state, action.payload))
        state.timeline = reforecastSupply(state, { simulated: true });
    });
    builder.addCase(acquireTile, (state, action) => {
      const territorial = state.multiplayer?.territorial;
      if (territorial) {
        const quote = multiplayerClaimQuote(state, action.payload?.tileId);
        const tick = getTimeFromTimeline(state.date.minute, state.timeline);
        if (
          !quote ||
          quote.quoteKey !== action.payload.quoteKey ||
          !tick ||
          tick.cash < quote.price
        )
          return;
        tick.cash -= quote.price;
        territorial.claims.push(
          ...quote.purchases.map((step) =>
            multiplayerClaimReceipt(state, step),
          ),
        );
        refreshInterestRate(state, tick.cash);
        state.timeline = reforecastSupply(state, { simulated: true });
        logGameEvent(state, "BUILD", "Started grid connection");
        return;
      }
      // A solo company extends its regional grid along the reviewed route.
      if (!purchaseRegionalConnection(state, action.payload)) return;
      refreshInterestRate(
        state,
        getTimeFromTimeline(state.date.minute, state.timeline)!.cash,
      );
      state.timeline = reforecastSupply(state, { simulated: true });
      logGameEvent(state, "BUILD", "Started grid connection");
    });
    builder.addCase(acquireUtility, (state, action) => {
      applyAcquireUtility(state, action.payload);
    });
    builder.addCase(chooseScenarioResponse, (state, action) => {
      const blocking = !!pendingScenarioChoice(state);
      if (applyScenarioResponse(state, action.payload)) {
        if (blocking) {
          delete state.scenarioChoicePause;
          state.speed = "PAUSED";
        }
      }
    });
    builder.addCase(schedulePolicy, (state, action) => {
      applyPolicyEdit(state, action.payload, false);
    });
    builder.addCase(cancelPolicy, (state, action) => {
      applyPolicyEdit(state, action.payload, true);
    });
  },
});

export const {
  tick,
  continueLegacyCampaign,
  delta,
  initGame,
  buildFacility,
  buildTransmissionLine,
  cancelTransmissionLine,
  togglePauseTransmissionLine,
  reprioritizePowerAgreement,
  sellFacility,
  togglePauseFacility,
  reprioritizeFacility,
  renewFacility,
  retrofitFacility,
  cancelRetrofit,
  setBuyingRule,
  setSellingRule,
  setSpeed,
  markEventsRead,
} = gameSlice.actions;

/** Begin the same native setup path used by ordinary runs, with the chosen difficulty. */
export function startLegacyCampaign(
  dispatch: (action: { type: string; payload?: unknown }) => unknown,
  difficulty: DifficultyType,
  utilityLogo?: GameType["utilityLogo"],
  continueMusic?: boolean,
  utilityColor?: GameType["utilityColor"],
): void {
  dispatch(quit(continueMusic ? { continueMusic } : undefined));
  dispatch(
    delta({
      difficulty,
      customScenario: undefined,
      ...(utilityColor && { utilityColor }),
      ...(utilityLogo && { utilityLogo }),
    }),
  );
  dispatch(start(LEGACY_CAMPAIGN_ID));
}

// Re-exported so that everything still imports the game's actions from one place
export { start, loaded, quit, resume, expandFacility, cancelFacilityExpansion };

export default gameSlice.reducer;

/**
 * Ends whatever is running and drops the player straight into a tutorial.
 *
 * quit() first because start() only swaps the scenario id: on its own the new run would inherit
 * the finished one's facilities, cash and walkthrough position.
 */
export function startTutorial(
  dispatch: import("@reduxjs/toolkit").Dispatch,
  scenarioId: number,
  continueMusic?: boolean,
) {
  dispatch(quit(continueMusic ? { continueMusic } : undefined));
  dispatch(start(scenarioId));
}

/**
 * Ends whatever is running and starts a custom scenario, whether set up on the custom game screen
 * or resolved from a mod. The scenario has to be on the slice before start(), since the loading
 * screen resolves it straight back out of there.
 */
export function launchCustomScenario(
  dispatch: AppDispatch,
  scenario: ScenarioType,
  difficulty: DifficultyType,
  branding?: Pick<GameType, "utilityLogo" | "utilityColor">,
) {
  if (
    scenario.rules !== undefined ||
    (scenario.mod &&
      (!validScenarioMod(scenario.mod, scenario) ||
        scenario.mod.parameters.difficulty !== difficulty))
  )
    throw new Error(
      "This mod's runtime snapshot is invalid. Reimport a valid package before playing.",
    );
  dispatch(quit());
  dispatch(delta({ difficulty, ...branding }));
  dispatch(delta({ scenarioId: CUSTOM_SCENARIO_ID, customScenario: scenario }));
  dispatch(start(CUSTOM_SCENARIO_ID));
}

export {
  hasChronicBlackouts,
  scenarioObjectiveFailure,
} from "../helpers/ObjectiveRules";
