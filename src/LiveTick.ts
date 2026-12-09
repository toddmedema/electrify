import type { BlackoutBatch } from "./helpers/BlackoutToast";
import type { MonthEndVerdict } from "./helpers/ObjectiveRules";

/** A receipt belongs to one live Redux action. Replays and detached ticks have no receipt. */
export interface LiveTickReceipt {
  steps?: number;
  notices?: Array<
    | {
        kind: "construction";
        message: string;
        minute: number;
        facilityId: number;
      }
    | { kind: "upgrade"; message: string; facilityId: number }
    | { kind: "blackout"; message: string; minute: number; inBlackout: boolean }
  >;
  verdict?: MonthEndVerdict;
  blackouts?: BlackoutBatch;
}
const receipts = new WeakMap<object, LiveTickReceipt>();

export function captureLiveTick<T extends object>(
  action: T,
  receipt: LiveTickReceipt,
): T {
  receipts.set(action, receipt);
  return action;
}

export function takeLiveTickReceipt(
  action: object,
): LiveTickReceipt | undefined {
  const receipt = receipts.get(action);
  receipts.delete(action);
  return receipt;
}
