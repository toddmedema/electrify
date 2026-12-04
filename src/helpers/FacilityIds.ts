import type { GameType } from "../Types";

/** Reserve IDs from retained construction links even after their facilities are sold. */
export function nextFacilityId({
  facilities,
  eventLog,
}: Pick<GameType, "facilities" | "eventLog">): number {
  let largest = facilities.reduce(
    (max, facility) => Math.max(max, facility.id),
    0,
  );
  for (const event of eventLog) {
    const target = event?.actionTarget;
    if (
      event?.kind === "CONSTRUCTION" &&
      target?.card === "FACILITIES" &&
      target.facilityId !== undefined &&
      Number.isSafeInteger(target.facilityId)
    ) {
      largest = Math.max(largest, target.facilityId);
    }
  }
  return largest + 1;
}
