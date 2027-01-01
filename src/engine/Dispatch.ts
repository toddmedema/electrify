import { getTerrainWindOutputFactor } from "../helpers/TerrainModifiers";
import { legacyMarketReferenceRate } from "../helpers/LegacyCampaign";
import { incrementalGenerationCostPerMWh } from "../helpers/TradingRules";
import { ownedUtilityConnection } from "../helpers/UtilityMarket";
import {
  hasCompanyAgreements,
  agreementIntervalMinutes,
  backupAgreement,
  agreementSaleOffers,
  recordAgreementSettlements,
} from "../helpers/PowerAgreements";
import {
  expansionRetentionBaseline,
  agreementSupplyOffers,
  allocateAgreementSources,
  dispatchAgreementSources,
} from "../helpers/Expansion";
import { scenarioRules } from "../helpers/ScenarioRules";
import {
  customerBillingRate,
  programCustomers,
  policyStartHour,
  windowOffset,
} from "../helpers/Policies";
import { CUSTOMER_BATTERIES } from "../data/CustomerBatteries";
import {
  customerBatteryFleet,
  dispatchCustomerBattery,
  EMPTY_CUSTOMER_BATTERY_FLEET,
  EMPTY_CUSTOMER_BATTERY_DISPATCH,
} from "../helpers/CustomerBatteries";
import cloneDeep from "lodash.clonedeep";
import {
  getDateFromMinute,
  getMonthYearFromMinute,
  MINUTES_PER_MONTH,
} from "../helpers/DateTime";
import {
  facilityPermanentlyShutdown,
  facilityOutputFactor,
  usableStorageWh,
} from "../helpers/Financials";
import {
  getInflationIndex,
  getInflationRate,
  getPrimeRate,
} from "../data/Economy";
import {
  customerMarketSizeAt,
  getMarketRate,
  nextCustomerCount,
  updateCustomerRate,
} from "../helpers/Customers";
import { storyOutputMultiplier } from "../helpers/Story";
import {
  getAirborneWindOutputFactor,
  getSolarOutputFactor,
} from "../helpers/Energy";
import { importEmissionsKgco2ePerMWh } from "../data/ImportEmissions";
import {
  adjacentMarketPricePerMWh,
  allocateIntertieFlows,
  allocateProfitableExports,
  intertieOfferLimits,
  clearTransmissionMarket,
  supplyAtDemandBoundary,
  intertieContextForGame,
  intertieYear,
  IntertieOffer,
  transmissionRatingW,
} from "../helpers/Transmission";
import { resolveStoryAtDate } from "../data/WorldEvents";
import {
  retrofitOutputMultiplier,
  trackerOutputMultiplier,
} from "../helpers/Hazards";
import {
  HYDRO_DEADPOOL_FRACTION,
  reservoirCapacityAt,
  mandatedReleaseFraction,
} from "../helpers/Hydro";
import {
  DIFFICULTIES,
  GAME_TO_REAL_YEARS,
  ORGANIC_GROWTH_MAX_ANNUAL,
  TICK_MINUTES,
  TICKS_PER_HOUR,
  TICKS_PER_MONTH,
  TICKS_PER_YEAR,
  WEATHER_DEPENDENT_FUELS,
} from "../Constants";
import {
  recordDispatchTarget,
  shouldKeepGeneratorCommitted,
} from "../helpers/Commitment";
import { authoredScenario, getScenario, SCENARIOS } from "../data/Scenarios";
import { type LiveTickReceipt } from "../LiveTick";
import {
  ActiveWorldEventType,
  FacilityOperatingType,
  FuelPricesType,
  GameType,
  PeerPlan,
  PeerSettlement,
  TickPresentFutureType,
  FuelProductionType,
  isStorage,
} from "../Types";
import { pow } from "../helpers/Pow";
import { isPeerCorridorId } from "../data/Multiplayer";
import { type TickOptions } from "./WorkingState";
import {
  createDispatchScratch,
  planStorageCharging,
  type DispatchHeadroom,
  storageChargeCapacity,
  preparePeerPlan,
  peerTradePrice,
} from "./DispatchPlan";
import { advanceConstructionProjects } from "./Construction";
import {
  storyEffectsAt,
  getEffectiveFuelPrices,
  storyContextAt,
} from "./Stories";
import {
  forecastIndexAt,
  operatingCostEscalation,
  minimumStableOperatingCost,
} from "./DispatchCosts";
import { customerBaseRateAt } from "./Rates";
import { settleOperatingAccounts } from "./Accounting";
import { getNetWorth } from "./Finance";

export function updateSupplyFacilitiesFinances(
  ...args: Parameters<typeof supplyFacilitiesFinancesPhases>
) {
  const phases = supplyFacilitiesFinancesPhases(...args);
  let result = phases.next();
  while (!result.done) result = phases.next();
  return result.value;
}

interface SettlementOptions {
  companyName?: TickOptions["companyName"];
  simulated?: boolean;
  preRoll?: boolean;
  optimizeCommitment?: boolean;
  stepMinutes?: number;
  advanceConstruction?: boolean;
  excludedAgreementId?: string;
  settleAgreementAccounts?: boolean;
  settlementEndMinute?: number;
  repowerEmissions?: number;
  realSettlement?: boolean;
  live?: LiveTickReceipt;
  scratch?: ReturnType<typeof createDispatchScratch>;
}

