import {
  OUTPUT_WEAR,
  LITHIUM_FADE,
  windAnnualOutputDegradation,
} from "./data/FacilityAging";
import { isStorage } from "./Types";
import {
  reservoirCapacityAt,
  HYDRO_TURBINE_DEGRADATION,
} from "./helpers/Hydro";
import {
  TRANSITION_GRANT_KEY,
  TRANSITION_ASSET,
  TRANSITION_TERMS,
} from "./data/CarbonTransition";
import { validGameTerritoryWeather } from "./helpers/AuthoredWildfire";
import { legacyAgreementMarketFor } from "./helpers/UtilityMarket";
import { isSoloRegionalGame, soloMapVersion } from "./helpers/SoloMapVersion";
import { isUtilityLogo, isUtilityColor } from "./data/UtilityLogos";
import { validFacilityExpansion } from "./helpers/FacilityExpansion";
import { validPowerAgreements } from "./helpers/PowerAgreements";
import { POLICY_IDS } from "./data/Policies";
import { validLegacyCampaign } from "./helpers/LegacyCampaign";
import { validLegacyCampaignEvidence } from "./helpers/ObjectiveRules";
import { isBuyingRule, isSellingRule } from "./helpers/TradingRules";
import { validUtilityExpansion } from "./helpers/ExpansionValidation";
import { validScenarioMod } from "./helpers/ScenarioMod";
import { validSavedCustomScenario } from "./helpers/CustomSetup";
import {
  maxLoanAmount,
  usableStorageWh,
  validFacilityMaintenanceObligation,
  facilityPermanentlyShutdown,
} from "./helpers/Financials";
import {
  accessContextForGame,
  corridorCapitalCost,
  effectiveCorridor,
  IntertieAccessContext,
} from "./data/IntertieAccess";
import { validHydroClaims } from "./data/HydroSites";
import { storageMaxPeakWh, storageTechnology } from "./data/FacilityCapacity";
import {
  validRunIdentity,
  carrySavedRunForward,
  normalizedInputs,
} from "./helpers/RunIdentity";
import { validInvitation } from "./helpers/ChallengeInvitation";
import {
  validPolicies,
  validDeferredResidential,
  policyAllowedForGame,
} from "./helpers/Policies";
import {
  restoreCommitmentMetadata,
  serializeCommitmentMetadata,
  validCommitmentMetadata,
} from "./helpers/Commitment";
import { APP_VERSION } from "./AppVersion";
import { decodeSave } from "./SaveEncoding";
import { SAVE_SCHEMA_VERSION } from "./SaveSchema";
import {
  validWorldEvent,
  validRenewalRefunds,
  validTransmissionCapacityLimits,
} from "./helpers/WorldEventValidation";
import { validRetrofitRefunds } from "./helpers/RetrofitReceipts";
import { validScenarioRuleState } from "./helpers/ScenarioRuleValidation";
import { validGameObjectiveProgress } from "./helpers/ObjectiveRules";
import { getMonthYearFromMinute, MINUTES_PER_MONTH } from "./helpers/DateTime";
import { landmarkPlant, manualDamFleet } from "./helpers/LandmarkPlants";
import { getLocation, isValidLocation } from "./helpers/Locations";
import { isValidDifficulty } from "./helpers/Difficulty";
import {
  validGasCycle,
  validRepowerLoan,
  validResilienceRecord,
  validUpgradeInProgress,
} from "./helpers/BuildValidation";
import { TICKS_PER_MONTH, MONTHS, PRICED_FUELS } from "./Constants";
import { supplyAtDemandBoundary } from "./helpers/Transmission";
import { GameType, SaveGameType, TransmissionLineOperatingType } from "./Types";
import { validMeaningfulDecisions } from "./helpers/MeaningfulDecisions";
import {
  intertiesEnabledForScenario,
  corridorsForLocation,
} from "./data/AdjacentMarkets";
import { FINANCES_TUTORIAL_ID, getScenario, TUTORIALS } from "./data/Scenarios";
import { FORECASTING_TUTORIAL_ID } from "./data/TutorialConstruction";

/**
 * Saving and restoring a game.
 *
 * Only the game slice is persisted. Every random draw in the simulation is addressed by
 * (seed, stream, index) rather than pulled from a running generator, so the weather and fuel price
 * caches -- which live outside Redux -- rebuild themselves identically from state.seed on the other
 * side of a reload. Nothing sequential has to be carried in the save.
 *
 * The library repository uses this payload boundary; lifecycle orchestration lives in SaveSession.
 * reducers/ImportOrder.test.tsx guards startup against dependency cycles.
 */

export type { SaveGameType } from "./Types";

function validDeferredCharging(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  return value.every(
    (
      entry: {
        energyWh?: unknown;
        recoveryStartMinute?: unknown;
        recoveryEndMinute?: unknown;
      } | null,
    ) =>
      entry &&
      typeof entry.energyWh === "number" &&
      Number.isFinite(entry.energyWh) &&
      entry.energyWh >= 0 &&
      typeof entry.recoveryStartMinute === "number" &&
      Number.isSafeInteger(entry.recoveryStartMinute) &&
      entry.recoveryStartMinute >= 0 &&
      entry.recoveryEndMinute === entry.recoveryStartMinute + 360,
  );
}

function approximatelyEqual(actual: unknown, expected: number): boolean {
  return (
    typeof actual === "number" &&
    Number.isFinite(actual) &&
    Math.abs(actual - expected) <= Math.max(1, expected) * 1e-9
  );
}

