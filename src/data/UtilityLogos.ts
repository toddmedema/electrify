import { isUtilityLogo, type UtilityLogoId } from "./UtilityLogoCatalog";
export {
  UTILITY_LOGOS,
  isUtilityLogo,
  utilityLogoName,
  validUtilityLogoRoster,
  type UtilityLogoId,
} from "./UtilityLogoCatalog";

export type UtilityLogoClaims = Readonly<Record<string, UtilityLogoId>>;

// The save upgrade accepts these former choices without putting them back in the picker.
const retiredUtilityLogos = new Set([
  "reservoir-spillway",
  "hookwater",
  "dawnshore",
  "beaconfell",
  "cell-stack",
  "stonestep",
  "switch-contacts",
  "transformer-coil",
]);

export const isRetiredUtilityLogo = (value: unknown): boolean =>
  typeof value === "string" && retiredUtilityLogos.has(value);

export const utilityLogoSrc = (id: UtilityLogoId) =>
  `/images/utility-logos/${id}.svg`;

export function validUtilityLogoClaims(
  value: unknown,
): value is UtilityLogoClaims {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const claims = Object.entries(value);
  return (
    claims.length <= 4 &&
    claims.every(
      ([id, logo]) => /^[a-zA-Z0-9-]{1,64}$/.test(id) && isUtilityLogo(logo),
    ) &&
    new Set(claims.map(([, logo]) => logo)).size === claims.length
  );
}

export const claimedUtilityLogo = (claims: UtilityLogoClaims, id: string) =>
  Object.hasOwn(claims, id) ? claims[id] : undefined;

/** Check a claim against the current owner before replacing any existing choice. */
export function updateUtilityLogoClaim(
  claims: UtilityLogoClaims,
  id: string,
  logo: UtilityLogoId | null,
): UtilityLogoClaims | undefined {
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
