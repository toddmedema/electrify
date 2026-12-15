import type { GameType, RenewFacilityAction } from "../Types";
import { currentTick } from "./GameSelectors";
import { retrofitCost } from "./Retrofit";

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
    !((currentTick(game)?.cash ?? -1) >= cost)
  )
    return;
  return { facility, cost };
}