function validConstruction(
  raw: {
    constructionKgco2eTotal?: unknown;
    constructionKgco2eEmitted?: unknown;
  },
  maximum: number,
): boolean {
  const total =
    raw.constructionKgco2eTotal === undefined ? 0 : raw.constructionKgco2eTotal;
  const emitted =
    raw.constructionKgco2eEmitted === undefined
      ? 0
      : raw.constructionKgco2eEmitted;
  return (
    [total, emitted].every(
      (value) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0,
    ) &&
    typeof total === "number" &&
    typeof emitted === "number" &&
    total <= maximum &&
    emitted <= total
  );
}

export function validTransmissionLine(
  raw: unknown,
  context?: IntertieAccessContext,
  startingYear?: number,
): raw is TransmissionLineOperatingType {
  if (typeof raw !== "object" || raw === null) return false;
  const line = raw as Partial<TransmissionLineOperatingType>;
  const corridor = effectiveCorridor(line.corridorId || "", context);
  if (!corridor || "legacyIntertie" in line || "upgrade" in line) return false;
  // Starting assets and older saves can carry the undiscounted catalogue price.
  const buildCost =
    startingYear !== undefined &&
    typeof line.minuteCreated === "number" &&
    !approximatelyEqual(line.buildCost, corridor.buildCost)
      ? corridorCapitalCost(
          corridor.buildCost,
          getMonthYearFromMinute(line.minuteCreated, startingYear).year,
        )
      : corridor.buildCost;
  const nonNegative = [
    line.capacityW,
    line.buildCost,
    line.annualOperatingCost,
    line.yearsToBuildLeft,
    line.minuteCreated,
    line.loanAmountLeft,
    line.loanMonthlyPayment,
    line.interestRate,
  ];
  return (
    typeof line.name === "string" &&
    line.name.length > 0 &&
    Number.isInteger(line.id) &&
    line.id! > 0 &&
    nonNegative.every(
      (value) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0,
    ) &&
    line.capacityW === corridor.capacityW &&
    approximatelyEqual(line.buildCost, buildCost) &&
    approximatelyEqual(
      line.annualOperatingCost,
      corridor.annualOperatingCost,
    ) &&
    line.loanAmountLeft! <=
      maxLoanAmount(buildCost) + Math.max(1, buildCost) * 1e-9 &&
    line.yearsToBuildLeft! <= corridor.yearsToBuild &&
    validConstruction(line, corridor.constructionKgco2eTotal) &&
    Number.isInteger(line.minuteCreated) &&
    line.interestRate! <= 1 &&
    line.loanMonthlyPayment! <= buildCost &&
    // Derived display state rather than a decision: the next real tick overwrites it, but it
    // is rendered before that tick lands, so an imported save cannot claim a line is moving
    // more power than it is rated for.
    typeof line.currentFlowW === "number" &&
    Number.isFinite(line.currentFlowW) &&
    Math.abs(line.currentFlowW) <= line.capacityW! &&
    (line.paused === undefined || typeof line.paused === "boolean") &&
    typeof line.financed === "boolean" &&
    (line.financed
      ? line.loanMonthlyPayment! > 0
      : line.loanAmountLeft === 0 &&
        line.loanMonthlyPayment === 0 &&
        line.interestRate === 0)
  );
}

function validEmissions(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const record = raw as {
    kgco2e?: number;
    localKgco2e?: number;
    importedKgco2e?: number;
    constructionKgco2e?: number;
  };
  if (
    ![
      record.kgco2e,
      record.localKgco2e,
      record.importedKgco2e,
      record.constructionKgco2e,
    ].every(
      (value) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0,
    )
  )
    return false;
  return (
    Math.abs(
      record.kgco2e! -
        record.localKgco2e! -
        record.importedKgco2e! -
        record.constructionKgco2e!,
    ) <=
    Math.max(1, record.kgco2e!) * 1e-9
  );
}

export function serializeSave(game: GameType): SaveGameType {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    game,
    commitmentForecast: serializeCommitmentMetadata(game.timeline),
  };
}

/**
 * Validates an untrusted blob and returns it as a save, or null if it isn't one. Takes unknown
 * rather than reading storage itself so that the same checks cover an imported file, where a
 * malformed facility would otherwise crash the sim mid-tick.
 */
