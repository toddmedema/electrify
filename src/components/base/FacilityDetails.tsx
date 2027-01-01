import { ArrowsClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowsClockwise";
import AppIcon from "./AppIcon";
import {
  TRANSITION_ASSET,
  TRANSITION_TERMS,
} from "../../data/CarbonTransition";
import { currencyForLocation } from "../../helpers/Currency";
import { useMoney } from "./CurrencyContext";
import CoalRepower, {
  coalConversionOptions,
  blockedCoalConversions,
} from "./CoalRepower";
import GasConversion from "./GasConversion";
import { gasConversionQuote } from "../../helpers/GasConversion";
import FacilityCapacityUpgrade, {
  type FacilityCapacityUpgradeActions,
} from "./FacilityCapacityUpgrade";
import { getDateFromMinute } from "../../helpers/DateTime";
import { renewalTerms, scheduledRenewal } from "../../helpers/FacilityRenewal";
import { retrofitCost as renewalCost } from "../../helpers/Retrofit";
import FacilityUpgradeAction from "./FacilityUpgradeAction";
import { currentCash, currentTick } from "../../helpers/GameSelectors";
import { combineStoryEffects } from "../../data/WorldEvents";
import * as React from "react";
import { DialogContentText, Typography } from "@mui/material";
import { getFuelPricesPerMBTU } from "../../data/FuelPrices";
import ConfirmDialog from "./ConfirmDialog";
import {
  facilityAgeYears,
  facilityCashBack,
  facilityLoanBalance,
  facilityEquivalentCycles,
  facilityLifetime,
  facilityMaintenanceCost,
  facilityOutputFactor,
  usableStorageWh,
  effectiveHeatRate,
  facilityPermanentlyShutdown,
} from "../../helpers/Financials";
import { formatCount, formatDays } from "../../helpers/Format";
import {
  formatSummaryPercent,
  formatSummaryNumber,
  formatSummaryWattHours,
  formatWattHoursOfPeak,
  formatSummaryWatts,
} from "../../helpers/SummaryFormat";
import { facilityColor } from "../../Theme";
import {
  facilityHazardStatus,
  facilityResilienceSummary,
  FacilityResilienceSummaryType,
  retrofittedResilience,
  retrofitOutputMultiplier,
  RENEWAL_OUTPUT_FRACTION,
  trackerOutputMultiplier,
  upgradeInProgress,
  upgradeProgress,
} from "../../helpers/Hazards";
import {
  getAirborneWindOutputFactor,
  getSolarOutputFactor,
} from "../../helpers/Energy";
import { getTerrainWindOutputFactor } from "../../helpers/TerrainModifiers";
import { STANDARD_GAS_DESIGN_MIN_TEMP_C } from "../../data/Hazards";
import { useUnits } from "./UnitsContext";
import {
  coldPackageEffect,
  formatDesignTemperature,
  resilienceName,
} from "./WeatherResilienceText";
import { RETROFIT_COST_MULTIPLIER } from "../../data/Hazards";
import { storyOutputMultiplier } from "../../helpers/Story";
import {
  DateType,
  FacilityOperatingType,
  isCoalRepower,
  isStorage,
  FuelNameType,
  GameType,
  LocationType,
  RenewFacilityAction,
  RetrofitFacilityAction,
} from "../../Types";
import HydroWaterSection from "./HydroWaterSection";
import InteractiveSparkline from "./InteractiveSparkline";
import Stat from "./FacilityStat";
import ManualLink from "./ManualLink";
import { MANUAL_ENTRY, MANUAL_SECTION } from "./ManualEntries";
import { MONTHS } from "../../Constants";

/**
 * What a selected facility has actually been doing: how hard it has run, what a MWh out of it
 * costs, what it has made or lost, and - for anything that burns
 * something - where the price of that something has been heading.
 *
 * All of it comes off totals the simulation already keeps (see LifetimeTotals) plus the fuel
 * price table, so opening a row costs a handful of lookups rather than a re-simulation.
 */

// How far back the fuel price trend looks. A year is long enough to show a direction and short
// enough that the last few months are still legible in 72 pixels
const TREND_MONTHS = 12;

/** Weather-driven output as a fraction of nameplate, the factor the simulation applies. */
function activeResourceGeneration(
  game: GameType,
  facility: FacilityOperatingType,
  minuteOfDay: number,
): { label: string; fraction: number } | undefined {
  const now = currentTick(game);
  if (!now) return undefined;
  if (facility.fuel === "Sun") {
    return {
      label: "Current (irradiance)",
      fraction: Math.min(
        1,
        getSolarOutputFactor(now.solarIrradianceWM2, now.temperatureC) *
          trackerOutputMultiplier(facility, minuteOfDay),
      ),
    };
  }
  if (facility.fuel === "Airborne Wind") {
    return {
      label: "Current (wind speed)",
      fraction: getAirborneWindOutputFactor(now.windAirborneKph || 0),
    };
  }
  if (facility.fuel === "Wind" || facility.fuel === "Offshore Wind") {
    return {
      label: "Current (wind speed)",
      fraction: getTerrainWindOutputFactor(
        game,
        facility,
        now.windKph,
        now.windOffshoreKph,
      ),
    };
  }
  return undefined;
}

export interface Props extends FacilityCapacityUpgradeActions {
  expandRequest?: number;
  children?: React.ReactNode;
  facility: FacilityOperatingType;
  date: DateType;
  seed: number;
  location: LocationType;
  /** Needed by a hydro plant's water outlook and by the weather resilience section */
  game?: GameType;
  onRenew?: (payload: RenewFacilityAction) => void;
  onRetrofit?: (payload: RetrofitFacilityAction) => void;
  operationSectionRef?: React.RefObject<HTMLElement>;
}

/**
 * The last year of this fuel's price, oldest first. Empty when the game hasn't been running long
 * enough for a trend, or when the price table isn't loaded - which is every render outside a real
 * game, and not worth a crash in a list row.
 */
export function fuelPriceTrend(
  fuel: FuelNameType,
  date: DateType,
  seed: number,
  location?: LocationType,
): number[] {
  const months = Math.min(TREND_MONTHS, date.monthsElapsed + 1);
  if (months < 2) {
    return [];
  }
  const prices: number[] = [];
  try {
    for (let back = months - 1; back >= 0; back--) {
      // monthNumber is 1-12, so shift to a 0-based count of months before dividing it back out
      const absolute = date.year * 12 + (date.monthNumber - 1) - back;
      const price = getFuelPricesPerMBTU(
        {
          year: Math.floor(absolute / 12),
          monthNumber: (absolute % 12) + 1,
        } as DateType,
        seed,
        location,
      )[fuel];
      if (price === undefined) {
        return [];
      }
      prices.push(price);
    }
  } catch {
    // The table is only loaded once a game is running; a row rendered before that just goes
    // without its trend line
    return [];
  }
  return prices;
}

/**
 * How the facility is hardened against the weather hazard its technology faces, with an offer
 * to add the upgrade to the standing plant.
 */
function WeatherResilienceSection(props: {
  facility: FacilityOperatingType;
  game: GameType;
  summary: FacilityResilienceSummaryType;
  onRetrofit?: Props["onRetrofit"];
}): React.JSX.Element {
  const { facility, game, summary, onRetrofit } = props;
  const { formatMoneyConcise } = useMoney(
    currencyForLocation(game.location, game.startingYear),
  );
  const units = useUnits();
  const [confirming, setConfirming] = React.useState(false);
  // Paying removes the offer button, so focus moves to the section heading instead of the page
  const [focusHeading, setFocusHeading] = React.useState(0);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    if (focusHeading > 0) {
      headingRef.current?.focus();
    }
  }, [focusHeading]);
  const cost = summary.retrofitCost;
  const cash = currentCash(game);
  const shortfall = cost === undefined ? 0 : Math.max(0, cost - cash);
  const shortfallText = `${formatMoneyConcise(shortfall)} more cash needed`;
  const canOffer = !!onRetrofit && cost !== undefined;
  const designMinTempC =
    facility.resilience?.designMinTempC ?? STANDARD_GAS_DESIGN_MIN_TEMP_C;
  const detail =
    facility.fuel !== "Natural Gas"
      ? summary.detail
      : `Rated to ${formatDesignTemperature(designMinTempC, units)}`;
  const actionLabel = "Add cold-weather package";
  const retrofitted = canOffer
    ? retrofittedResilience(facility, game, summary.upgrade)
    : undefined;
  const hazard = facilityHazardStatus(game, facility);
  const project = upgradeInProgress(facility);
  const installing =
    isCoalRepower(project?.upgrade) || project?.upgrade === "renewal"
      ? undefined
      : project;
  const activeOutage =
    hazard?.hazard === "EXTREME_COLD"
      ? "Doesn't end this month's cold outage."
      : undefined;
  if (
    !summary.installed &&
    !installing &&
    (!canOffer || (shortfall > 0 && !confirming))
  )
    return <></>;
  return (
    <section className="facilityDetailSection" aria-label="Upgrades">
      <Typography
        component="h3"
        className="facilityDetailHeading"
        ref={headingRef}
        tabIndex={-1}
      >
        Upgrades
      </Typography>
      {summary.installed && (
        <div className="facilityResilienceSummary">
          <Typography variant="body2" className="facilityStatValue">
            {summary.label}
          </Typography>
          <Typography variant="body2" color="textSecondary">
            {detail}
          </Typography>
        </div>
      )}
      <dl className="facilityResilienceFacts">
        {installing && (
          <Stat
            label="Upgrade"
            entry={MANUAL_ENTRY.WEATHER_DAMAGE}
            value={
              <>
                Installing {resilienceName(installing.upgrade)}
                <span className="facilityStatNote">
                  {`${installing.upgrade === "coldWeatherPackage" ? "90% capacity available" : "Offline until done"} · ${Math.round(upgradeProgress(installing, game.date.minute) * 100)}% installed`}
                </span>
              </>
            }
          />
        )}
      </dl>
      {canOffer && shortfall === 0 && (
        <FacilityUpgradeAction
          label={actionLabel}
          onClick={() => setConfirming(true)}
        />
      )}
      {canOffer && confirming && (
        <ConfirmDialog
          open
          isolateClicks
          title={`${actionLabel} to ${facility.name}?`}
          contentClassName="facilityRetrofitDialog"
          confirmLabel={`Pay (${formatMoneyConcise(cost)})`}
          confirmDisabled={shortfall > 0}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            onRetrofit?.({
              facilityId: facility.id,
              upgrade: summary.upgrade,
            });
            setConfirming(false);
            setFocusHeading((count) => count + 1);
          }}
        >
          <DialogContentText>
            {facility.fuel !== "Natural Gas"
              ? "Permanently halves this plant’s output losses in the deep freeze."
              : coldPackageEffect(
                  retrofitted?.designMinTempC ?? designMinTempC,
                  designMinTempC,
                  units,
                )}
          </DialogContentText>
          <DialogContentText>
            {summary.upgrade === "coldWeatherPackage"
              ? "Staged installation keeps 90% of capacity available for a month."
              : `${facility.name} goes offline for a month while it's installed.`}{" "}
            Adding it now costs{" "}
            {Math.round((RETROFIT_COST_MULTIPLIER - 1) * 100)}% more than
            building it in. Cancel before it&apos;s done for a full refund.
          </DialogContentText>
          {activeOutage && (
            <DialogContentText>{activeOutage}</DialogContentText>
          )}
          {shortfall > 0 && (
            <DialogContentText className="facilityRetrofitShortfall">
              {shortfallText}.
            </DialogContentText>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}

/**
 * The expanded body of one facility row: construction progress while it is being built, then its
 * operation, its economics (lifetime results and upkeep) and the weather upgrades it can buy.
 * Sections that do not apply to the facility, such as a dam's water or a plant's retrofits, are
 * left out rather than shown empty.
 */
export default function FacilityDetails(props: Props): React.JSX.Element {
  const { facility, date, seed, location } = props;
  const {
    formatMoneyConcise,
    formatSummaryRate,
    formatSummaryMoney,
    formatPurchasePrice,
    formatMoneyFull,
  } = useMoney(currencyForLocation(location, props.game?.startingYear));
  const lifetime = facilityLifetime(facility);
  const loanBalance = facilityLoanBalance(facility);
  const { fuel, variableOperatingCostPerMWh, minimumStableOutput } = facility;
  const storage = isStorage(facility) ? facility : undefined;
  const accentColor = facilityColor(fuel);
  const underConstruction = facility.yearsToBuildLeft > 0;
  const resource =
    props.game && !underConstruction
      ? activeResourceGeneration(props.game, facility, date.minuteOfDay)
      : undefined;
  const permanentlyShutdown = facilityPermanentlyShutdown(
    facility,
    date.minute,
  );
  const isHydro = fuel === "Hydro" && !!facility.reservoirCapacityWh;
  const renewalDescription = React.useId();
  const { operationSectionRef } = props;
  const focusAfterRenewal = React.useRef(false);
  React.useEffect(() => {
    if (focusAfterRenewal.current) {
      focusAfterRenewal.current = false;
      operationSectionRef?.current?.focus({ preventScroll: true });
    }
  });
  const [review, setReview] = React.useState<RenewFacilityAction>();
  const price =
    props.game && props.onRenew ? renewalCost(facility, props.game) : undefined;
  const scheduled =
    price === undefined ? undefined : scheduledRenewal(date.minute, price);
  const renewalProject =
    facility.upgradeInProgress?.upgrade === "renewal"
      ? facility.upgradeInProgress
      : undefined;
  const finishing = props.game && (renewalProject ?? scheduled);
  const finishDate =
    finishing && props.game
      ? getDateFromMinute(finishing.completesMinute, props.game.startingYear)
      : undefined;
  const finishMonth = finishDate
    ? `${finishDate.month} ${finishDate.year}`
    : "";
  const normalCapacity =
    facility.peakW * facilityOutputFactor(facility, date.minute);
  // This is the existing forecast, before the decision; it is not a promise of the
  // post-retrofit reserve (weather, dispatch and storage still matter).
  const lowestReserve =
    review && props.game
      ? props.game.timeline.reduce(
          (lowest, tick) =>
            tick.minute < date.minute
              ? lowest
              : Math.min(lowest, tick.reserveW ?? tick.supplyW - tick.demandW),
          Infinity,
        )
      : undefined;
  const valueGain = scheduled
    ? renewalTerms(facility, scheduled.completesMinute, scheduled.cost)
        .valueGain
    : 0;
  const shortfall =
    price !== undefined && props.game
      ? Math.max(0, price - currentCash(props.game))
      : 0;
  const ageYears = facilityAgeYears(facility, date.minute);
  const heatRate = effectiveHeatRate(facility, date.minute);
  const fuelUseIncreased = heatRate > (facility.btuPerWh ?? 0);
  const outputFactor = facilityOutputFactor(facility, date.minute);
  const equivalentCycles = facilityEquivalentCycles(facility);
  const resilience = props.game
    ? facilityResilienceSummary(props.game, facility)
    : undefined;
  const hazard =
    props.game && !underConstruction
      ? facilityHazardStatus(props.game, facility)
      : undefined;
  // Use the simulation's event composition, including weather outages exactly once, so this
  // maximum accounts for the same temporary limits as the fleet row's limit chip.
  const activeEffects = combineStoryEffects(
    (props.game?.worldEvents?.active ?? []).filter(
      (event) =>
        date.minute >= event.startsMinute && date.minute < event.endsMinute,
    ),
  );
  const maxOutputFactor =
    outputFactor *
    (renewalProject ? retrofitOutputMultiplier(facility, date.minute) : 1) *
    storyOutputMultiplier(facility, activeEffects, date.minute);
  const maxOutputPercent =
    maxOutputFactor < 1 && Math.round(maxOutputFactor * 100) === 100
      ? "<100%"
      : formatSummaryPercent(maxOutputFactor);

  const deliveredBiomassPrice =
    fuel === "Biomass" && props.game
      ? currentTick(props.game)?.Biomass
      : undefined;
  const trendFuel = fuel === "Biomass" ? "Biomass base" : fuel;
  // Price history only changes at a month boundary. Selected-facility lifetime totals still
  // refresh visually, but the twelve table lookups and sparkline input do not run every tick.
  const trend = React.useMemo(
    () =>
      fuel
        ? fuelPriceTrend(
            fuel,
            {
              year: date.year,
              monthNumber: date.monthNumber,
              monthsElapsed: date.monthsElapsed,
            } as DateType,
            seed,
            location,
          )
        : [],
    [fuel, date.year, date.monthNumber, date.monthsElapsed, seed, location],
  );
  const trendChange =
    trend.length > 1 && trend[0] > 0
      ? trend[trend.length - 1] / trend[0] - 1
      : 0;

  const trendMagnitude = formatSummaryNumber(Math.abs(trendChange) * 100);
  const { game, onRetrofit } = props;
  const cash = game ? currentCash(game) : 0;
  const gas =
    game && onRetrofit && !permanentlyShutdown
      ? gasConversionQuote(facility, game)
      : undefined;
  const coal =
    game && onRetrofit && fuel === "Coal"
      ? coalConversionOptions(facility, game)
      : [];
  const weather = resilience && game && !permanentlyShutdown && (
    <WeatherResilienceSection
      facility={facility}
      game={game}
      summary={resilience}
      onRetrofit={onRetrofit}
    />
  );
  const weatherCost =
    onRetrofit && !permanentlyShutdown ? resilience?.retrofitCost : undefined;
  // Keep the heading mounted for focus when payment starts installation.
  const weatherInBar =
    weatherCost !== undefined ||
    facility.upgradeInProgress?.upgrade === "coldWeatherPackage";
  const restricted: string[] = [];
  if (shortfall > 0) restricted.push("retrofitted");
  if (gas && gas.cost > cash) restricted.push("converted");
  if (weatherCost !== undefined && weatherCost > cash)
    restricted.push("winterized");
  restricted.push(
    ...blockedCoalConversions(
      coal.filter(({ amountDue }) => amountDue > cash).map(({ kind }) => kind),
    ),
  );
  const details = (
    <div className="facilityDetails">
      {facility.startingAssetId === TRANSITION_ASSET &&
        facility.permanentShutdownMonth ===
          TRANSITION_TERMS.permanentShutdownMonth &&
        !permanentlyShutdown && (
          <Typography>
            Under the retirement grant, this plant will close permanently in
            January 2024. You’ll still pay half its fixed upkeep.
          </Typography>
        )}
      {underConstruction && (
        <section className="facilityDetailSection" aria-label="Construction">
          <dl className="facilityStats">
            <Stat
              label="Capacity"
              entry={MANUAL_ENTRY.POWER_AND_ENERGY}
              concept="supply"
              value={formatSummaryWatts(facility.peakW)}
            />
            {storage && (
              <Stat
                label="Energy capacity"
                entry={MANUAL_ENTRY.POWER_AND_ENERGY}
                value={formatSummaryWattHours(storage.peakWh)}
              />
            )}
            <Stat
              label="Refund if canceled"
              entry={MANUAL_ENTRY.ACCOUNTING_LIFETIME}
              value={
                <>
                  {formatMoneyConcise(facilityCashBack(facility, date.minute))}
                  {loanBalance > 0 && (
                    <span className="facilityStatNote">After loan payoff</span>
                  )}
                </>
              }
            />
          </dl>
        </section>
      )}
      {!underConstruction && (
        <section
          className="facilityDetailSection"
          aria-label="Operation"
          ref={props.operationSectionRef}
          tabIndex={-1}
        >
          <Typography component="h3" className="facilityDetailHeading">
            Operation
          </Typography>
          <dl className="facilityStats">
            <Stat
              label="Capacity"
              entry={MANUAL_ENTRY.POWER_AND_ENERGY}
              concept="supply"
              value={formatSummaryWatts(facility.peakW)}
            />
            {(!storage || outputFactor < 1 || renewalProject) &&
              maxOutputFactor < 1 && (
                <Stat
                  label="Current max output"
                  // Wear from age remains when no hazard is active, so its help explains that
                  entry={
                    renewalProject
                      ? MANUAL_ENTRY.ACCOUNTING_LIFETIME
                      : hazard
                        ? MANUAL_ENTRY.WEATHER_DAMAGE
                        : MANUAL_ENTRY.OUTPUT_DEGRADATION
                  }
                  value={`${formatSummaryWatts(facility.peakW * maxOutputFactor)} (${maxOutputPercent})`}
                />
              )}
            {renewalProject && (
              <Stat
                label="Retrofit"
                entry={MANUAL_ENTRY.ACCOUNTING_LIFETIME}
                value={`50% capacity when running · finishes ${finishMonth}`}
              />
            )}
            <Stat
              label="Age"
              entry={MANUAL_ENTRY.ACCOUNTING_LIFETIME}
              value={`${formatSummaryNumber(ageYears)} / ${facility.lifespanYears} yr`}
            />
            <Stat
              // Capacity factor is the generator's word for it; a battery isn't producing
              // anything, it's being used or it isn't
              label={storage ? "Time in use" : "Avg output"}
              entry={MANUAL_ENTRY.CAPACITY_FACTOR}
              value={
                lifetime.capacityFactor === undefined
                  ? "—"
                  : formatSummaryPercent(lifetime.capacityFactor)
              }
            />
            {resource && (
              <Stat
                label={resource.label}
                entry={MANUAL_ENTRY.CAPACITY_FACTOR}
                value={formatSummaryPercent(resource.fraction)}
              />
            )}
            <Stat
              label="Delivered"
              entry={MANUAL_ENTRY.POWER_AND_ENERGY}
              value={formatSummaryWattHours(lifetime.wh)}
            />
            {storage && (
              <Stat
                label="Charge"
                entry={MANUAL_ENTRY.ROUND_TRIP_EFFICIENCY}
                concept="storage"
                value={formatWattHoursOfPeak(
                  storage.currentWh,
                  usableStorageWh(storage, date.minute),
                )}
              />
            )}
            {storage?.annualEnergyDegradation &&
              equivalentCycles !== undefined && (
                <Stat
                  label="Lifetime cycles"
                  entry={MANUAL_ENTRY.ACCOUNTING_LIFETIME}
                  value={formatCount(equivalentCycles, 2)}
                />
              )}
            {storage?.annualEnergyDegradation && (
              <Stat
                label="Usable capacity"
                entry={MANUAL_ENTRY.OUTPUT_DEGRADATION}
                value={formatSummaryWattHours(
                  usableStorageWh(storage, date.minute),
                )}
              />
            )}
            {fuelUseIncreased && (
              <Stat
                label="Fuel per kWh"
                entry={MANUAL_ENTRY.OUTPUT_DEGRADATION}
                value={formatSummaryNumber(heatRate * 1000) + " Btu"}
              />
            )}
            {minimumStableOutput !== undefined && (
              <Stat
                label="Minimum output"
                entry={MANUAL_ENTRY.RAMP_RATE}
                value={`${formatSummaryPercent(minimumStableOutput)} · ${formatSummaryWatts(normalCapacity * minimumStableOutput)}`}
              />
            )}
            {facility.tracksStarts && (
              <Stat
                label="Starts"
                entry={MANUAL_ENTRY.OPERATING_COSTS}
                value={facility.lifetimeStarts || 0}
              />
            )}
            {storage && (
              <Stat
                label="Efficiency"
                entry={MANUAL_ENTRY.ROUND_TRIP_EFFICIENCY}
                value={formatSummaryPercent(storage.roundTripEfficiency)}
              />
            )}
            {hazard && (
              <Stat
                label={hazard.label}
                entry={MANUAL_ENTRY.WEATHER_DAMAGE}
                concept="severeWeather"
                value={
                  <span className="facilityStatWarning">
                    {formatSummaryPercent(hazard.availableFraction)} available
                    <span className="facilityStatNote">
                      {hazard.daysLeft !== undefined
                        ? `${formatDays(hazard.daysLeft)} to repair`
                        : "Until month end"}
                    </span>
                  </span>
                }
              />
            )}
          </dl>
          {price !== undefined && review?.facilityId === facility.id && (
            <ConfirmDialog
              open
              isolateClicks
              title={`Retrofit ${facility.name}?`}
              contentClassName="facilityRetrofitDialog"
              aria-describedby={renewalDescription}
              confirmLabel={`Pay ${formatPurchasePrice(review.quotedCost)}`}
              confirmDisabled={shortfall > 0 || review.quotedCost !== price}
              onCancel={() => setReview(undefined)}
              onConfirm={() => {
                focusAfterRenewal.current = true;
                setReview(undefined);
                props.onRenew?.(review);
              }}
            >
              <div id={renewalDescription}>
                {review.quotedCost !== price ? (
                  <DialogContentText>
                    The price changed to {formatMoneyFull(price, 0)}. Cancel and
                    reopen Retrofit to review it.
                  </DialogContentText>
                ) : (
                  <>
                    <DialogContentText>
                      Runs at {formatSummaryPercent(RENEWAL_OUTPUT_FRACTION)} of
                      normal capacity (
                      {formatSummaryWatts(
                        normalCapacity * RENEWAL_OUTPUT_FRACTION,
                      )}{" "}
                      maximum) for one month, until {finishMonth}.{" "}
                      {lowestReserve !== undefined &&
                        Number.isFinite(lowestReserve) &&
                        `Lowest reserve this month without retrofit: ${formatSummaryWatts(lowestReserve)}.`}
                      {facility.paused &&
                        " Remains paused until you resume it."}
                    </DialogContentText>
                    <DialogContentText>
                      Then {isHydro ? "turbine" : "its"} age resets from{" "}
                      {formatSummaryNumber(ageYears)} years to zero.{" "}
                      {outputFactor < 1 &&
                        `This restores ${formatSummaryWatts(facility.peakW * (1 - outputFactor))} lost to aging. `}
                      {storage?.annualEnergyDegradation &&
                        `Usable capacity returns to ${formatSummaryWattHours(storage.peakWh)}. Stored energy stays the same. `}
                      {fuelUseIncreased &&
                        "Fuel use per MWh returns to its original level. "}
                      {isHydro && "Sediment stays in the reservoir. "}
                      {facility.saleRestricted
                        ? "You still can’t sell this facility."
                        : valueGain > 0
                          ? `Resale value rises by ${formatPurchasePrice(valueGain)}.`
                          : ""}
                      {loanBalance > 0 && " Existing loans continue."}
                    </DialogContentText>
                    <DialogContentText>
                      Cancel before completion for a refund of the retrofit
                      cost.
                      {shortfall > 0 &&
                        ` You need ${formatPurchasePrice(shortfall)} more cash.`}
                    </DialogContentText>
                  </>
                )}
              </div>
            </ConfirmDialog>
          )}
        </section>
      )}
      {isHydro && props.game && (
        <HydroWaterSection facility={facility} game={props.game} />
      )}
      {!underConstruction && (
        <section className="facilityDetailSection" aria-label="Economics">
          <Typography component="h3" className="facilityDetailHeading">
            Economics
          </Typography>
          <dl className="facilityStats">
            <Stat
              label="Lifetime cost per MWh"
              entry={MANUAL_ENTRY.TOTAL_COST_OF_ENERGY}
              value={
                lifetime.costPerMWh === undefined
                  ? "—"
                  : formatSummaryRate(lifetime.costPerMWh) + "/MWh"
              }
            />
            <Stat
              label="Lifetime profit"
              entry={MANUAL_SECTION.PROFIT}
              value={`${lifetime.profit > 0 ? "+" : ""}${formatSummaryMoney(lifetime.profit)}`}
              tone={
                lifetime.profit < 0
                  ? "bad"
                  : lifetime.profit > 0
                    ? "good"
                    : undefined
              }
            />
            {loanBalance > 0 && (
              <Stat
                label="Loan balance"
                entry={MANUAL_ENTRY.INTEREST_RATES}
                value={formatSummaryMoney(loanBalance)}
              />
            )}
            {/* Every operating facility pays this, whether or not it also pays per MWh: solar,
                wind and batteries have a fixed cost only. The tick in reducers/Game.tsx charges
                a paused one half, so say so rather than showing the full rate as if it applied. */}
            {facilityMaintenanceCost(facility, date.minute) === undefined && (
              <Stat
                label="Fixed"
                entry={MANUAL_ENTRY.OPERATING_COSTS}
                value={
                  facility.paused
                    ? `${formatSummaryMoney(facility.annualOperatingCost / 2)}/yr · half rate while paused`
                    : `${formatSummaryMoney(facility.annualOperatingCost)}/yr`
                }
              />
            )}
            {variableOperatingCostPerMWh !== undefined &&
              facilityMaintenanceCost(facility, date.minute) === undefined && (
                <Stat
                  label="Variable"
                  entry={MANUAL_ENTRY.OPERATING_COSTS}
                  value={
                    formatSummaryRate(variableOperatingCostPerMWh) + "/MWh"
                  }
                />
              )}
            {facility.costPerStart !== undefined &&
              facilityMaintenanceCost(facility, date.minute) === undefined && (
                <Stat
                  label="Startup cost"
                  entry={MANUAL_ENTRY.OPERATING_COSTS}
                  value={`${formatSummaryMoney(facility.costPerStart)}/start`}
                />
              )}
            {facility.maintenanceObligation && (
              <Stat
                label={facility.maintenanceObligation.reason}
                entry={MANUAL_ENTRY.OPERATING_COSTS}
                value={
                  <>
                    {formatMoneyConcise(
                      facility.maintenanceObligation.monthlyCost,
                    )}
                    /mo ·{" "}
                    {formatMoneyConcise(
                      facility.maintenanceObligation.monthlyCost * 12,
                    )}
                    /yr
                    {facilityMaintenanceCost(facility, date.minute) ===
                      undefined &&
                      ` from ${MONTHS[(facility.maintenanceObligation.startsMonth - 1) % 12]} ${(props.game?.startingYear ?? date.year - Math.floor(date.monthsElapsed / 12)) + Math.floor((facility.maintenanceObligation.startsMonth - 1) / 12)}`}
                  </>
                }
              />
            )}
            {deliveredBiomassPrice !== undefined && (
              <Stat
                label="Delivered biomass price"
                entry={MANUAL_ENTRY.FUEL_COSTS}
                value={`${formatSummaryRate(deliveredBiomassPrice)}/MMBtu`}
              />
            )}
            {trend.length > 1 && trendFuel && (
              <div className="facilityStat facilityFuelTrend manual-help-region">
                <Typography
                  variant="caption"
                  color="textSecondary"
                  component="dt"
                >
                  <ManualLink
                    entry={MANUAL_ENTRY.FUEL_COSTS}
                    label="fuel price"
                    region
                  >
                    {trendFuel} price, {trend.length}mo
                  </ManualLink>
                </Typography>
                <dd>
                  <InteractiveSparkline
                    className="facilityTrend facilityFuelTrendChart"
                    label={
                      fuel === "Biomass"
                        ? "Monthly biomass base price"
                        : `${fuel} monthly fuel price`
                    }
                    defaultIndex={trend.length - 1}
                    caption={(index) => {
                      const absolute =
                        date.year * 12 +
                        date.monthNumber -
                        1 -
                        (trend.length - 1 - index);
                      return `${MONTHS[absolute % 12]} ${Math.floor(absolute / 12)}: ${formatSummaryRate(trend[index])}/MMBtu`;
                    }}
                    defaultCaption={
                      <span
                        className={`facilityStatValue${trendChange > 0 ? " bad" : trendChange < 0 ? " good" : ""}`}
                      >
                        {trendChange > 0 ? "+" : trendChange < 0 ? "-" : ""}
                        {trendMagnitude}%
                      </span>
                    }
                    values={trend}
                    color={accentColor}
                    ariaLabel={`${trendFuel} price over the last ${trend.length} months, ${trendChange === 0 ? "unchanged" : `${trendChange > 0 ? "up" : "down"} ${trendMagnitude} percent`}`}
                  />
                </dd>
              </div>
            )}
          </dl>
        </section>
      )}
      {!weatherInBar && weather}
    </div>
  );
  return (
    <>
      {details}
      {game && (
        <FacilityCapacityUpgrade
          key={props.expandRequest}
          openOnMount={props.expandRequest !== undefined}
          facility={facility}
          game={game}
          onExpand={props.onExpand}
          onCancelExpansion={props.onCancelExpansion}
          fallbackFocusRef={operationSectionRef}
          restricted={restricted}
        >
          {price !== undefined && shortfall === 0 && (
            <FacilityUpgradeAction
              label="Retrofit"
              icon={<AppIcon glyph={ArrowsClockwiseIcon} />}
              onClick={() =>
                setReview({ facilityId: facility.id, quotedCost: price })
              }
            />
          )}
          {gas && (
            <GasConversion
              facility={facility}
              quote={gas}
              game={game}
              onRetrofit={onRetrofit}
            />
          )}
          {props.children}
          {weatherInBar && weather}
          {fuel === "Coal" && (
            <CoalRepower
              facility={facility}
              game={game}
              options={coal}
              onRetrofit={onRetrofit}
            />
          )}
        </FacilityCapacityUpgrade>
      )}
    </>
  );
}
