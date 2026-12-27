import { settleProjectLoan } from "./Loans";
import {
  networkAnnualOM,
  acquisitionMarketFor,
} from "../helpers/UtilityMarket";
import {
  facilityMaintenanceCost,
  effectiveHeatRate,
  getPaymentInterest,
} from "../helpers/Financials";
import { getCostTableIndex, getInflationIndex } from "../data/Economy";
import { oneTimeWorldEventCost } from "../helpers/Hazards";
import {
  DIFFICULTIES,
  FUELS,
  feeableKgCO2ePerBtu,
  GAME_TO_REAL_YEARS,
} from "../Constants";
import {
  FORECASTING_TUTORIAL_ID,
  isForecastingProject,
} from "../data/TutorialConstruction";
import {
  DateType,
  FacilityOperatingType,
  GameType,
  TickPresentFutureType,
  TransmissionLineOperatingType,
  WorldEventEffectsType,
} from "../Types";
import { isPeerCorridorId } from "../data/Multiplayer";
import { getEffectiveFuelPrices } from "./Stories";
import { logGameEvent } from "./Notices";

/** Settle the costs and lifetime totals of the fleet that actually dispatched. */
export function settleOperatingAccounts(
  state: GameType,
  prev: TickPresentFutureType,
  now: TickPresentFutureType,
  {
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
    oneTimeCosts,
    lines,
  }: {
    tickDate: DateType;
    tickStoryEffects: WorldEventEffectsType;
    startedFacilityIds: ReadonlySet<number>;
    revenuePerSuppliedW: number;
    carbonFee: number;
    ticksPerMonth: number;
    ticksPerYear: number;
    ticksPerHour: number;
    advanceConstruction: boolean;
    settleLoans: boolean;
    simulated?: boolean;
    oneTimeCosts: number;
    lines: readonly TransmissionLineOperatingType[];
  },
) {
  const { facilities } = state;
  // Facilities expenses
  let kgco2e = 0;
  // The part of kgco2e the carbon fee is charged on: biogenic combustion is exempt
  let feeableKgco2e = 0;
  // Some authored emergencies carry company-level response costs that do not belong to a single
  // plant, such as field crews and rebuilding damaged distribution equipment.
  let expensesOM =
    (tickStoryEffects.operatingExpensePerMonth || 0) / ticksPerMonth;
  expensesOM += oneTimeCosts;
  // Hail repair costs fall due one tick after onset, in the window (prev, now]. The pre-roll
  // frames and a forecast's first frame share prev and now minutes, so they never charge one.
  const hazardOneTimeCosts = state.worldEvents.active.filter(
    (event) => typeof event.attributes.oneTimeCost === "number",
  );
  expensesOM += oneTimeWorldEventCost(hazardOneTimeCosts, prev, now);
  let expensesFuel = 0;
  let expensesInterest = 0;
  // A reforecast of the current frame retains the interest actually booked before any action.
  let expansionInterest = !advanceConstruction
    ? (now.expensesExpansionInterest ?? 0)
    : 0;
  let principalRepayment = 0;
  // Hoisted out of the loop below, the way the demand pass in Demand.ts does it: prices move by
  // the month, and this is per facility per tick
  // At rollover the live clock has advanced beyond the timeline and rebooks its last frame
  // using the closing clock's price. Preserve that accounting while pricing future samples
  // at their own month, rather than the forecast's starting month.
  const fuelDate = now.minute < state.date.minute ? state.date : tickDate;
  const fuelPrices = getEffectiveFuelPrices(
    fuelDate,
    state,
    fuelDate.minute === now.minute ? tickStoryEffects : undefined,
  );
  // Commissioning can change the delivered price after the timeline was prepared.
  // Rebooking at rollover must leave the closing frame's historical price intact.
  if (fuelDate.minute === now.minute) now.Biomass = fuelPrices.Biomass;
  // Non-fuel operating costs were quoted in each facility's purchase-month dollars and escalate
  // with inflation from there (see operatingCostEscalation)
  const costIndexNow = getInflationIndex(
    tickDate,
    state.startingYear,
    state.seed,
  );
  facilities.forEach((g: FacilityOperatingType) => {
    // Everything this facility costs the company this tick, so it can be booked against the
    // facility as well as into the company's own totals below
    let facilityExpenses = 0;
    if (g.yearsToBuildLeft === 0) {
      // Output-dependent costs use the same representative-month scaling as fuel and lifetime
      // generation. A paused plant may still be ramping down internally, but it produces and
      // incurs no variable O&M while it is disconnected from dispatch.
      const deliveredW = g.paused ? 0 : Math.max(0, g.currentW);
      const generatedWh = (deliveredW / ticksPerHour) * GAME_TO_REAL_YEARS;
      const started = startedFacilityIds.has(g.id);
      const mandatoryMaintenance = facilityMaintenanceCost(g, now.minute);
      let facilityOM = 0;
      if (mandatoryMaintenance !== undefined) {
        // This nominal obligation survives pause/output changes and replaces reactor operating upkeep.
        facilityOM = mandatoryMaintenance / ticksPerMonth;
      } else {
        if (g.paused) {
          // paused facilities only pay half of their operating costs
          facilityOM += g.annualOperatingCost / ticksPerYear / 2;
        } else {
          facilityOM += g.annualOperatingCost / ticksPerYear;
        }
        facilityOM +=
          (generatedWh / 1000000) * (g.variableOperatingCostPerMWh || 0);
        if (started) {
          // One simulated day stands for the average month. The visible off-to-on edge therefore
          // represents the same daily start repeated throughout that month.
          facilityOM += (g.costPerStart || 0) * GAME_TO_REAL_YEARS;
        }
        facilityOM *=
          ((g.fuel &&
            tickStoryEffects.operatingCostMultipliersByFuel?.[g.fuel]) ||
            1) *
          (costIndexNow / (g.costIndexAtBuild || 1));
      }
      facilityExpenses += facilityOM;
      expensesOM += facilityOM;
      const fuel = g.fuel && FUELS[g.fuel];
      if (fuel) {
        // Burned for delivered output only: a paused plant still winding down internally sells
        // nothing, so it buys no fuel and emits nothing, like its variable O&M above.
        const fuelBtu =
          ((deliveredW * effectiveHeatRate(g, now.minute)) / ticksPerHour) *
          GAME_TO_REAL_YEARS; // Output-dependent #'s converted to real months, since we don't simulate every day
        // Hydro and geothermal carry a zero-emission FUELS entry so carbon accounting can name
        // them, but they do not buy a fuel and therefore have no entry in the price table. In
        // JavaScript even zero times undefined is NaN; the first operating tick after construction
        // used to feed that through expenses into cash, where saving or charting exposed it as
        // null. An unpriced resource costs zero here, matching generatorCostPerMWh in FuelCosts.ts.
        const facilityFuel = (fuelBtu * (fuelPrices[g.fuel] ?? 0)) / 1000000;
        const facilityKgco2e = fuelBtu * fuel.kgCO2ePerBtu;
        const facilityFeeableKgco2e = fuelBtu * feeableKgCO2ePerBtu(g.fuel);
        expensesFuel += facilityFuel;
        kgco2e += facilityKgco2e;
        feeableKgco2e += facilityFeeableKgco2e;
        facilityExpenses += facilityFuel + carbonFee * facilityFeeableKgco2e;
      }
      if (settleLoans && g.loanAmountLeft > 0) {
        const { interest, principal } = settleProjectLoan(g, ticksPerMonth);
        expensesInterest += interest;
        principalRepayment += principal;
        facilityExpenses += interest;
        if (!simulated && g.loanAmountLeft <= 0)
          logGameEvent(state, "LOAN", `Loan paid off: ${g.name}`);
      }
      const projectLoan = g.repowerLoan;
      if (settleLoans && projectLoan && projectLoan.loanAmountLeft > 0) {
        const { interest, principal } = settleProjectLoan(
          projectLoan,
          ticksPerMonth,
        );
        expensesInterest += interest;
        principalRepayment += principal;
        facilityExpenses += interest;
        if (!simulated && projectLoan.loanAmountLeft <= 0)
          logGameEvent(state, "LOAN", `Conversion loan paid off: ${g.name}`);
      }
      if (settleLoans && (g.expansionLoans || g.expansionInProgress?.loan)) {
        const pendingLoan = g.expansionInProgress?.loan;
        const loans = pendingLoan
          ? [...(g.expansionLoans ?? []), pendingLoan]
          : g.expansionLoans!;
        for (const loan of loans) {
          if (loan.loanAmountLeft <= 0) continue;
          const { interest, principal } = settleProjectLoan(
            loan,
            ticksPerMonth,
          );
          principalRepayment += principal;
          expansionInterest += interest;
          facilityExpenses += interest;
        }
        if (g.expansionLoans?.some((loan) => loan.loanAmountLeft === 0)) {
          g.expansionLoans = g.expansionLoans.filter(
            (loan) => loan.loanAmountLeft > 0,
          );
          if (!g.expansionLoans.length) delete g.expansionLoans;
        }
      }
      // Only a real tick is a tick of this facility's life. The pre-roll frames after a month
      // rollover and every tick of every forecast come through here too, and neither happened
      if (!simulated) {
        // What the supply pass in Dispatch.ts actually counted: a paused facility is still winding
        // down, and those watts are deliberately left out of the company's supply, so
        // crediting them here would book revenue nobody was paid for. Its potential keeps
        // accruing though -- being switched off is exactly what a capacity factor is for
        if (
          state.scenarioId === FORECASTING_TUTORIAL_ID &&
          !state.customScenario &&
          !state.tutorialForecastFirstSupply &&
          generatedWh > 0 &&
          isForecastingProject(g)
        ) {
          state.tutorialForecastFirstSupply = {
            facilityName: g.name,
            minute: now.minute,
          };
        }
        g.lifetimeWh += generatedWh;
        g.lifetimePotentialWh += (g.peakW / ticksPerHour) * GAME_TO_REAL_YEARS;
        g.lifetimeRevenue += deliveredW * revenuePerSuppliedW;
        g.lifetimeExpenses +=
          facilityExpenses +
          oneTimeWorldEventCost(
            hazardOneTimeCosts.filter(
              (event) => event.attributes.facilityId === g.id,
            ),
            prev,
            now,
          );
        if (started) {
          g.lifetimeStarts = (g.lifetimeStarts || 0) + GAME_TO_REAL_YEARS;
        }
      }
    } else {
      // Full amortizing payments start with the loan, as the purchase screen quotes and as
      // interties already do: construction is not an interest-only holiday.
      if (settleLoans && g.loanAmountLeft > 0) {
        const { interest, principal } = settleProjectLoan(g, ticksPerMonth);
        principalRepayment += principal;
        facilityExpenses = interest;
        expensesInterest += interest;
      }
      // A half-built plant is already costing interest, and a row that only started counting on
      // the day it switched on would hide the cheapest place to notice that
      if (!simulated) {
        g.lifetimeExpenses += facilityExpenses;
      }
    }
  });
  let transmissionPrincipalRepayment = 0;
  // Intertie O&M is authored in the same 2023 dollars as the facility tables, so it is carried
  // into the run's money the same way: deflated to the starting year, then escalated with the
  // game's inflation. Line capex is still charged at the authored quote, because saves validate
  // a line's investment by rebuilding those quotes exactly.
  const transmissionCostIndex = getCostTableIndex(
    tickDate,
    state.startingYear,
    state.seed,
  );
  lines
    .filter(
      (line) =>
        line.yearsToBuildLeft <= 0 &&
        (state.multiplayer?.territorial || !isPeerCorridorId(line.corridorId)),
    )
    .forEach((line) => {
      expensesOM +=
        (line.annualOperatingCost *
          transmissionCostIndex *
          (line.paused ? 0.5 : 1)) /
        ticksPerYear;
    });
  lines.forEach((line) => {
    if (!settleLoans || line.loanAmountLeft <= 0) return;
    const { interest, principal } = settleProjectLoan(line, ticksPerMonth);
    expensesInterest += interest;
    transmissionPrincipalRepayment += principal;
  });
  let corporatePrincipalRepayment = 0;
  if (state.utilityExpansion) {
    // Corporate loans keep their own schedule rather than settleProjectLoan: the principal is the
    // scheduled payment less interest, so the last bit can differ from a project loan's. Moving
    // them would shift the recorded checkpoint hashes for nothing a player would see.
    for (const loan of state.utilityExpansion.loans) {
      if (!settleLoans || loan.loanAmountLeft <= 0) continue;
      const interest =
        getPaymentInterest(loan.loanAmountLeft, loan.interestRate) /
        ticksPerMonth;
      const principal = Math.max(
        0,
        Math.min(
          loan.loanAmountLeft,
          loan.loanMonthlyPayment / ticksPerMonth - interest,
        ),
      );
      loan.loanAmountLeft -= principal;
      corporatePrincipalRepayment += principal;
      expensesInterest += interest;
    }
    const market = acquisitionMarketFor(state);
    const annualNetworkOM = !market
      ? 0
      : networkAnnualOM(
          market,
          [
            market.home.id,
            ...state.utilityExpansion.acquisitions
              .filter((receipt) => receipt.minute <= now.minute)
              .map((receipt) => receipt.targetId),
          ],
          prev.customers,
        );
    expensesOM +=
      (annualNetworkOM *
        costIndexNow *
        DIFFICULTIES[state.difficulty].expensesOM) /
      (12 * ticksPerMonth);
  }
  expensesInterest += expansionInterest;
  // Closing reuses the last frame, so the caller adds the interval already on it to
  // `expensesInterest`. Keep this sub-ledger in step with that total.
  const rebookedExpansionInterest =
    settleLoans && prev === now ? (now.expensesExpansionInterest ?? 0) : 0;
  const bookedExpansionInterest = expansionInterest + rebookedExpansionInterest;
  if (bookedExpansionInterest > 0)
    now.expensesExpansionInterest = bookedExpansionInterest;
  else if (now.expensesExpansionInterest !== undefined)
    delete now.expensesExpansionInterest;
  const expensesCarbonFee = carbonFee * feeableKgco2e;

  return {
    expensesOM,
    expensesFuel,
    expensesCarbonFee,
    expensesInterest,
    principalRepayment,
    transmissionPrincipalRepayment,
    corporatePrincipalRepayment,
    kgco2e,
  };
}