export function parseSave(
  raw: unknown,
  /** Co-op only: dams on the company's land, checked against the match's own board. */
  territorySites?: Iterable<string>,
): SaveGameType | null {
  raw = decodeSave(raw);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const save = raw as Partial<SaveGameType>;
  if (
    save.schemaVersion !== SAVE_SCHEMA_VERSION ||
    typeof save.savedAt !== "string" ||
    typeof save.appVersion !== "string"
  ) {
    return null;
  }
  const game = save.game as Partial<GameType> | undefined;
  if (typeof game !== "object" || game === null) {
    return null;
  }
  // Shared grids are restored only as a validated whole world, never as a solo import.
  if (game.multiplayer) return null;
  // A present comparison month needs a valid price for every priced fuel.
  if (
    game.fuelPriceBaseline !== undefined &&
    (typeof game.fuelPriceBaseline !== "object" ||
      game.fuelPriceBaseline === null ||
      Array.isArray(game.fuelPriceBaseline) ||
      Object.keys(game.fuelPriceBaseline).length !== PRICED_FUELS.length ||
      PRICED_FUELS.some((fuel) => {
        const price = game.fuelPriceBaseline![fuel];
        return (
          typeof price !== "number" || !Number.isFinite(price) || price <= 0
        );
      }))
  )
    return null;
  if (
    !isValidDifficulty(game.difficulty) ||
    typeof game.scenarioId !== "number" ||
    typeof game.seed !== "number" ||
    (game.utilityColor !== undefined && !isUtilityColor(game.utilityColor)) ||
    (game.utilityLogo !== undefined && !isUtilityLogo(game.utilityLogo)) ||
    !Number.isInteger(game.seed) ||
    game.seed < 0 ||
    game.seed > 4294967295 ||
    typeof game.startingYear !== "number" ||
    !Number.isFinite(game.startingYear) ||
    (game.startingMonth !== undefined &&
      (!Number.isInteger(game.startingMonth) ||
        game.startingMonth < 1 ||
        game.startingMonth > 12)) ||
    typeof game.customerMarketSize !== "number" ||
    !Number.isFinite(game.customerMarketSize) ||
    game.customerMarketSize <= 0 ||
    typeof game.startingDemandScale !== "number" ||
    !Number.isFinite(game.startingDemandScale) ||
    game.startingDemandScale <= 0 ||
    (game.demandShapeExponent !== undefined &&
      (typeof game.demandShapeExponent !== "number" ||
        !Number.isFinite(game.demandShapeExponent) ||
        game.demandShapeExponent < 0.1 ||
        game.demandShapeExponent > 8)) ||
    !Array.isArray(game.loadAdditions) ||
    game.loadAdditions.some(
      (addition) =>
        typeof addition !== "object" ||
        addition === null ||
        typeof addition.id !== "string" ||
        typeof addition.label !== "string" ||
        typeof addition.startsYear !== "number" ||
        !Number.isInteger(addition.startsYear) ||
        (addition.startsMonth !== undefined &&
          (typeof addition.startsMonth !== "number" ||
            !Number.isInteger(addition.startsMonth) ||
            addition.startsMonth < 1 ||
            addition.startsMonth > 12)) ||
        typeof addition.peakW !== "number" ||
        !Number.isFinite(addition.peakW) ||
        addition.peakW < 0 ||
        typeof addition.loadFactor !== "number" ||
        !Number.isFinite(addition.loadFactor) ||
        addition.loadFactor < 0 ||
        addition.loadFactor > 1 ||
        (addition.supplementsBackground !== undefined &&
          typeof addition.supplementsBackground !== "boolean") ||
        (addition.demandType !== "Data Centers" &&
          addition.demandType !== "Mining"),
    ) ||
    typeof game.customerRate !== "number" ||
    !Number.isFinite(game.customerRate) ||
    game.customerRate < 0 ||
    (game.rateFollowsInflation !== undefined &&
      typeof game.rateFollowsInflation !== "boolean") ||
    // Check the full location rather than trusting an imported object: the
    // location's id becomes the path of the weather file the loading screen fetches, and its
    // lat/long and time zone drive the sun model. A save is hand-editable too
    !isValidLocation(game.location)
  ) {
    return null;
  }
  if (
    typeof game.date !== "object" ||
    game.date === null ||
    // Every field is consumed by the UI or simulation before the next tick rebuilds it.
    // Do not compare derived fields against minute: synthetic clocks may still be valid.
    [
      game.date.minute,
      game.date.minuteOfDay,
      game.date.hourOfDay,
      game.date.hourOfFullYear,
      game.date.percentOfMonth,
      game.date.percentOfYear,
      game.date.monthNumber,
      game.date.monthsElapsed,
      game.date.year,
    ].some((value) => typeof value !== "number" || !Number.isFinite(value)) ||
    game.date.minute < 0 ||
    !MONTHS.includes(game.date.month)
  ) {
    return null;
  }
  if (
    game.lowCashWarningMonth !== undefined &&
    (!Number.isInteger(game.lowCashWarningMonth) ||
      game.lowCashWarningMonth < 0 ||
      game.lowCashWarningMonth > game.date.monthsElapsed)
  ) {
    return null;
  }
  if (!Array.isArray(game.facilities)) {
    return null;
  }
  const inheritedScenario = getScenario(game.scenarioId, game.customScenario);
  // Rebuild the same seller fleet as live pricing, including campaign and demand scaling.
  const upgradeContext = {
    ...game,
    date: game.date,
    seed: game.seed,
    startingYear: game.startingYear,
    scenarioId: game.scenarioId,
    difficulty: game.difficulty,
  };
  if (inheritedScenario && !Array.isArray(inheritedScenario.facilities))
    return null;
  let manualSite: ReturnType<typeof landmarkPlant>;
  if (inheritedScenario?.startingFleetSource === "manual") {
    // Never coerce an imported key while indexing the location table.
    if (
      !inheritedScenario.location &&
      typeof inheritedScenario.locationId !== "string"
    )
      return null;
    if (inheritedScenario.mod === undefined) {
      const location =
        inheritedScenario.location === undefined
          ? getLocation(inheritedScenario.locationId)
          : inheritedScenario.location;
      if (!isValidLocation(location)) return null;
      // A projected co-op guest keeps the host's setup but plays in its own city.
      if (location.id !== game.location.id) {
        if (territorySites === undefined) return null;
      } else if (
        inheritedScenario.startingYear === game.startingYear &&
        Number.isInteger(inheritedScenario.startingYear)
      ) {
        manualSite = landmarkPlant(location.id, game.startingYear);
      }
    }
  }
  let inheritedFleet = inheritedScenario?.facilities;
  // Earlier Paris saves allowed selling the reactor. Keep completed sales and
  // apply the restriction to the original unit if it is still in the fleet.
  if (game.scenarioId === 110) {
    const id = "scenario-110-grand-nuclear-unit";
    const reactor = game.facilities.find((f) => f?.startingAssetId === id);
    if (!reactor)
      inheritedFleet = inheritedFleet?.filter((f) => f.assetId !== id);
    else if (reactor.saleRestricted === undefined)
      game.facilities = game.facilities.map((f) =>
        f === reactor ? { ...f, saleRestricted: true } : f,
      );
  }
  // Reconstruct the binding grant from its receipt. Rule validation below checks
  // the answer, timing and funding independently of these plant obligations.
  if (
    game.scenarioId === 100 &&
    Array.isArray(game.worldEvents?.occurrences) &&
    game.worldEvents.occurrences.some(
      (event) =>
        event?.key === TRANSITION_GRANT_KEY &&
        event.attributes?.choice === "retire",
    )
  ) {
    inheritedFleet = inheritedFleet?.map((asset) =>
      asset.assetId === TRANSITION_ASSET
        ? { ...asset, ...TRANSITION_TERMS }
        : asset,
    );
  }
  if (manualSite?.hydroSiteId && inheritedFleet) {
    if (
      inheritedFleet.some(
        (f) => !f || typeof f !== "object" || Array.isArray(f),
      )
    )
      return null;
    inheritedFleet = manualDamFleet(inheritedFleet, manualSite);
  }
  if (
    inheritedFleet?.some(
      (starting) =>
        starting?.saleRestricted &&
        !game.facilities!.some(
          (owned) => owned?.startingAssetId === starting.assetId,
        ),
    )
  )
    return null;
  const saveMinute = game.date.minute;
  if (
    game.facilities.some((facility) => {
      if (typeof facility !== "object" || facility === null) {
        return true;
      }
      if (
        !Number.isFinite(facility.minuteCreated) ||
        (facility.minuteOperational !== undefined &&
          !Number.isFinite(facility.minuteOperational))
      )
        return true;
      const current = facility as unknown as Record<string, unknown>;
      const inheritedAsset = inheritedFleet?.find(
        (starting) =>
          starting?.assetId !== undefined &&
          starting.assetId === current.startingAssetId,
      );
      if (
        manualSite?.hydroSiteId &&
        current.startingAssetId === manualSite.facility.assetId &&
        (facility.fuel !== "Hydro" ||
          facility.hydroSiteId !== manualSite.hydroSiteId)
      )
        return true;
      if (
        facility.fuel === "Hydro" &&
        (!Number.isFinite(facility.reservoirCapacityWh) ||
          !(facility.reservoirCapacityWh! > 0) ||
          !Number.isFinite(facility.reservoirWh) ||
          facility.reservoirWh! < 0 ||
          (facility.yearsToBuildLeft === 0
            ? !Number.isFinite(facility.minuteOperational) ||
              facility.minuteOperational! > saveMinute
            : facility.minuteOperational !== undefined) ||
          facility.reservoirWh! > reservoirCapacityAt(facility, saveMinute))
      )
        return true;
      if (isStorage(facility)) {
        // Local display labels can replace the technology name on inherited assets.
        const technology = inheritedAsset?.name ?? storageTechnology(facility);
        if (
          facility.annualEnergyDegradation !==
            (technology === "Battery" ? LITHIUM_FADE : undefined) ||
          facility.annualOutputDegradation !==
            (technology === "Pumped Hydro"
              ? HYDRO_TURBINE_DEGRADATION
              : undefined) ||
          !Number.isFinite(facility.currentWh) ||
          facility.currentWh < 0 ||
          facility.currentWh > usableStorageWh(facility, saveMinute) ||
          (facility.yearsToBuildLeft > 0 && facility.currentWh !== 0)
        )
          return true;
      } else {
        // Inherited wind uses its original vintage. Purchased turbines keep
        // the technology quoted when ordered, including across 2008.
        let expected: number | undefined;
        if (facility.fuel === "Wind") {
          if (
            !Number.isSafeInteger(facility.minuteCreated) ||
            facility.minuteCreated > saveMinute
          )
            return true;
          const vintage = Math.min(
            facility.minuteOperational ?? facility.minuteCreated,
            facility.minuteCreated,
          );
          expected = windAnnualOutputDegradation(
            getMonthYearFromMinute(vintage, game.startingYear!).year,
          );
        } else {
          expected = OUTPUT_WEAR[facility.fuel];
        }
        if (
          facility.annualOutputDegradation !== expected ||
          facility.annualEnergyDegradation !== undefined
        )
          return true;
      }
      if (
        (facility.annualOutputDegradation ||
          facility.annualEnergyDegradation) &&
        (facility.yearsToBuildLeft === 0
          ? !Number.isFinite(facility.minuteOperational) ||
            facility.minuteOperational! > saveMinute
          : facility.minuteOperational !== undefined)
      )
        return true;
      const renewal = facility.renewal;
      if (
        renewal !== undefined &&
        (!renewal ||
          !Number.isSafeInteger(renewal.minute) ||
          renewal.minute < 0 ||
          renewal.minute > saveMinute ||
          facility.minuteOperational === undefined ||
          renewal.minute <= facility.minuteOperational ||
          facility.yearsToBuildLeft !== 0 ||
          !Number.isFinite(renewal.retainedDepreciation) ||
          renewal.retainedDepreciation < 0 ||
          renewal.retainedDepreciation > facility.buildCost)
      )
        return true;
      const requiredNumbersInvalid = [
        current.annualOperatingCost,
        current.lifespanYears,
        current.lifetimeWh,
        current.lifetimePotentialWh,
        current.lifetimeRevenue,
        current.lifetimeExpenses,
        current.peakW,
      ].some((value) => typeof value !== "number" || !Number.isFinite(value));
      const optionalNumbersInvalid = [
        current.costPerStart,
        current.assumedStartsPerYear,
        current.lifetimeStarts,
        current.minimumStableOutput,
        current.variableOperatingCostPerMWh,
        current.cashBackMultiplier,
      ].some(
        (value) =>
          value !== undefined &&
          (typeof value !== "number" || !Number.isFinite(value) || value < 0),
      );
      const optionalBooleansInvalid = [
        current.committed,
        current.tracksStarts,
        current.generatingLastRealTick,
      ].some((value) => value !== undefined && typeof value !== "boolean");
      // Storage is told apart by its capacity, so a store must carry one and only a number.
      const capacityInvalid =
        current.peakWh === undefined
          ? storageMaxPeakWh(String(current.name), 2000) > 0
          : typeof current.peakWh !== "number" ||
            !Number.isFinite(current.peakWh) ||
            current.peakWh <= 0;
      return (
        typeof current.name !== "string" ||
        current.name.trim().length === 0 ||
        !Number.isSafeInteger(current.id) ||
        capacityInvalid ||
        !validConstruction(
          current,
          Number(current.peakW) * 20 + Number(current.peakWh || 0),
        ) ||
        requiredNumbersInvalid ||
        optionalNumbersInvalid ||
        (current.landCost !== undefined &&
          (typeof current.landCost !== "number" ||
            !Number.isFinite(current.landCost) ||
            current.landCost < 0 ||
            typeof current.buildCost !== "number" ||
            !Number.isFinite(current.buildCost) ||
            current.landCost > current.buildCost)) ||
        current.cashBackMultiplier !== inheritedAsset?.cashBackMultiplier ||
        current.saleRestricted !== inheritedAsset?.saleRestricted ||
        current.permanentShutdownMonth !==
          inheritedAsset?.permanentShutdownMonth ||
        (current.permanentShutdownMonth !== undefined &&
          (!Number.isInteger(current.permanentShutdownMonth) ||
            typeof current.permanentShutdownMonth !== "number" ||
            current.permanentShutdownMonth < 1 ||
            current.permanentShutdownMonth > 1211)) ||
        (facilityPermanentlyShutdown(facility, game.date!.minute) &&
          current.paused !== true) ||
        (current.saleRestricted !== undefined &&
          typeof current.saleRestricted !== "boolean") ||
        !validFacilityMaintenanceObligation(current.maintenanceObligation) ||
        normalizedInputs(current.maintenanceObligation) !==
          normalizedInputs(inheritedAsset?.maintenanceObligation) ||
        (typeof current.cashBackMultiplier === "number" &&
          current.cashBackMultiplier > 1) ||
        (typeof current.minimumStableOutput === "number" &&
          current.minimumStableOutput > 1) ||
        (current.costIndexAtBuild !== undefined &&
          !(
            typeof current.costIndexAtBuild === "number" &&
            Number.isFinite(current.costIndexAtBuild) &&
            current.costIndexAtBuild > 0
          )) ||
        optionalBooleansInvalid ||
        !validResilienceRecord(current.fuel, current.resilience) ||
        !validGasCycle(current.fuel, current.gasCycle) ||
        !validRepowerLoan(current) ||
        !validUpgradeInProgress(
          current.upgradeInProgress,
          current,
          upgradeContext,
        ) ||
        ((current.upgradeInProgress as { upgrade?: unknown } | undefined)
          ?.upgrade === "combinedCycle" &&
          (current.fuel !== "Natural Gas" || current.gasCycle !== "simple"))
      );
    }) ||
    !Array.isArray(game.timeline) ||
    game.timeline.some(
      (tick) =>
        !validEmissions(tick) ||
        (tick.agreementExportedW !== undefined &&
          (!Number.isFinite(tick.agreementExportedW) ||
            tick.agreementExportedW < 0 ||
            !Number.isFinite(tick.exportedW) ||
            tick.agreementExportedW > tick.exportedW!)) ||
        (tick.expensesExpansionInterest !== undefined &&
          (!Number.isFinite(tick.expensesExpansionInterest) ||
            tick.expensesExpansionInterest < 0 ||
            !Number.isFinite(tick.expensesInterest) ||
            tick.expensesExpansionInterest > tick.expensesInterest)) ||
        [
          tick.agreementImportedW,
          tick.agreementAvailableMWh,
          tick.agreementUsefulMWh,
          tick.agreementPayments,
          tick.agreementUsefulValues,
          tick.agreementClosingExpenses,
        ].some(
          (values) =>
            values !== undefined &&
            (!values ||
              typeof values !== "object" ||
              Array.isArray(values) ||
              Object.values(values).some(
                (value) =>
                  typeof value !== "number" ||
                  !Number.isFinite(value) ||
                  value < 0,
              )),
        ) ||
        (tick.agreementClosingExpenses !== undefined &&
          Object.keys(tick.agreementClosingExpenses).some(
            (month) =>
              !Number.isSafeInteger(Number(month)) ||
              Number(month) < 0 ||
              String(Number(month)) !== month,
          )) ||
        (tick.storageImportedW !== undefined &&
          (typeof tick.storageImportedW !== "number" ||
            !Number.isFinite(tick.storageImportedW) ||
            tick.storageImportedW < 0 ||
            supplyAtDemandBoundary(tick.storageImportedW, tick.importedW || 0) >
              (tick.importedW || 0) ||
            supplyAtDemandBoundary(
              tick.storageImportedW,
              tick.storageChargeW || 0,
            ) > (tick.storageChargeW || 0))) ||
        (tick.transmissionCapacityLimitsWByCorridor !== undefined &&
          !validTransmissionCapacityLimits(
            tick.transmissionCapacityLimitsWByCorridor,
          )) ||
        typeof tick.reserveW !== "number" ||
        !Number.isFinite(tick.reserveW) ||
        [
          tick.storageChargeW,
          tick.storageDischargeW,
          tick.importKgco2ePerMWh,
          tick.importedW,
          tick.exportedW,
          tick.transmissionCapacityW,
          tick.marketPricePerMWh,
        ].some(
          (value) =>
            typeof value !== "number" || !Number.isFinite(value) || value < 0,
        ),
    ) ||
    !Array.isArray(game.monthlyHistory) ||
    game.monthlyHistory.length >
      Math.floor(game.date.minute / MINUTES_PER_MONTH) ||
    game.monthlyHistory.some((month) => {
      if (
        typeof month !== "object" ||
        month === null ||
        !validEmissions(month)
      ) {
        return true;
      }
      const record = month as Partial<GameType["monthlyHistory"][number]>;
      const chart = record.chartAverage;
      if (
        chart !== undefined &&
        (typeof chart !== "object" ||
          chart === null ||
          !chart.demandByType ||
          !chart.supplyByFuel ||
          !chart.renewableCapacityFactors ||
          Object.values(chart).some((value) =>
            typeof value === "number"
              ? !Number.isFinite(value)
              : typeof value !== "object" ||
                value === null ||
                Object.values(value).some(
                  (entry) =>
                    typeof entry !== "number" || !Number.isFinite(entry),
                ),
          ) ||
          typeof record.chartTickWeight !== "number" ||
          !Number.isFinite(record.chartTickWeight) ||
          record.chartTickWeight <= 0)
      ) {
        return true;
      }
      return (
        [
          record.efficiencySavedWh,
          record.efficiencyEligibleWh,
          record.eveningDemandWh,
          record.eveningUnservedWh,
        ].some(
          (value) =>
            value !== undefined &&
            (typeof value !== "number" || !Number.isFinite(value) || value < 0),
        ) ||
        (record.efficiencySavedWh !== undefined &&
          record.efficiencyEligibleWh !== undefined &&
          record.efficiencySavedWh > record.efficiencyEligibleWh) ||
        (record.eveningUnservedWh !== undefined &&
          record.eveningDemandWh !== undefined &&
          record.eveningUnservedWh > record.eveningDemandWh) ||
        typeof record.deliveredWhByFuel !== "object" ||
        record.deliveredWhByFuel === null ||
        Object.values(record.deliveredWhByFuel).some(
          (value) =>
            typeof value !== "number" || !Number.isFinite(value) || value < 0,
        ) ||
        typeof record.peakDemandW !== "number" ||
        !Number.isFinite(record.peakDemandW) ||
        record.peakDemandW < 0 ||
        (record.minimumSupplyMarginW !== undefined &&
          (typeof record.minimumSupplyMarginW !== "number" ||
            !Number.isFinite(record.minimumSupplyMarginW)))
      );
    }) ||
    !Array.isArray(game.eventLog) ||
    !Array.isArray(game.reportedEventKeys) ||
    typeof game.eventLogReadThroughId !== "number"
  ) {
    return null;
  }
  const currentMonth = Math.floor(game.date.minute / MINUTES_PER_MONTH);
  if (
    !validMeaningfulDecisions(game.meaningfulDecisions, currentMonth) ||
    typeof game.meaningfulDecisionGateWaived !== "boolean"
  )
    return null;
  const worldEvents = game.worldEvents as
    Partial<GameType["worldEvents"]> | undefined;
  if (
    typeof worldEvents !== "object" ||
    worldEvents === null ||
    !Array.isArray(worldEvents.active) ||
    !Array.isArray(worldEvents.occurrences) ||
    !Array.isArray(worldEvents.checkedKeys) ||
    !worldEvents.active.every(validWorldEvent) ||
    worldEvents.active.some(
      (event) =>
        event.attributes.retrofit === true &&
        event.attributes.upgrade === "renewal",
    ) ||
    !worldEvents.occurrences.every(validWorldEvent) ||
    !validRenewalRefunds(
      worldEvents.occurrences,
      game.date.minute,
      game.facilities,
      game.timeline,
    ) ||
    !worldEvents.checkedKeys.every((key) => typeof key === "string")
  ) {
    return null;
  }
  if (!validRetrofitRefunds(game as GameType)) return null;
  if (
    game.policies !== undefined &&
    !validPolicies(
      game.policies,
      Math.floor(game.date.minute / MINUTES_PER_MONTH),
    )
  )
    return null;
  if (
    game.campaign &&
    game.policies &&
    POLICY_IDS.some((id) => {
      const program = game.policies!.programs[id];
      return (
        (!policyAllowedForGame(game as GameType, id) &&
          (program.tier === "On" ||
            program.adoption > 0 ||
            program.spent > 0 ||
            program.spending > 0 ||
            (program.installs?.length ?? 0) > 0)) ||
        (program.pending?.tier === "On" &&
          !policyAllowedForGame(game as GameType, id, program.pending.month))
      );
    })
  )
    return null;
  const exercise = game.tutorialIntertieStress;
  if (
    exercise !== undefined &&
    (game.scenarioId !== 112 ||
      game.customScenario ||
      !exercise ||
      typeof exercise.active !== "boolean" ||
      typeof exercise.completed !== "boolean" ||
      !Number.isInteger(exercise.startsMinute) ||
      exercise.startsMinute < 0 ||
      exercise.startsMinute > game.date.minute ||
      !Number.isInteger(exercise.suppliedTicks) ||
      exercise.suppliedTicks < 0 ||
      exercise.suppliedTicks > TICKS_PER_MONTH ||
      (exercise.completed && exercise.active))
  )
    return null;
  const blackout = game.blackout;
  if (
    blackout !== undefined &&
    (typeof blackout !== "object" ||
      blackout === null ||
      !Number.isInteger(blackout.startMinute) ||
      blackout.startMinute < 0 ||
      blackout.startMinute > game.date.minute ||
      typeof blackout.unservedWh !== "number" ||
      !Number.isFinite(blackout.unservedWh) ||
      blackout.unservedWh < 0)
  )
    return null;
  const transmission = game.transmission;
  const scenario = getScenario(game.scenarioId, game.customScenario);
  if (
    game.tutorialCampaign !== undefined &&
    (game.tutorialCampaign !== true ||
      game.customScenario ||
      !scenario?.tutorialSteps ||
      !Number.isSafeInteger(game.tutorialStep) ||
      game.tutorialStep! < 0 ||
      game.tutorialStep! > scenario.tutorialSteps.length)
  )
    return null;
  const firstChapterFacility = game.tutorialChapterFirstFacilityId;
  if (
    firstChapterFacility !== undefined &&
    (game.tutorialCampaign !== true ||
      !Number.isSafeInteger(firstChapterFacility) ||
      firstChapterFacility < 1)
  )
    return null;
  if (
    game.tutorialFinanceOpeningProfit !== undefined &&
    (game.scenarioId !== FINANCES_TUTORIAL_ID ||
      game.customScenario ||
      typeof game.tutorialFinanceOpeningProfit !== "number" ||
      !Number.isFinite(game.tutorialFinanceOpeningProfit))
  )
    return null;
  const firstSupply = game.tutorialForecastFirstSupply;
  if (
    firstSupply !== undefined &&
    (game.scenarioId !== FORECASTING_TUTORIAL_ID ||
      game.customScenario ||
      typeof firstSupply !== "object" ||
      firstSupply === null ||
      typeof firstSupply.facilityName !== "string" ||
      !firstSupply.facilityName.length ||
      !Number.isSafeInteger(firstSupply.minute) ||
      firstSupply.minute < 0 ||
      firstSupply.minute > game.date.minute)
  )
    return null;
  if (!validSavedCustomScenario(game.customScenario)) return null;
  const startingMonth = game.startingMonth ?? 1;
  const [electricity, generators] = TUTORIALS;
  // Keep January for old Electricity checkpoints and keep July when the same grid reaches
  // Generators. Other exercises still need to match their scenario's opening month.
  const retainedTeachingGrid =
    game.tutorialCampaign === true &&
    ((scenario === electricity && startingMonth === 1) ||
      (scenario === generators && startingMonth === electricity.startingMonth));
  if (
    (!retainedTeachingGrid &&
      startingMonth !== (scenario?.startingMonth ?? 1)) ||
    game.date.monthsElapsed < startingMonth - 1
  )
    return null;
  if (
    game.customScenario?.mod !== undefined &&
    (!validScenarioMod(game.customScenario.mod, game.customScenario) ||
      game.customScenario.mod.parameters.difficulty !== game.difficulty ||
      game.customScenario.mod.parameters.seed !== game.seed ||
      game.scenarioId !== 999 ||
      game.customScenario.id !== 999)
  )
    return null;
  // Validate the frozen definition before interpreting its receipts. Native/custom catalog
  // compilation can also reject unsupported saved setup; an import must return null, not throw.
  try {
    const projectedCoop = territorySites !== undefined;
    const soloRegional = !projectedCoop && isSoloRegionalGame(game as GameType);
    const expectedMapVersion = soloRegional
      ? soloMapVersion(game as GameType)
      : undefined;
    if (
      (projectedCoop && game.regionalContracts !== undefined) ||
      game.regionalMapVersion !== expectedMapVersion ||
      game.regionalHydroSitingVersion !== (soloRegional ? 1 : undefined) ||
      !validLegacyCampaign(game as GameType) ||
      !validLegacyCampaignEvidence(game as GameType) ||
      !validUtilityExpansion(game as GameType, projectedCoop) ||
      !validGameTerritoryWeather(game.territoryWeather, game as GameType) ||
      !validHydroClaims(game as GameType, territorySites) ||
      !game.facilities.every((facility) =>
        validFacilityExpansion(facility, game as GameType),
      ) ||
      !validPowerAgreements(game as GameType) ||
      !validScenarioRuleState(game as GameType) ||
      !validGameObjectiveProgress(game as GameType)
    )
      return null;
  } catch {
    return null;
  }
  const transmissionEnabled = !!(
    scenario && intertiesEnabledForScenario(scenario, game.location)
  );
  if (transmissionEnabled !== (transmission !== undefined)) return null;
  if (
    transmission !== undefined &&
    (typeof transmission !== "object" ||
      transmission === null ||
      !isBuyingRule(transmission.buyingRule) ||
      !isSellingRule(transmission.sellingRule) ||
      !Array.isArray(transmission.lines) ||
      transmission.lines.some(
        (line) =>
          !validTransmissionLine(
            line,
            accessContextForGame(game as GameType),
            game.startingYear,
          ) || line.minuteCreated > saveMinute,
      ) ||
      new Set(transmission.lines.map(({ id }) => id)).size !==
        transmission.lines.length ||
      new Set(transmission.lines.map(({ corridorId }) => corridorId)).size !==
        transmission.lines.length)
  )
    return null;
  if (!transmissionEnabled && transmission?.lines.length) return null;
  // Legacy utility games had no purchased lines; only a co-op peer link can be saved as a line.
  if (
    legacyAgreementMarketFor(game as GameType) &&
    transmission?.lines.some((line) => !line.corridorId.startsWith("peer:"))
  )
    return null;
  const locationCorridors = game.location
    ? corridorsForLocation(game.location)
    : [];
  if (
    transmissionEnabled &&
    transmission?.lines.some(
      ({ corridorId }) =>
        !locationCorridors.some(({ id }) => id === corridorId),
    )
  )
    return null;
  if (
    game.timeline.some(
      (t) =>
        !validDeferredResidential(t.deferredResidential) ||
        !validDeferredResidential(t.deferredResidentialStart) ||
        !validDeferredCharging(t.deferredCharging) ||
        !validDeferredCharging(t.deferredChargingStart) ||
        [
          t.customerBillingRate,
          t.deferredResidentialWh,
          t.deferredResidentialWhStart,
          t.evShiftedW,
          t.evRecoveredW,
          t.customerBatteryWh,
          t.customerBatteryWhStart,
          t.customerBatteryChargeW,
          t.customerBatteryGridChargeW,
          t.customerBatteryDischargeW,
          t.customerBatteryLossWh,
          t.rooftopSurplusW,
          t.rebateEligibleW,
          t.efficiencySavedW,
          t.shiftedResidentialW,
        ].some(
          (value) =>
            value !== undefined && (!Number.isFinite(value) || value < 0),
        ),
    )
  )
    return null;
  if (
    [...game.timeline, ...game.monthlyHistory].some((t) =>
      [
        t.expensesPolicy,
        t.expensesImports,
        t.revenueExports,
        t.revenueGrants,
      ].some(
        (value) =>
          typeof value !== "number" || !Number.isFinite(value) || value < 0,
      ),
    )
  )
    return null;
  const normalized = carrySavedRunForward({
    ...game,
    policyPause: undefined,
    scenarioChoicePause: undefined,
    timeline: game.timeline.map((t) => ({ ...t })),
  });
  if (!normalized) return null;
  // Achievement telemetry is optional: a save from a newer catalog (or a tampered one) still
  // loads, and resume starts observing it afresh rather than trusting the stored counters.
  if (
    normalized.desktopAchievements !== undefined &&
    !require("./achievements/SimulationHooks")
      .desktopSimulationHooks()
      ?.validate(normalized.desktopAchievements)
  )
    delete normalized.desktopAchievements;
  if (
    normalized.runIdentity &&
    (!validRunIdentity(normalized.runIdentity) ||
      normalized.runIdentity.seed !== normalized.seed ||
      normalized.runIdentity.scenarioId !== normalized.scenarioId ||
      normalized.runIdentity.difficulty !== normalized.difficulty ||
      normalizedInputs(normalized.location) !==
        normalizedInputs(normalized.runIdentity.inputs.location) ||
      normalized.meaningfulDecisionGateWaived ||
      normalized.storyEffectsDisabled ||
      normalized.customScenario)
  )
    return null;
  if (
    normalized.challenge !== undefined &&
    (!validInvitation(normalized.challenge) ||
      normalized.challenge.scenarioId !== normalized.scenarioId ||
      normalized.challenge.difficulty !== normalized.difficulty ||
      normalized.customScenario ||
      normalized.meaningfulDecisionGateWaived ||
      normalized.storyEffectsDisabled)
  )
    return null;
  if (
    save.commitmentForecast !== undefined &&
    !validCommitmentMetadata(
      save.commitmentForecast,
      normalized.timeline.length,
    )
  )
    return null;
  // The ticks were rebuilt by the map above, so they are plain objects this save alone owns
  if (save.commitmentForecast) {
    restoreCommitmentMetadata(
      normalized.timeline as GameType["timeline"],
      save.commitmentForecast,
    );
  }
  return { ...save, game: normalized } as SaveGameType;
}

/**
 * Whether the slice arriving at the loading screen was restored by resume() rather than being a
 * fresh game waiting for initGame. The timeline is the tell: it's empty on a new game (start clears
 * it, and initialGame starts it empty) and only initGame or resume ever fills it.
 */
export function isResumedGame(game: GameType): boolean {
  return game.timeline.length > 0;
}