export function* supplyFacilitiesFinancesPhases(
  state: GameType,
  prev: TickPresentFutureType,
  now: TickPresentFutureType,
  {
    simulated,
    preRoll,
    optimizeCommitment = true,
    stepMinutes = TICK_MINUTES,
    advanceConstruction = true,
    excludedAgreementId,
    settleAgreementAccounts = false,
    settlementEndMinute = now.minute,
    repowerEmissions = 0,
    realSettlement = false,
    companyName,
    live,
    scratch = createDispatchScratch(),
  }: SettlementOptions,
): Generator<PeerPlan, TickPresentFutureType, PeerSettlement | undefined> {
  // Recorded physical summaries remain history; every newly settled frame uses the pool.
  delete now.territories;
  const { facilities } = state;
  // Compare each settled/forecast tick, not the rollover clock that may already be next month.
  for (const facility of facilities)
    if (facilityPermanentlyShutdown(facility, now.minute))
      facility.paused = true;
  const hasAgreements = hasCompanyAgreements(state);
  const noElapsed =
    (state.utilityExpansion ||
      hasAgreements ||
      state.multiplayer?.buildingStartingGrid ||
      authoredScenario(state)?.reforecastKeepsState ||
      state.transmission?.buyingRule === "SHORTAGES_AND_STORAGE") &&
    (preRoll || !advanceConstruction)
      ? {
          frame: { ...now },
          facilities: facilities.map((node) => ({
            node,
            value: cloneDeep(node),
          })),
          lines: [...(state.transmission?.lines ?? [])].map((node) => ({
            node,
            value: cloneDeep(node),
          })),
          loans: (state.utilityExpansion?.loans ?? []).map((node) => ({
            node,
            value: { ...node },
          })),
          commissioned: [...state.commissionedHydroSiteIds],
        }
      : undefined;
  const tickScale = stepMinutes / TICK_MINUTES;
  const ticksPerHour = 60 / stepMinutes;
  const ticksPerMonth = TICKS_PER_MONTH / tickScale;
  const ticksPerYear = TICKS_PER_YEAR / tickScale;
  const tickDate = getDateFromMinute(now.minute, state.startingYear);
  // Reforecast passes receive a previously dispatched tick. Restore its native net load
  // before applying the customer fleet once against the preceding tick's stored energy.
  const oldBatteryDischarge = now.customerBatteryDischargeW ?? 0;
  if (oldBatteryDischarge > 0) {
    now.demandByType = {
      ...now.demandByType,
      Residential: now.demandByType.Residential + oldBatteryDischarge,
    };
    now.demandW += oldBatteryDischarge;
  }
  const batteryProgram = state.policies?.programs.battery;
  const batteryStartWh =
    prev.minute < now.minute
      ? (prev.customerBatteryWh ?? 0)
      : (now.customerBatteryWhStart ?? 0);
  const trackCustomerBattery =
    (batteryProgram?.adoption ?? 0) > 0 ||
    batteryStartWh > 0 ||
    oldBatteryDischarge > 0;
  const batteryFleet =
    batteryProgram && trackCustomerBattery
      ? customerBatteryFleet(
          batteryProgram,
          tickDate.monthsElapsed,
          state.startingYear,
          programCustomers(
            scratch.customerMarketDate
              ? { ...state, date: scratch.customerMarketDate }
              : state,
          ),
          state.location,
        )
      : EMPTY_CUSTOMER_BATTERY_FLEET;
  const batteryEnabled = batteryProgram?.tier === "On";
  const remainingBatteryPeakMinutes =
    CUSTOMER_BATTERIES.peakWindowHours * 60 -
    windowOffset(now.minute, policyStartHour(batteryProgram));
  const batteryPeak = remainingBatteryPeakMinutes > 0;
  const batteryBefore = trackCustomerBattery
    ? dispatchCustomerBattery(batteryFleet, batteryStartWh, {
        deficitW: now.demandByType.Residential,
        stepMinutes,
        enabled: batteryEnabled,
        peak: batteryPeak,
        remainingPeakMinutes: remainingBatteryPeakMinutes,
      })
    : EMPTY_CUSTOMER_BATTERY_DISPATCH;
  if (trackCustomerBattery) {
    now.customerBatteryWhStart = batteryStartWh;
    now.customerBatteryDischargeW = batteryBefore.dischargeW;
    now.customerBatteryWh = batteryBefore.storedWh;
    now.customerBatteryLossWh = batteryBefore.lossWh;
  }
  if (batteryBefore.dischargeW > 0) {
    now.demandByType = {
      ...now.demandByType,
      Residential: now.demandByType.Residential - batteryBefore.dischargeW,
    };
    now.demandW -= batteryBefore.dischargeW;
  }
  const difficulty = DIFFICULTIES[state.difficulty];
  // The host also coordinates the month-opening refresh without advancing storage or assets.
  // Private forecasts continue to estimate peer supply as zero.
  const peerSettlement = !!state.multiplayer && !simulated;

  const { transmission, constructionKgco2e } = advanceConstructionProjects(
    state,
    prev,
    now,
    tickScale,
    {
      advanceConstruction,
      preRoll,
      simulated,
      realSettlement,
      settlementEndMinute,
      companyName,
      live,
      repowerEmissions,
    },
  );

  const airborneWindOutputFactor = getAirborneWindOutputFactor(
    now.windAirborneKph || 0,
  );
  const solarOutputFactor = getSolarOutputFactor(
    now.solarIrradianceWM2,
    now.temperatureC,
  );

  const tickStoryEffects = storyEffectsAt(tickDate, state);
  const { chargeRequests, storageHeadroom } = scratch;
  storageHeadroom.clear();
  const chargePlan = planStorageCharging(
    facilities,
    tickStoryEffects,
    now.minute,
    ticksPerHour,
    peerSettlement,
    chargeRequests,
    settlementEndMinute,
  );
  const { indexOfLastUnchargedBattery } = chargePlan;
  let { totalChargeNeeded } = chargePlan;

  if (tickStoryEffects.transmissionCapacityLimitsWByCorridor)
    now.transmissionCapacityLimitsWByCorridor =
      tickStoryEffects.transmissionCapacityLimitsWByCorridor;
  else delete now.transmissionCapacityLimitsWByCorridor;
  // Update supply and facility outputs
  // The settled frame represents [end - step, end). The last frame of a month is
  // clamped to its previous timestamp, while the live clock has reached the exclusive end.
  const agreementEnd = settlementEndMinute;
  const agreementStart =
    preRoll || !advanceConstruction ? now.minute : agreementEnd - stepMinutes;
  // A pregame build estimate includes the inherited supply already in place on opening day.
  const entitlementMinute = simulated && now.minute < 0 ? 0 : agreementStart;
  // Eligibility belongs to the elapsed interval, with this frame's physical supply.
  const sources = agreementSupplyOffers(
    state,
    now,
    excludedAgreementId,
    entitlementMinute,
  );
  const readinessAgreements = allocateAgreementSources(sources);
  const entitlementOffers = dispatchAgreementSources(
    state,
    readinessAgreements,
  );
  const entitlementCapacityW = entitlementOffers.reduce(
    (sum, offer) => sum + offer.capacityW,
    0,
  );
  const priorAgreementCapacityW = entitlementOffers.reduce(
    (sum, offer) => sum + (backupAgreement(offer) ? 0 : offer.capacityW),
    0,
  );
  const backupAgreementCapacityW = Math.max(
    0,
    entitlementCapacityW - priorAgreementCapacityW,
  );
  const agreementStorageDemandW =
    hasAgreements &&
    (!state.regionalContracts ||
      transmission.buyingRule === "SHORTAGES_AND_STORAGE")
      ? [...chargeRequests.values()].reduce((sum, watts) => sum + watts, 0)
      : 0;
  let entitlementDeliveredW = Math.min(
    now.demandW + agreementStorageDemandW,
    priorAgreementCapacityW,
  );
  let supply = entitlementDeliveredW;
  let spareGenerationW = 0;
  let reachableHeadroomW = 0;
  const supplyByFuel: FuelProductionType = {};
  let charge = 0;
  let dischargedW = 0;
  let storedWh = 0;
  let storageLossWh = 0;
  let hydroReservoirWh = 0;
  let hydroReservoirCapacityWh = 0;
  let hydroSpillWh = 0;
  let hydroMandatedReleaseW = 0;
  // A full charge request excludes rooftop electricity already available this tick.
  // Dispatch extra generation only after native load and utility storage have cleared.
  const customerChargeRequestW =
    batteryEnabled && !batteryPeak
      ? dispatchCustomerBattery(batteryFleet, batteryBefore.storedWh, {
          rooftopSurplusW: now.rooftopSurplusW ?? 0,
          gridSurplusW: Infinity,
          stepMinutes,
        }).gridChargeW
      : 0;
  const peerHeadroom: DispatchHeadroom[] = [];
  const customerChargeHeadroom: typeof peerHeadroom | undefined =
    customerChargeRequestW > 0 ? [] : undefined;
  const startedFacilityIds = new Set<number>();
  const carbonFee = tickStoryEffects.carbonFeePerKgCO2e ?? state.feePerKgCO2e;
  // Read once per tick when pricing spare output for exports or battery charging.
  let peerTickFuelPrices: FuelPricesType | undefined;
  const tradeFuelDate = now.minute < state.date.minute ? state.date : tickDate;
  const peerFuelPrices = () =>
    (peerTickFuelPrices ??= getEffectiveFuelPrices(
      tradeFuelDate,
      state,
      tradeFuelDate.minute === now.minute ? tickStoryEffects : undefined,
    ));
  facilities.forEach((g: FacilityOperatingType, i: number) => {
    const previousW = g.currentW;
    // Commitment is only read or written behind hasMinimumStableOutput, which storage never has
    const generator = isStorage(g) ? undefined : g;
    const hasMinimumStableOutput =
      generator !== undefined && (generator.minimumStableOutput || 0) > 0;
    const previouslyCommitted = simulated
      ? (generator?.committed ?? previousW > 0)
      : (generator?.generatingLastRealTick ??
        generator?.committed ??
        previousW > 0);
    // Work can lower available capacity until the project completes.
    const outputFactor = facilityOutputFactor(
      g,
      g.fuel === "Hydro" ? settlementEndMinute : now.minute,
    );
    const availablePeakW =
      g.peakW *
      outputFactor *
      retrofitOutputMultiplier(g, now.minute) *
      storyOutputMultiplier(g, tickStoryEffects, now.minute);
    let dispatchPeakW = availablePeakW;
    let mandatedW = 0;
    const hydro = g.fuel === "Hydro" && !!g.reservoirCapacityWh;
    const capacityWh = hydro ? reservoirCapacityAt(g, settlementEndMinute) : 0;
    const storage = isStorage(g) && g.yearsToBuildLeft === 0;
    const usableWh = storage ? usableStorageWh(g, settlementEndMinute) : 0;
    // Pre-roll and current-frame forecasts can redispatch power, but no water
    // has entered or left the pool since its last settlement.
    const settleWater = !preRoll && advanceConstruction;
    let requiredReleaseWh = 0;
    let poolWh = g.reservoirWh ?? capacityWh / 2;
    if (hydro && g.yearsToBuildLeft === 0) {
      const inflowWh =
        ((g.hydroWhPerMm || 0) * now.hydroRunoffMm) / ticksPerMonth;
      if (settleWater) {
        const beforeSpill = poolWh + inflowWh;
        const spillWh = Math.max(0, beforeSpill - capacityWh);
        poolWh = Math.min(capacityWh, beforeSpill);
        g.hydroLastInflowWh = inflowWh;
        g.hydroLastSpillWh = spillWh;
      }
      hydroSpillWh += g.hydroLastSpillWh ?? 0;
      requiredReleaseWh = Math.min(
        poolWh,
        ((g.hydroMeanMonthlyInflowWh || 0) *
          mandatedReleaseFraction(
            tickDate.monthNumber,
            state.location?.lat ?? 1,
          )) /
          ticksPerMonth,
      );
      const turbineWaterWh = Math.max(
        0,
        poolWh - capacityWh * HYDRO_DEADPOOL_FRACTION,
      );
      dispatchPeakW = Math.min(
        availablePeakW,
        (turbineWaterWh * ticksPerHour) / GAME_TO_REAL_YEARS,
      );
      mandatedW = Math.min(
        dispatchPeakW,
        (requiredReleaseWh * ticksPerHour) / GAME_TO_REAL_YEARS,
      );
      if (settleWater) {
        g.hydroLastMandatedReleaseWh = requiredReleaseWh;
        // While paused all of the required release bypasses the turbines.
        if (g.paused) {
          g.hydroLastBypassWh = requiredReleaseWh;
          g.reservoirWh = poolWh - requiredReleaseWh;
        }
      }
    }
    if (storage) {
      // Storage leaks even while paused: pausing controls grid dispatch, not battery
      // self-discharge or water evaporating from a pumped-hydro upper reservoir.
      // Only energy displaced by the shrinking ceiling is lost. Empty space
      // can fade without destroying charge, and renewal never adds energy.
      const displacedWh = Math.max(0, g.currentWh - usableWh);
      g.currentWh = Math.min(g.currentWh, usableWh);
      storageLossWh += displacedWh;
      const lossWh =
        g.currentWh * (1 - pow(1 - g.hourlyLoss, 1 / ticksPerHour));
      g.currentWh = Math.max(0, g.currentWh - lossWh);
      storageLossWh += lossWh;
    }
    if (g.paused) {
      if (!optimizeCommitment) {
        recordDispatchTarget(now, g.id, 0);
      }
      if (hasMinimumStableOutput) {
        generator.committed = false;
      }
      g.currentW = Math.max(
        0,
        g.currentW - (g.peakW * stepMinutes) / g.spinMinutes,
      ); // ramp down
      if (storage) {
        storedWh += g.currentWh;
      }
      if (hydro && g.yearsToBuildLeft === 0) {
        hydroReservoirWh += g.reservoirWh || 0;
        hydroReservoirCapacityWh += capacityWh;
      }
      if (!simulated && g.tracksStarts) {
        g.generatingLastRealTick = hasMinimumStableOutput
          ? !!generator.committed
          : g.currentW > 0;
      }
      return;
    }
    if (g.yearsToBuildLeft === 0) {
      if (g.fuel) {
        // Capable of generating electricity
        const targetW = Math.max(0, now.demandW - (supply - charge));
        const requiredTargetW = Math.max(targetW, mandatedW);
        switch (g.fuel) {
          case "Sun":
            // Trackers raise morning and evening output; the array still clips at nameplate.
            g.currentW =
              availablePeakW *
              Math.min(
                1,
                solarOutputFactor *
                  trackerOutputMultiplier(g, tickDate.minuteOfDay),
              );
            break;
          case "Wind":
            g.currentW =
              availablePeakW *
              getTerrainWindOutputFactor(state, g, now.windKph);
            break;
          case "Offshore Wind":
            g.currentW =
              availablePeakW *
              getTerrainWindOutputFactor(
                state,
                g,
                now.windKph,
                now.windOffshoreKph,
              );
            break;
          case "Airborne Wind":
            g.currentW = availablePeakW * airborneWindOutputFactor;
            break;
          default: // Produce what customers and storage need; spare capacity is not energy.
            // If there's a battery after this plant, the dispatch request includes the extra
            // output the existing storage policy would use to charge it beyond current demand.
            const dispatchTargetW = Math.min(
              dispatchPeakW,
              indexOfLastUnchargedBattery >= 0 &&
                i < indexOfLastUnchargedBattery
                ? Math.max(
                    mandatedW,
                    now.demandW + totalChargeNeeded - (supply - charge),
                  )
                : requiredTargetW,
            );
            if (!optimizeCommitment) {
              recordDispatchTarget(now, g.id, dispatchTargetW);
            }

            let committedTargetW = dispatchTargetW;
            if (hasMinimumStableOutput) {
              if (dispatchTargetW > 0) {
                generator.committed = true;
              } else if (generator.committed) {
                const keepOnline =
                  !optimizeCommitment ||
                  shouldKeepGeneratorCommitted({
                    facilityId: g.id,
                    forecast: state.timeline,
                    fromIndex: forecastIndexAt(state, now.minute),
                    startCost:
                      (generator.costPerStart || 0) *
                      GAME_TO_REAL_YEARS *
                      operatingCostEscalation(state, generator, tickDate) *
                      (tickStoryEffects.operatingCostMultipliersByFuel?.[
                        generator.fuel
                      ] || 1),
                    minimumOperatingCost: (futureTick) =>
                      minimumStableOperatingCost(
                        state,
                        generator,
                        futureTick,
                        stepMinutes,
                      ),
                  });
                generator.committed = keepOnline;
              }
              committedTargetW = generator.committed
                ? Math.max(
                    dispatchTargetW,
                    Math.min(
                      dispatchPeakW,
                      g.peakW *
                        outputFactor *
                        (generator.minimumStableOutput || 0),
                    ),
                  )
                : 0;
            }

            const rampW = (g.peakW * stepMinutes) / g.spinMinutes;
            g.currentW = Math.min(
              dispatchPeakW,
              committedTargetW > g.currentW
                ? Math.min(committedTargetW, g.currentW + rampW)
                : Math.max(committedTargetW, g.currentW - rampW),
            );
            // Setup can show surplus capacity even when dispatch follows demand. Hydro stays
            // at its dispatched output so stored water is not counted repeatedly as energy.
            if (!hydro) {
              spareGenerationW += Math.max(0, dispatchPeakW - g.currentW);
            }
            break;
        }
        if (
          (peerSettlement ||
            transmission.sellingRule === "PROFITABLE" ||
            customerChargeRequestW > 0) &&
          !hydro &&
          !WEATHER_DEPENDENT_FUELS.includes(g.fuel) &&
          previousW > 0 &&
          g.currentW > 0 &&
          (hasMinimumStableOutput
            ? generator?.committed
            : requiredTargetW > 0 ||
              (i < indexOfLastUnchargedBattery && totalChargeNeeded > 0))
        ) {
          const headroom = {
            generator: g,
            costPerMWh: incrementalGenerationCostPerMWh(
              g,
              now.minute,
              peerFuelPrices(),
              carbonFee,
              operatingCostEscalation(state, g, tickDate),
              tickStoryEffects.operatingCostMultipliersByFuel?.[g.fuel] || 1,
            ),
            watts: Math.max(
              0,
              Math.min(
                dispatchPeakW,
                previousW + (g.peakW * stepMinutes) / g.spinMinutes,
              ) - g.currentW,
            ),
          };
          if (peerSettlement || transmission.sellingRule === "PROFITABLE")
            peerHeadroom.push(headroom);
          if (customerChargeHeadroom && headroom.watts > 0)
            customerChargeHeadroom.push(headroom);
        }
        supply += g.currentW;
        supplyByFuel[g.fuel] = (supplyByFuel[g.fuel] || 0) + g.currentW;
        if (hydro) {
          const generatedWh = (g.currentW / ticksPerHour) * GAME_TO_REAL_YEARS;
          if (settleWater) {
            // Release any water the derated or water-limited turbine could not pass.
            const bypassWh = Math.max(0, requiredReleaseWh - generatedWh);
            g.hydroLastBypassWh = bypassWh;
            g.reservoirWh = Math.max(0, poolWh - generatedWh - bypassWh);
          }
          hydroMandatedReleaseW += Math.min(g.currentW, mandatedW);
        }
        if (
          g.tracksStarts &&
          !preRoll &&
          !previouslyCommitted &&
          (hasMinimumStableOutput ? generator.committed : g.currentW > 0)
        ) {
          startedFacilityIds.add(g.id);
        }
        if (!simulated && g.tracksStarts) {
          g.generatingLastRealTick = hasMinimumStableOutput
            ? !!generator.committed
            : g.currentW > 0;
        }
      }
      if (g.peakWh) {
        // Capable of storing electricity
        const targetW = Math.max(0, now.demandW - (supply - charge));
        if (g.currentWh > 0 && targetW > 0) {
          // If there's a need and we have charge, discharge
          g.currentW = Math.min(
            availablePeakW,
            targetW,
            g.currentWh * ticksPerHour,
          );
          g.currentWh = Math.max(0, g.currentWh - g.currentW / ticksPerHour);
          supply += g.currentW;
          dischargedW += g.currentW;
        } else if (
          !peerSettlement &&
          g.currentWh < usableWh &&
          supply - charge > now.demandW
        ) {
          // The grid draw is capped before conversion losses. All round-trip losses are
          // applied on charging, so discharge can use the stored energy directly.
          const gridChargeW = Math.min(
            availablePeakW,
            supply - now.demandW - charge,
            ((usableWh - g.currentWh) * ticksPerHour) / g.roundTripEfficiency,
          );
          g.currentW = -gridChargeW * g.roundTripEfficiency;
          g.currentWh = Math.min(
            usableWh,
            g.currentWh - g.currentW / ticksPerHour,
          );
          charge += gridChargeW;
          storageLossWh += (gridChargeW + g.currentW) / ticksPerHour;
        } else {
          // Otherwise, don't charge or discharge: reset to 0
          g.currentW = 0;
        }
        totalChargeNeeded -= chargeRequests.get(g.id) || 0;
        storedWh += g.currentWh;
      }
      // Report capacity that automatic dispatch can actually add within the next 15 minutes.
      // Keep this response window fixed even when long forecasts integrate hourly samples.
      // Ramping, weather/event derates and remaining water/charge constrain that headroom.
      if (isStorage(g)) {
        const dischargeW = Math.min(
          availablePeakW,
          g.currentWh * TICKS_PER_HOUR,
        );
        const currentGridW =
          g.currentW < 0 ? g.currentW / g.roundTripEfficiency : g.currentW;
        const watts = Math.max(0, dischargeW - currentGridW);
        reachableHeadroomW += watts;
        storageHeadroom.set(g.id, { peakW: availablePeakW, watts });
      } else if (!WEATHER_DEPENDENT_FUELS.includes(g.fuel)) {
        const energyLimitedPeakW = hydro
          ? Math.min(
              availablePeakW,
              (Math.max(
                0,
                (g.reservoirWh || 0) - capacityWh * HYDRO_DEADPOOL_FRACTION,
              ) *
                TICKS_PER_HOUR) /
                GAME_TO_REAL_YEARS,
            )
          : availablePeakW;
        reachableHeadroomW += Math.max(
          0,
          Math.min(
            energyLimitedPeakW - g.currentW,
            (g.peakW * TICK_MINUTES) / g.spinMinutes,
          ),
        );
      }
      if (hydro) {
        hydroReservoirWh += g.reservoirWh || 0;
        hydroReservoirCapacityWh += capacityWh;
      }
    }
  });
  // Weather generation serves load first; never buy an entitlement merely to export it.
  const redundantEntitlementW = Math.min(
    entitlementDeliveredW,
    Math.max(
      0,
      supply -
        charge -
        now.demandW -
        // Co-op charging is deferred; single-player charging is already included in charge.
        (peerSettlement && dischargedW === 0 ? agreementStorageDemandW : 0),
    ),
  );
  entitlementDeliveredW -= redundantEntitlementW;
  supply -= redundantEntitlementW;
  // Seasonal and firm regional contracts are genuine backup: serve only the residual
  // load after the native fleet and take-or-pay deliveries, before expensive spot purchases.
  let coveredLeft = entitlementDeliveredW;
  let backupLeft = Math.min(
    backupAgreementCapacityW,
    Math.max(0, now.demandW - (supply - charge)),
  );
  supply += backupLeft;
  entitlementDeliveredW += backupLeft;
  const coveredReservations = entitlementOffers.map((source) => {
    const isBackup = backupAgreement(source);
    const watts = Math.min(
      isBackup ? backupLeft : coveredLeft,
      source.capacityW,
    );
    if (isBackup) backupLeft -= watts;
    else coveredLeft -= watts;
    return { offer: source.offer, watts };
  });
  const importReservations = coveredReservations;
  // One charge budget spans native surplus, peer purchases and external markets.
  const chargeCapacityW = () =>
    dischargedW > 0
      ? 0
      : facilities.reduce((sum, battery) => {
          if (
            !isStorage(battery) ||
            battery.paused ||
            battery.yearsToBuildLeft > 0 ||
            battery.currentW > 0
          )
            return sum;
          return (
            sum +
            storageChargeCapacity(
              battery,
              storageHeadroom,
              ticksPerHour,
              settlementEndMinute,
            )
          );
        }, 0);
  const chargeStorage = (availableW: number) => {
    if (dischargedW > 0) return;
    let remaining = availableW;
    for (const battery of facilities) {
      if (
        !isStorage(battery) ||
        battery.paused ||
        battery.yearsToBuildLeft > 0 ||
        battery.currentW > 0
      )
        continue;
      const draw = Math.max(
        0,
        Math.min(
          remaining,
          storageChargeCapacity(
            battery,
            storageHeadroom,
            ticksPerHour,
            settlementEndMinute,
          ),
        ),
      );
      battery.currentW -= draw * battery.roundTripEfficiency;
      battery.currentWh = Math.min(
        usableStorageWh(battery, settlementEndMinute),
        battery.currentWh + (draw * battery.roundTripEfficiency) / ticksPerHour,
      );
      const headroom = storageHeadroom.get(battery.id);
      if (headroom) {
        const watts = Math.max(
          0,
          Math.min(headroom.peakW, battery.currentWh * TICKS_PER_HOUR) -
            battery.currentW / battery.roundTripEfficiency,
        );
        reachableHeadroomW += watts - headroom.watts;
        headroom.watts = watts;
      }
      storedWh += (draw * battery.roundTripEfficiency) / ticksPerHour;
      charge += draw;
      storageLossWh +=
        (draw * (1 - battery.roundTripEfficiency)) / ticksPerHour;
      remaining -= draw;
    }
  };
  let peer: PeerSettlement | undefined;
  if (peerSettlement) {
    const { plan, peerExportHeadroom, nativeForExports } = preparePeerPlan(
      state,
      now,
      {
        peerHeadroom,
        storageChargeW:
          transmission.buyingRule === "SHORTAGES_AND_STORAGE"
            ? chargeCapacityW()
            : 0,
        supply,
        charge,
        entitlementDeliveredW,
        entitlementCapacityW,
        entitlementOffers,
      },
    );
    peer = yield plan;
    let extra = Math.max(
      0,
      (peer?.exportedW || 0) -
        nativeForExports(hasAgreements, peer?.contractExportedW),
    );
    for (const item of peerExportHeadroom) {
      const { generator, watts } = item;
      const delivered = Math.min(watts, extra);
      item.watts -= delivered;
      generator.currentW += delivered;
      supply += delivered;
      supplyByFuel[generator.fuel] =
        (supplyByFuel[generator.fuel] || 0) + delivered;
      spareGenerationW -= delivered;
      reachableHeadroomW = Math.max(0, reachableHeadroomW - delivered);
      extra -= delivered;
    }
    supply += (peer?.importedW || 0) - (peer?.exportedW || 0);
    chargeStorage(
      Math.max(0, supply - charge - now.demandW - (peer?.importedW || 0)),
    );
  }
  transmission.lines.forEach((line) => {
    if (ownedUtilityConnection(state, line.corridorId)) line.currentFlowW = 0;
  });
  const operatingLines = transmission.lines.filter(
    ({ yearsToBuildLeft, corridorId }) =>
      yearsToBuildLeft <= 0 &&
      !isPeerCorridorId(corridorId) &&
      !ownedUtilityConnection(state, corridorId),
  );
  const intertieContext = intertieContextForGame(state);
  const tradingYear = intertieYear(now.minute, state.startingYear);
  let transmissionCapacity = 0;
  let marketImportLimitW = 0;
  const offers: (IntertieOffer & { emissionsKgco2ePerMWh: number })[] = [];
  for (const line of operatingLines) {
    const rating = transmissionRatingW(line, now);
    const limits = intertieOfferLimits(line, intertieContext, now.minute, now);
    const pricePerMWh = adjacentMarketPricePerMWh(
      line.corridorId,
      intertieContext,
      now.minute,
      now,
    );
    transmissionCapacity += rating;
    offers.push({
      ...limits,
      lineId: `${state.multiplayer?.seat ?? "local"}:${line.id}`,
      lineImportLimitW: rating,
      pricePerMWh,
      emissionsKgco2ePerMWh: limits.marketId
        ? importEmissionsKgco2ePerMWh(limits.marketId, tradingYear)
        : 0,
    });
  }
  marketImportLimitW = allocateIntertieFlows(
    offers,
    Infinity,
    0,
    importReservations,
  ).importedW.reduce((sum, w) => sum + w, 0);
  // Off-peak top-ups use inexpensive, already-running local generators. Reserve
  // enough rampable power for the grid, use true surplus first and never buy imports
  // for the household fleet. Electricity only reaches batteries after it is generated.
  if (
    customerChargeHeadroom?.length &&
    !peer?.importedW &&
    supply - charge >= now.demandW
  ) {
    const surplusW = supply - charge - now.demandW;
    const chargeBudgetW =
      surplusW +
      reachableHeadroomW -
      now.demandW * CUSTOMER_BATTERIES.chargingReserveShare;
    let extraW = Math.min(customerChargeRequestW, chargeBudgetW) - surplusW;
    const maxCost =
      CUSTOMER_BATTERIES.maximumChargingCostPerMWh *
      getInflationIndex(tickDate, state.startingYear, state.seed);
    for (const item of customerChargeHeadroom.sort(
      (a, b) => a.costPerMWh - b.costPerMWh,
    )) {
      if (extraW <= 0 || item.costPerMWh > maxCost) break;
      const watts = Math.min(extraW, item.watts);
      const generator = item.generator;
      generator.currentW += watts;
      supply += watts;
      supplyByFuel[generator.fuel] =
        (supplyByFuel[generator.fuel] || 0) + watts;
      spareGenerationW -= watts;
      reachableHeadroomW -= watts;
      item.watts -= watts;
      extraW -= watts;
    }
  }
  const batteryAfter = trackCustomerBattery
    ? dispatchCustomerBattery(batteryFleet, batteryBefore.storedWh, {
        rooftopSurplusW: now.rooftopSurplusW ?? 0,
        gridSurplusW: Math.max(
          0,
          supply - charge - now.demandW - (peer?.importedW ?? 0),
        ),
        stepMinutes,
        enabled: batteryEnabled && batteryBefore.dischargeW === 0,
        peak: batteryPeak,
      })
    : EMPTY_CUSTOMER_BATTERY_DISPATCH;
  if (trackCustomerBattery) {
    now.customerBatteryWh = batteryAfter.storedWh;
    now.customerBatteryChargeW = batteryAfter.chargeW;
    now.customerBatteryGridChargeW = batteryAfter.gridChargeW;
    now.customerBatteryLossWh = batteryBefore.lossWh + batteryAfter.lossWh;
  }
  let grossLocalSupplyW =
    supply -
    entitlementDeliveredW -
    (peer?.importedW || 0) +
    (peer?.exportedW || 0);
  const peerStorageImportedW = peer?.storageImportedW || 0;
  const localSupplyW =
    supply - charge - peerStorageImportedW - batteryAfter.gridChargeW;
  const sales = agreementSaleOffers(
    state,
    now,
    entitlementMinute,
    excludedAgreementId,
  );
  const contractedExports = sales.length
    ? allocateIntertieFlows(
        sales.map(({ offer }) => offer),
        0,
        peer?.importedW
          ? 0
          : Math.max(0, localSupplyW - entitlementDeliveredW - now.demandW),
      ).exportedW
    : [];
  const agreementExportedW = contractedExports.reduce((sum, w) => sum + w, 0);
  if (agreementExportedW > 0) {
    // Signed deliveries get first use of shared regional demand and access.
    for (const offer of offers) {
      let marketUsedW = 0;
      let accessUsedW = 0;
      sales.forEach(({ offer: sale }, index) => {
        if (offer.marketId && sale.marketId === offer.marketId)
          marketUsedW += contractedExports[index];
        if (offer.accessId && sale.accessId === offer.accessId)
          accessUsedW += contractedExports[index];
      });
      if (offer.marketExportLimitW !== undefined)
        offer.marketExportLimitW -= marketUsedW;
      if (offer.accessExportLimitW !== undefined)
        offer.accessExportLimitW -= accessUsedW;
    }
  }
  const marketExportLimitW = allocateIntertieFlows(
    offers,
    0,
    Infinity,
  ).exportedW.reduce((sum, w) => sum + w, 0);
  // Acquired supply can arrive on a separate supplier interface. Only reservations
  // on this company's operating lines consume capacity available to the spot market.
  const occupiedW = importReservations.reduce(
    (total, { offer, watts }) =>
      offers.some((line) => line.lineId === offer.lineId)
        ? total + watts
        : total,
    0,
  );
  const clearing = clearTransmissionMarket({
    // Contract/load arithmetic may leave a few ULPs at the served-load boundary.
    localSupplyW: hasAgreements
      ? supplyAtDemandBoundary(localSupplyW - agreementExportedW, now.demandW)
      : localSupplyW,
    demandW: now.demandW,
    capacityW: Math.max(0, transmissionCapacity - occupiedW),
    importLimitW: marketImportLimitW,
    exportLimitW: marketExportLimitW,
    buyingRule:
      (peer?.exportedW || 0) > 0 || agreementExportedW > 0
        ? "NONE"
        : transmission.buyingRule,
    sellingRule: (peer?.importedW || 0) > 0 ? "NONE" : transmission.sellingRule,
    storageChargeW: Math.max(0, chargeCapacityW() - peerStorageImportedW),
  });
  const importedW =
    clearing.importedW + (peer?.importedW || 0) + entitlementDeliveredW;
  const storageImportedW = clearing.storageImportedW + peerStorageImportedW;
  const flows = allocateIntertieFlows(
    offers,
    clearing.importedW,
    clearing.exportedW,
    importReservations,
  );
  let additionalExportW = 0;
  if (
    transmission.sellingRule === "PROFITABLE" &&
    importedW === 0 &&
    localSupplyW >= now.demandW
  ) {
    const matched = allocateProfitableExports(
      offers,
      clearing.exportedW,
      peerHeadroom,
    );
    flows.exportedW = matched.exportedW;
    matched.generationW.forEach((watts, i) => {
      const { generator } = peerHeadroom[i];
      generator.currentW += watts;
      supplyByFuel[generator.fuel] =
        (supplyByFuel[generator.fuel] || 0) + watts;
      spareGenerationW -= watts;
      reachableHeadroomW = Math.max(0, reachableHeadroomW - watts);
      additionalExportW += watts;
    });
    grossLocalSupplyW += additionalExportW;
  }
  const exportedW =
    clearing.exportedW +
    additionalExportW +
    (peer?.exportedW || 0) +
    agreementExportedW;
  chargeStorage(storageImportedW);
  if (
    transmission.buyingRule === "SHORTAGES_AND_STORAGE" ||
    storageImportedW > 0
  )
    now.storageImportedW = storageImportedW;
  else delete now.storageImportedW;
  // Keep the row readings aligned with the aggregate flow written to this tick, including
  // month-boundary pre-rolls: those replace the live current tick with the new weather frame.
  // Forecasts dispatch cloned lines; only their current-tick readings are copied back below.
  operatingLines.forEach((line, index) => {
    line.currentFlowW =
      flows.importedW[index] -
      flows.exportedW[index] +
      coveredReservations.reduce(
        (sum, reservation) =>
          sum +
          (reservation.offer.lineId === offers[index].lineId
            ? reservation.watts
            : 0),
        0,
      );
  });
  let importCostPerHour = 0;
  let exportRevenuePerHour = 0;
  let importEmissionsWeight = 0;
  let importEmissionsBasisW = 0;
  offers.forEach((offer, index) => {
    importCostPerHour += flows.importedW[index] * offer.pricePerMWh;
    exportRevenuePerHour += flows.exportedW[index] * offer.pricePerMWh;
    // Actual imports carry their own mix; with none flowing, show the mix that would arrive.
    const basisW = importedW > 0 ? flows.importedW[index] : offer.importLimitW;
    importEmissionsWeight += basisW * offer.emissionsKgco2ePerMWh;
    importEmissionsBasisW += basisW;
  });
  importCostPerHour += (peer?.importedW || 0) * peerTradePrice(state, now);
  exportRevenuePerHour += (peer?.exportedW || 0) * peerTradePrice(state, now);
  if (peer?.importedW) importCostPerHour += peer.contractAdjustment ?? 0;
  if (peer?.exportedW) exportRevenuePerHour += peer.contractAdjustment ?? 0;
  const agreementSettlements: import("../Types").PowerAgreementSettlement[] =
    [];
  for (const [index, offer] of entitlementOffers.entries()) {
    const delivered = coveredReservations[index].watts;
    importCostPerHour += delivered * offer.pricePerMWh;
    const availableW = (
      readinessAgreements.find((source) => source.id === offer.id) ?? offer
    ).capacityW;
    const minutes = agreementIntervalMinutes(
      agreementStart,
      agreementEnd,
      offer.startMinute,
      offer.endMinute,
    );
    const energyFactor = ((minutes / 60) * GAME_TO_REAL_YEARS) / 1e6;
    const availableMWh = availableW * energyFactor;
    const usefulMWh = delivered * energyFactor;
    agreementSettlements.push({
      agreementId: offer.id,
      availableMWh,
      usefulMWh,
      payment: usefulMWh * offer.pricePerMWh,
      availableValue: availableMWh * offer.pricePerMWh,
      usefulValue: usefulMWh * offer.pricePerMWh,
    });
    importEmissionsWeight += delivered * offer.emissionsKgPerMWh;
    importEmissionsBasisW += delivered;
  }
  const spotAndPeerRevenuePerHour = exportRevenuePerHour;
  let agreementRevenue = 0;
  sales.forEach((sale, index) => {
    const soldW = contractedExports[index];
    const minutes = agreementIntervalMinutes(
      agreementStart,
      agreementEnd,
      sale.startMinute,
      sale.endMinute,
    );
    const soldMWh = (((soldW * minutes) / 60) * GAME_TO_REAL_YEARS) / 1e6;
    const payment = soldMWh * sale.offer.pricePerMWh;
    agreementRevenue += payment;
    exportRevenuePerHour += soldW * sale.offer.pricePerMWh;
    agreementSettlements.push({
      agreementId: sale.id,
      availableMWh: soldMWh,
      usefulMWh: soldMWh,
      availableValue: payment,
      usefulValue: payment,
      payment,
    });
  });
  importEmissionsWeight +=
    (peer?.importedW || 0) * (peer?.importEmissionsKgPerMWh || 0);
  importEmissionsBasisW += peer?.importedW || 0;
  const flowW = importedW + exportedW;
  const marketPricePerMWh =
    flowW > 0
      ? (importCostPerHour + exportRevenuePerHour) / flowW
      : transmissionCapacity > 0
        ? offers.reduce((sum, offer) => sum + offer.pricePerMWh, 0) /
          offers.length
        : 0;
  supply = clearing.localAvailableSupplyW;
  if (hasAgreements) {
    now.entitlementImportedW = entitlementDeliveredW;
    now.entitlementImportCapacityW = entitlementCapacityW;
    now.agreementImportedW = Object.fromEntries(
      entitlementOffers.map(({ id }, index) => [
        id,
        coveredReservations[index].watts,
      ]),
    );
  }
  now.importedW = importedW;
  now.exportedW = exportedW;
  if (agreementExportedW > 0) now.agreementExportedW = agreementExportedW;
  else delete now.agreementExportedW;
  now.transmissionCapacityW = transmissionCapacity;
  now.marketPricePerMWh = marketPricePerMWh;
  now.supplyW = supply;
  // Firm agreement headroom uses its own access limits, including when spot buying is off.
  const agreementHeadroomOffers = entitlementOffers.map((source, index) => ({
    ...source.offer,
    importLimitW: source.capacityW - coveredReservations[index].watts,
  }));
  const remainingImportHeadroomW = hasAgreements
    ? allocateIntertieFlows(
        agreementHeadroomOffers.filter(
          (_offer, index) => entitlementOffers[index].firm,
        ),
        Infinity,
        0,
        [
          ...importReservations,
          ...offers.map((offer, index) => ({
            offer,
            watts: flows.importedW[index] + flows.exportedW[index],
          })),
        ],
      ).importedW.reduce((sum, watts) => sum + watts, 0)
    : 0;
  now.availableSupplyW =
    supply + spareGenerationW + exportedW + remainingImportHeadroomW;
  // Surplus exports are interruptible under the game policy and can be redirected locally.
  now.reserveW =
    supply -
    now.demandW +
    reachableHeadroomW +
    exportedW +
    remainingImportHeadroomW;
  now.importKgco2ePerMWh =
    importEmissionsBasisW > 0
      ? importEmissionsWeight / importEmissionsBasisW
      : 0;

  now.supplyByFuel = supplyByFuel;
  now.storedWh = storedWh;
  now.storageLossWh = storageLossWh;
  now.storageChargeW = charge;
  now.storageDischargeW = dischargedW;
  now.hydroReservoirWh = hydroReservoirWh;
  now.hydroReservoirCapacityWh = hydroReservoirCapacityWh;
  now.hydroSpillWh = hydroSpillWh;
  now.hydroMandatedReleaseW = hydroMandatedReleaseW;

  // Update finances
  const supplyWh =
    (Math.min(now.supplyW, now.demandW) / ticksPerHour) * GAME_TO_REAL_YEARS;
  // Scale the representative simulated day to the real month it stands for.
  const demandWh = (now.demandW / ticksPerHour) * GAME_TO_REAL_YEARS;
  // Re-read the base rate for live slider edits; demand forecasts may have been
  // generated before that edit. Forecast passes advance their own policy copy.
  now.customerBillingRate = customerBillingRate(
    state,
    now,
    customerBaseRateAt(state, tickDate),
  );
  const customerRevenue =
    (supplyWh / 1000) * (now.customerBillingRate ?? state.dollarsPerkWh);
  const importedWh = (importedW / ticksPerHour) * GAME_TO_REAL_YEARS;
  const exportedWh = (exportedW / ticksPerHour) * GAME_TO_REAL_YEARS;
  const physicalImportExpenses =
    importedW > 0
      ? (importedWh / 1000000) * (importCostPerHour / importedW)
      : 0;
  const agreementClosingExpenses: Record<string, number> = {};
  const monthlyAgreementTopUp =
    settleAgreementAccounts && !preRoll && advanceConstruction
      ? recordAgreementSettlements(
          state,
          agreementStart,
          agreementEnd,
          agreementSettlements,
          agreementClosingExpenses,
        )
      : 0;
  const unusedAgreementExpenses = monthlyAgreementTopUp;
  const expensesImports = physicalImportExpenses + unusedAgreementExpenses;
  if (hasAgreements) {
    now.agreementUnusedExpenses = unusedAgreementExpenses;
    if (Object.keys(agreementClosingExpenses).length)
      now.agreementClosingExpenses = agreementClosingExpenses;
    else delete now.agreementClosingExpenses;
    now.agreementAvailableMWh = Object.fromEntries(
      agreementSettlements.map((entry) => [
        entry.agreementId,
        entry.availableMWh,
      ]),
    );
    now.agreementUsefulMWh = Object.fromEntries(
      agreementSettlements.map((entry) => [entry.agreementId, entry.usefulMWh]),
    );
    now.agreementPayments = Object.fromEntries(
      agreementSettlements.map((entry) => [entry.agreementId, entry.payment]),
    );
    now.agreementUsefulValues = Object.fromEntries(
      agreementSettlements.map((entry) => [
        entry.agreementId,
        entry.usefulValue ??
          entry.usefulMWh *
            (entitlementOffers.find((source) => source.id === entry.agreementId)
              ?.pricePerMWh ?? 0),
      ]),
    );
  }
  // Keep instantaneous sales in the displayed price and no-elapsed preview. Settled
  // sales use the same delivery overlap as the meter, including a partial forecast hour.
  const revenueExports =
    agreementExportedW > 0 && agreementEnd > agreementStart
      ? agreementRevenue +
        ((spotAndPeerRevenuePerHour / ticksPerHour) * GAME_TO_REAL_YEARS) / 1e6
      : exportedW > 0
        ? (exportedWh / 1000000) * (exportRevenuePerHour / exportedW)
        : 0;
  // Immediate choice and retrofit transactions belong to the frame of the tick they were made
  // in. At a month's last tick the clock clamps prev and now to the same final frame, whose cash
  // already carries them, so that pass still reports them in the frame's revenue and expenses but
  // leaves them out of its cash delta. A current-tick re-forecast passes a copied frame and
  // re-adds each exactly once.
  const rebookingFrame = prev === now;
  const bookedThisFrame = (event: ActiveWorldEventType) =>
    event.startsMinute === now.minute;
  // Forecast payments are virtual receipts through this same transaction owner. Live state
  // only receives a receipt when updateWorldEvents activates the event at its owning boundary.
  const rules = scenarioRules(
    getScenario(state.scenarioId, state.customScenario),
    state,
  );
  const futureContext =
    rules &&
    now.minute > state.date.minute &&
    now.minute % MINUTES_PER_MONTH === 0
      ? storyContextAt(state, tickDate)
      : undefined;
  const futureReceipts =
    rules &&
    !state.storyEffectsDisabled &&
    now.minute > state.date.minute &&
    now.minute % MINUTES_PER_MONTH === 0
      ? [
          ...resolveStoryAtDate(futureContext!).occurrences,
          ...futureContext!.occurrences.filter(
            (event) =>
              event.attributes.ruleChoice === true &&
              event.attributes.automatic === true &&
              event.startsMinute === now.minute,
          ),
        ].filter(
          (event) =>
            (event.attributes.ruleEvent === true ||
              event.attributes.ruleChoice === true) &&
            event.forecastable !== false &&
            !state.worldEvents.occurrences.some(
              (recorded) => recorded.key === event.key,
            ),
        )
      : [];
  const transactionOccurrences = futureReceipts.length
    ? [...state.worldEvents.occurrences, ...futureReceipts]
    : state.worldEvents.occurrences;
  const choiceGrant = transactionOccurrences
    .filter(
      (event) =>
        (event.attributes.scenarioChoice === true ||
          event.attributes.ruleEvent === true) &&
        bookedThisFrame(event),
    )
    .reduce(
      (total, event) => total + Number(event.attributes.upfrontGrant || 0),
      0,
    );
  // A signed retrofit receipt documents a transfer. Only the amount actually
  // posted to this frame's accounts may enter a fresh dispatch.
  const immediateCosts = transactionOccurrences
    .filter(
      (event) =>
        (event.attributes.scenarioChoice === true ||
          event.attributes.ruleEvent === true) &&
        bookedThisFrame(event),
    )
    .reduce(
      (total, event) => total + Number(event.attributes.cost || 0),
      (now.expensesRenewal ?? 0) + (now.expensesRetrofit ?? 0),
    );
  // Contract compensation is a non-sale transfer. Keep physical imports,
  // export revenue and facility earnings independent of any missed delivery.
  const compensation = peer?.penaltyReceived ?? 0;
  const penalty = peer?.penaltyPaid ?? 0;
  const revenue =
    customerRevenue +
    revenueExports +
    compensation +
    (rebookingFrame ? 0 : choiceGrant);

  // Attribute sales proportionally to gross local output and imports. Using net supply
  // after charging or exports would credit local facilities with more than the company earned.
  // The imported share remains outside local facility lifetime revenue.
  const revenueBasisW = grossLocalSupplyW + importedW - storageImportedW;
  const revenuePerSuppliedW =
    revenueBasisW > 0 ? (customerRevenue + revenueExports) / revenueBasisW : 0;
  const settleLoans = !preRoll && advanceConstruction;
  const {
    expensesOM,
    expensesFuel,
    expensesCarbonFee,
    expensesInterest,
    principalRepayment,
    transmissionPrincipalRepayment,
    corporatePrincipalRepayment,
    kgco2e,
  } = settleOperatingAccounts(state, prev, now, {
    tickDate,
    tickStoryEffects,
    startedFacilityIds,
    revenuePerSuppliedW,
    carbonFee,
    ticksPerMonth,
    ticksPerYear,
    ticksPerHour,
    advanceConstruction,
    settleLoans,
    simulated,
    oneTimeCosts: rebookingFrame ? 0 : immediateCosts,
    lines: transmission.lines,
  });

  // Customers
  // Demand is the customer count times a multiple, so a run that blacks out for long enough
  // rounds its last customer away and arrives here with no demand at all. Without the guard that
  // is 0/0, and the NaN goes straight into the customer count and the cash balance and stays
  // there -- a lost game turned into a corrupted one, with no way back to a number
  const percentDemandUnfulfilled =
    demandWh > 0 ? (demandWh - supplyWh) / demandWh : 0;
  const scenario =
    getScenario(state.scenarioId, state.customScenario) || SCENARIOS[0];
  const organicGrowthRate =
    ORGANIC_GROWTH_MAX_ANNUAL -
    (scenario.retainCustomersDuringShortages
      ? 0
      : difficulty.blackoutPenalty * percentDemandUnfulfilled);

  // Save new financial info
  now.customerRate = updateCustomerRate(
    prev.customerRate || state.customerRate,
    prev.customerBillingRate ?? state.dollarsPerkWh,
    tickScale,
  );
  now.customers = nextCustomerCount({
    customers: prev.customers,
    customerRate: now.customerRate,
    marketRate: getMarketRate(
      legacyMarketReferenceRate(state, scenario),
      tickDate,
      state.startingYear,
      state.seed,
    ),
    marketSize: customerMarketSizeAt(state.customerMarketSize, now.minute),
    ownership: scenario.ownership,
    organicGrowthRate,
    tickScale,
  });
  if (
    state.utilityExpansion?.networkAssets.length &&
    !preRoll &&
    advanceConstruction
  ) {
    const retention = Math.min(
      1,
      now.customers /
        (scratch.retentionBaseline ??
          expansionRetentionBaseline(state, now.minute)),
    );
    state.utilityExpansion.networkAssets.forEach((asset) => {
      asset.retentionLowWatermark = Math.min(
        asset.retentionLowWatermark,
        retention,
      );
    });
  }
  now.cash = Math.round(
    prev.cash +
      revenue -
      expensesImports -
      penalty -
      expensesOM -
      expensesFuel -
      expensesCarbonFee -
      expensesInterest -
      (now.expensesPolicy || 0) -
      principalRepayment -
      transmissionPrincipalRepayment -
      corporatePrincipalRepayment,
  );
  now.netWorth = getNetWorth(
    facilities,
    now.cash,
    now.minute,
    transmission.lines,
    state,
  );
  now.revenue = revenue + (rebookingFrame ? choiceGrant : 0);
  now.revenueExports = revenueExports;
  now.revenueGrants = choiceGrant + compensation;
  now.expensesImports = expensesImports;
  now.expensesOM = expensesOM + penalty + (rebookingFrame ? immediateCosts : 0);
  now.expensesFuel = expensesFuel;
  now.expensesCarbonFee = expensesCarbonFee;
  // Closing reuses the last frame. Cash already paid the earlier interval,
  // but both interest charges must reach the monthly statement.
  if (advanceConstruction)
    now.expensesInterest =
      expensesInterest +
      (settleLoans && rebookingFrame ? now.expensesInterest : 0);
  now.localKgco2e = kgco2e;
  now.importedKgco2e = (importedWh / 1000000) * now.importKgco2ePerMWh;
  // Deliberately added here and not to the `kgco2e` accumulator above, which is what
  // expensesCarbonFee is charged on. A carbon fee prices what a grid burns in the jurisdiction
  // levying it; embodied emissions are mostly incurred in someone else's supply chain, years
  // earlier, and are not what such a scheme reaches. They still count towards the score.
  now.constructionKgco2e = constructionKgco2e;
  now.kgco2e = now.localKgco2e + now.importedKgco2e + now.constructionKgco2e;
  // Deliberately this tick's own month rather than `date`, which is the month the game is
  // actually in and is shared by every tick of a forecast. Reading it from the tick is what lets
  // the same line serve the record and the projection: history keeps what the rate was, and the
  // forecast walks prime out to wherever it is heading instead of flat-lining today's value all
  // the way to December. The credit premium is held fixed across the horizon on purpose - what
  // the player does between now and then is exactly what a forecast cannot know.
  const tickMonth = getMonthYearFromMinute(now.minute, state.startingYear);
  now.inflationRate = getInflationRate(tickMonth, state.seed);
  now.interestRate = getPrimeRate(tickMonth, state.seed) * state.creditPremium;

  if (noElapsed) {
    for (const { node, value } of noElapsed.facilities) {
      const output = node.currentW,
        committed = node.committed;
      for (const key of Object.keys(node))
        if (!(key in value))
          delete (node as unknown as Record<string, unknown>)[key];
      Object.assign(node, value, { currentW: output, committed });
      const headroom = storageHeadroom.get(node.id);
      if (isStorage(node) && headroom) {
        // A refresh retains the original charge. Undo any discharge headroom
        // attributed to temporary charging, while keeping interruptible demand.
        const currentGridW =
          output < 0 ? output / node.roundTripEfficiency : output;
        const watts = Math.max(
          0,
          Math.min(headroom.peakW, node.currentWh * TICKS_PER_HOUR) -
            currentGridW,
        );
        now.reserveW += watts - headroom.watts;
      }
    }
    for (const { node, value } of noElapsed.lines)
      Object.assign(node, value, { currentFlowW: node.currentFlowW });
    noElapsed.loans.forEach(({ node, value }) => Object.assign(node, value));
    state.commissionedHydroSiteIds = noElapsed.commissioned;
    now.cash = noElapsed.frame.cash;
    now.customers = noElapsed.frame.customers;
    now.customerRate = noElapsed.frame.customerRate;
    for (const key of [
      "customerBatteryWh",
      "customerBatteryWhStart",
      "customerBatteryLossWh",
    ] as const)
      now[key] = noElapsed.frame[key];
    now.storedWh = facilities.reduce(
      (sum, facility) => sum + (isStorage(facility) ? facility.currentWh : 0),
      0,
    );
    now.hydroReservoirWh = facilities.reduce(
      (sum, facility) =>
        sum +
        (facility.yearsToBuildLeft === 0 ? (facility.reservoirWh ?? 0) : 0),
      0,
    );
    now.netWorth = getNetWorth(
      facilities,
      now.cash,
      now.minute,
      transmission.lines,
      state,
    );
  }
  return now;
}
