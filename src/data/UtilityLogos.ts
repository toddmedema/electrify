import {
  UTILITY_COLORS,
  isUtilityColor,
  type UtilityColor,
  isUtilityLogo,
  type UtilityLogoId,
} from "./UtilityLogoCatalog";
export {
  UTILITY_COLORS,
  isUtilityColor,
  type UtilityColor,
  UTILITY_LOGOS,
  isUtilityLogo,
  isRetiredUtilityLogo,
  utilityLogoName,
  validUtilityLogoRoster,
  validStoredUtilityLogoRoster,
  type UtilityLogoId,
} from "./UtilityLogoCatalog";

export type UtilityLogoClaims = Readonly<Record<string, UtilityLogoId>>;

export const utilityLogoSrc = (id: UtilityLogoId) =>
  `/images/utility-logos/${id}.svg`;

export type UtilityColors = Readonly<Record<string, UtilityColor>>;
export function validUtilityLogoClaims(
  value: unknown,
): value is UtilityLogoClaims {
  return validClaims(value, isUtilityLogo);
}
export function validUtilityColors(value: unknown): value is UtilityColors {
  return validClaims(value, isUtilityColor);
}
function validClaims(value: unknown, valid: (choice: unknown) => boolean) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const claims = Object.entries(value);
  return (
    claims.length <= 4 &&
    claims.every(
      ([id, logo]) => /^[a-zA-Z0-9-]{1,64}$/.test(id) && valid(logo),
    ) &&
    new Set(claims.map(([, logo]) => logo)).size === claims.length
  );
}

export const claimedUtilityLogo = (claims: UtilityLogoClaims, id: string) =>
  Object.hasOwn(claims, id) ? claims[id] : undefined;

/** Check a claim against the current owner before replacing any existing choice. */
export function updateUtilityLogoClaim<T extends UtilityLogoId | UtilityColor>(
  claims: Readonly<Record<string, T>>,
  id: string,
  logo: T | null,
): Readonly<Record<string, T>> | undefined {
  if (
    logo &&
    Object.entries(claims).some(
      ([seat, value]) => seat !== id && value === logo,
    )
  )
    return undefined;
  const next = Object.entries(claims).filter(([seat]) => seat !== id);
  if (logo) next.push([id, logo]);
  return Object.fromEntries(next);
}

// Reserve explicit picks first, then fill automatic seats in roster order.
export function assignUtilityColors(
  seats: readonly { id: string; utilityColor?: UtilityColor }[],
  claims?: UtilityColors,
): UtilityColors {
  const picks = seats.map(({ id, utilityColor }) =>
    claims && Object.hasOwn(claims, id) ? claims[id] : utilityColor,
  );
  const free = UTILITY_COLORS.filter((color) => !picks.includes(color));
  return Object.fromEntries(
    seats.map(({ id }, i) => [id, picks[i] ?? free.shift()!]),
  );
}
