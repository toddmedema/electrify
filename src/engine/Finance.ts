import { expansionNetWorth } from "../helpers/Expansion";
import { coalRepowerInProgress } from "../helpers/CoalRepower";
import {
  facilityCashBack,
  getCreditInputs,
  getCreditPremium,
} from "../helpers/Financials";
import { getPrimeRate } from "../data/Economy";
import {
  FacilityOperatingType,
  GameType,
  TransmissionLineOperatingType,
} from "../Types";

export function refreshInterestRate(
  state: GameType,
  cash: number,
  netWorth = getNetWorth(
    state.facilities,
    cash,
    state.date.minute,
    state.transmission?.lines,
    state,
  ),
) {
  state.creditPremium = getCreditPremium(
    getCreditInputs(state.monthlyHistory, cash, netWorth, state.facilities, [
      ...(state.transmission?.lines ?? []),
      ...(state.utilityExpansion?.loans ?? []),
    ]),
  );
  state.interestRate =
    getPrimeRate(state.date, state.seed) * state.creditPremium;
}

export function getNetWorth(
  facilities: FacilityOperatingType[],
  cash: number,
  currentMinute: number,
  transmissionLines: readonly TransmissionLineOperatingType[] = [],
  game?: Pick<
    GameType,
    "utilityExpansion" | "multiplayer" | "regionalConnections"
  >,
): number {
  let netWorth = cash;
  facilities.forEach((g: FacilityOperatingType) => {
    netWorth += facilityCashBack(g, currentMinute);
    // Repowering capital counts as work in progress until it becomes the new gas plant's basis.
    netWorth += coalRepowerInProgress(g)?.cost ?? 0;
  });
  transmissionLines.forEach((line) => {
    // The project is worth what has been paid for it at every construction stage. At purchase,
    // cost less the new loan is exactly the down payment, keeping net worth neutral. Each later
    // principal payment then moves value from cash into project equity instead of disappearing
    // from the balance sheet before the line opens.
    netWorth += line.buildCost - line.loanAmountLeft;
  });
  return (
    netWorth +
    (game
      ? expansionNetWorth(game, currentMinute) +
        (game.multiplayer?.territorial?.claims.reduce(
          (sum, receipt) => sum + receipt.price,
          0,
        ) ?? 0) +
        (game.regionalConnections?.reduce(
          (sum, receipt) => sum + receipt.price,
          0,
        ) ?? 0)
      : 0)
  );
}
