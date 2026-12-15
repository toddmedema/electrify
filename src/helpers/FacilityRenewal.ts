import { facilityBookValue } from "./Financials";
import type {
  FacilityOperatingType,
  GameType,
  RenewFacilityAction,
} from "../Types";
import { currentCash } from "./GameSelectors";
import { retrofitCost } from "./Retrofit";

/** Only the paid work can reverse prior depreciation. Keep construction costs intact. */
export function renewalTerms(
  facility: FacilityOperatingType,
  minute: number,
  cost: number,
) {
  const depreciation = Math.max(
    0,
    facility.buildCost - facilityBookValue(facility, minute),
  );
  return {
    renewal: { minute, retainedDepreciation: Math.max(0, depreciation - cost) },
    valueGain:
      Math.min(depreciation, cost) * (facility.cashBackMultiplier ?? 1),
  };
}

/** Re-price at the point of purchase, including commands arriving late in co-op. */
export function reviewedRenewal(game: GameType, payload: unknown) {
  const request = payload as Partial<RenewFacilityAction> | null;
  if (!request || !Number.isSafeInteger(request.facilityId)) return;
  const facility = game.facilities.find((f) => f.id === request.facilityId);
  if (!facility) return;
  const cost = retrofitCost(facility, game);
  if (
    cost === undefined ||
    cost !== request.quotedCost ||
    currentCash(game) < cost
  )
    return;
  return { facility, cost };
}
