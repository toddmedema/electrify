import {
  AWAITING_TILE_CONNECTION,
  facilityBuildConnectionMinute,
} from "../helpers/TerritoryConnections";
import { completeFacilityExpansion } from "../helpers/FacilityExpansion";
import { acquisitionMarketFor } from "../helpers/UtilityMarket";
import {
  accessContextForGame,
  effectiveCorridor,
} from "../data/IntertieAccess";
import { isConventionalHydro } from "../data/HydroSites";
import { formatWatts, formatWattHours } from "../helpers/Format";
import {
  isMaterialCapacityDecision,
  recordMeaningfulDecision,
} from "../helpers/MeaningfulDecisions";
import { emptyTransmissionState } from "../data/AdjacentMarkets";
import { YEARS_PER_TICK } from "../Constants";
import { type LiveTickReceipt } from "../LiveTick";
import {
  ConstructionEmissions,
  FacilityOperatingType,
  GameType,
  TickPresentFutureType,
  isStorage,
} from "../Types";
import { type TickOptions } from "./WorkingState";
import { announceConstructionCompletion, logGameEvent } from "./Notices";

/** Construction settles before dispatch, including interties available for this trade. */
export function advanceConstructionProjects(
  state: GameType,
  prev: TickPresentFutureType,
  now: TickPresentFutureType,
  tickScale: number,
  {
    advanceConstruction,
    preRoll,
    simulated,
    realSettlement,
    settlementEndMinute,
    companyName,
    live,
    repowerEmissions,
  }: {
    advanceConstruction: boolean;
    preRoll?: boolean;
    simulated?: boolean;
    realSettlement: boolean;
    settlementEndMinute: number;
    companyName?: TickOptions["companyName"];
    live?: LiveTickReceipt;
    repowerEmissions: number;
  },
) {
  const { facilities } = state;
  // Everything being built right now emits while it is being built, spread evenly across each
  // project's schedule. Derived from how far each clock actually moved rather than from elapsed
  // time: the decrements below are clamped at zero, so a project finishing mid-tick advances by
  // less than a full tick, and only the delta makes the lifetime total come out exact.
  // At rollover getTimeFromTimeline clamps both now and prev to the final frame. Keep that
  // frame's already-recorded construction charge when booking the boundary's additional work.
  let constructionKgco2e =
    repowerEmissions +
    (now === prev && (!simulated || settlementEndMinute > now.minute)
      ? now.constructionKgco2e || 0
      : 0);
  const accrueConstruction = (
    asset: ConstructionEmissions & { yearsToBuildLeft: number },
    yearsToBuild: number,
  ) => {
    const total = asset.constructionKgco2eTotal;
    if (!total || !(yearsToBuild > 0)) return;
    const complete = Math.min(
      1,
      Math.max(0, 1 - asset.yearsToBuildLeft / yearsToBuild),
    );
    // A month-boundary pre-roll moves the live build clock, but its frames are re-run and its
    // tick is not the one that gets recorded. Booking nothing here and leaving the marker alone
    // lets the next real tick charge for everything the clock moved, pre-roll included, so the
    // schedule is unchanged and the lifetime total still comes out exact.
    if (preRoll) return;
    const owed = total * complete - (asset.constructionKgco2eEmitted || 0);
    if (owed <= 0) return;
    // Charged against how far the build actually got rather than against elapsed time, which is
    // what makes the last partial tick land on the total instead of overshooting it.
    asset.constructionKgco2eEmitted =
      (asset.constructionKgco2eEmitted || 0) + owed;
    constructionKgco2e += owed;
  };

  // Update facility construction status
  facilities.forEach((f: FacilityOperatingType) => {
    if (advanceConstruction && f.yearsToBuildLeft > 0) {
      f.yearsToBuildLeft = Math.max(
        0,
        f.yearsToBuildLeft - YEARS_PER_TICK * tickScale,
      );
      if (f.yearsToBuildLeft === 0) {
        const connects = facilityBuildConnectionMinute(state, f);
        if (connects !== undefined && connects > settlementEndMinute) {
          f.yearsToBuildLeft = AWAITING_TILE_CONNECTION;
          return;
        }
        f.minuteOperational = Math.max(now.minute, connects ?? now.minute);

        if (
          isConventionalHydro(f) &&
          f.hydroSiteId &&
          !state.commissionedHydroSiteIds.includes(f.hydroSiteId)
        )
          state.commissionedHydroSiteIds.push(f.hydroSiteId);
        if (realSettlement && !state.multiplayer)
          announceConstructionCompletion(state, f, live);
      }
    }
  });

  // A facility can finish during pre-roll; its remaining emissions still belong to the next
  // recorded tick even though its construction clock has already reached zero.
  if (advanceConstruction) {
    facilities.forEach((facility) =>
      accrueConstruction(facility, facility.yearsToBuild),
    );
  }

  const transmission = state.transmission ?? emptyTransmissionState();
  transmission.lines.forEach((line) => {
    // Month-boundary pre-roll stabilizes generator output against the new weather frame. It is
    // not elapsed game time and must not quietly shorten an intertie's authored build schedule.
    if (!advanceConstruction || preRoll) return;
    if (line.yearsToBuildLeft <= 0) return;
    line.yearsToBuildLeft = Math.max(
      0,
      line.yearsToBuildLeft - YEARS_PER_TICK * tickScale,
    );
    const context = accessContextForGame(state);
    const corridor = effectiveCorridor(line.corridorId, context);
    accrueConstruction(line, corridor?.yearsToBuild ?? 0);
    if (line.yearsToBuildLeft === 0 && !simulated) {
      const peer = state.multiplayer?.peers?.find(
        ({ corridor }) => corridor.id === line.corridorId,
      );
      const name = peer && companyName ? companyName(peer.id) : line.name;
      logGameEvent(state, "CONSTRUCTION", `Intertie open: ${name}`);
    }
  });
  // Accrue the final emissions before deleting a facility expansion's completed job.
  facilities.forEach((facility) => {
    const expansion = facility.expansionInProgress;
    if (!advanceConstruction || preRoll || !expansion) return;
    expansion.yearsToBuildLeft = Math.max(
      0,
      expansion.yearsToBuildLeft - YEARS_PER_TICK * tickScale,
    );
    accrueConstruction(expansion, expansion.yearsToBuild);
    if (expansion.yearsToBuildLeft > 0) return;
    const previousCapacityW = facility.peakW;
    const previousSize = facility.peakWh ?? facility.peakW;
    completeFacilityExpansion(facility, acquisitionMarketFor(state));
    if (
      realSettlement &&
      isMaterialCapacityDecision(state, facility.peakW - previousCapacityW)
    ) {
      // A tick's working state shares immutable history with the Redux snapshot. Copy only
      // when recording a completion, including entries updated by a later expansion of this plant.
      state.meaningfulDecisions = state.meaningfulDecisions.map((entry) => ({
        ...entry,
      }));
      recordMeaningfulDecision(state, {
        lever: `asset-expansion:${facility.id}`,
        label: `Expand ${facility.name}`,
        kind: "asset",
        before: String(previousSize),
        after: String(facility.peakWh ?? facility.peakW),
      });
    }
    // A reforecast can omit `simulated` while operating on a private fleet and shared history.
    // Only an elapsed live tick is allowed to announce that the actual facility has completed.
    if (realSettlement)
      logGameEvent(
        state,
        "CONSTRUCTION",
        `Capacity expansion complete: ${facility.name}, ${isStorage(facility) ? formatWattHours(facility.peakWh) : formatWatts(facility.peakW)}`,
      );
  });

  return { transmission, constructionKgco2e };
}
