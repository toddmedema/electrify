import cloneDeep from "lodash.clonedeep";
import { emptyTransmissionState } from "../data/AdjacentMarkets";
import { type LiveTickReceipt } from "../LiveTick";
import { GameType, ScenarioType, TickPresentFutureType } from "../Types";

/** Construction and accounting write the loans and assets, while receipts only change
 * through acquisition commands. Retain the ledger identity for dispatch's dated indexes. */
export function copyUtilityExpansionForDispatch(
  expansion: GameType["utilityExpansion"],
) {
  return (
    expansion && {
      ...expansion,
      networkAssets: expansion.networkAssets.map((asset) => ({ ...asset })),
      loans: expansion.loans.map((loan) => ({ ...loan })),
    }
  );
}

export function copyTransmissionForForecast(
  transmission = emptyTransmissionState(),
) {
  const { acceptedAgreements, ...mutable } = transmission;
  const copy = cloneDeep(mutable);
  return acceptedAgreements === undefined
    ? copy
    : { ...copy, acceptedAgreements };
}

export type CompletedMonthObserver = (
  timeline: readonly TickPresentFutureType[],
) => void;

export type TickOptions = {
  companyName?: (seatId: string) => string;
  live?: LiveTickReceipt;
  verdictScenario?: ScenarioType;
};
