import {
  UTILITY_LOGOS,
  isUtilityLogo,
  utilityLogoName,
  type UtilityLogoId,
} from "../data/UtilityLogos";
import type { Seat } from "../multiplayer/Types";

import { RANDOM_STREAM, newSeed, randomAt } from "./Math";

/** Non-economic seeded assignment, stable across saves and independent of other random draws. */
export function shuffledUtilityLogos(seed: number): UtilityLogoId[] {
  const logos = UTILITY_LOGOS.map(({ id }) => id);
  for (let i = logos.length - 1; i > 0; i--) {
    const position = Math.floor(
      randomAt(seed, RANDOM_STREAM.utilityLogos, i) * (i + 1),
    );
    [logos[i], logos[position]] = [logos[position], logos[i]];
  }
  return logos;
}

export const randomUtilityLogo = () => shuffledUtilityLogos(newSeed())[0];

export function assignUtilityLogos(
  seed: number,
  seats: readonly { id: string; utilityLogo?: UtilityLogoId }[],
): Record<string, UtilityLogoId> {
  const claimed = new Set(seats.map(({ utilityLogo }) => utilityLogo));
  const unclaimed = shuffledUtilityLogos(seed).filter((id) => !claimed.has(id));
  return Object.fromEntries(
    seats.map(({ id, utilityLogo }) => [id, utilityLogo ?? unclaimed.shift()!]),
  );
}

export function utilitySeatsWithLogos(
  seats: readonly Seat[],
  seed: number,
): (Seat & { utilityLogo: UtilityLogoId })[] {
  const logos = assignUtilityLogos(
    seed,
    seats.map(({ id, utilityLogo }) => ({
      id,
      utilityLogo: isUtilityLogo(utilityLogo) ? utilityLogo : undefined,
    })),
  );
  return seats.map((seat) => ({ ...seat, utilityLogo: logos[seat.id] }));
}

export function companyDisplayName(seat: Seat): string {
  return isUtilityLogo(seat.utilityLogo)
    ? utilityLogoName(seat.utilityLogo)
    : seat.name;
}

/** A match uses the company name attached to each resolved mark, including Random. */
export function brandedUtilitySeats(
  seats: readonly Seat[],
  seed: number,
): Seat[] {
  return utilitySeatsWithLogos(seats, seed).map((seat) => ({
    ...seat,
    name: companyDisplayName(seat),
  }));
}
