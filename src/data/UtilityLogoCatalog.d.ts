import names from "./UtilityLogoNames.json";

export type UtilityLogoId = keyof typeof names;
export const UTILITY_LOGOS: readonly { id: UtilityLogoId; name: string }[];
export function utilityLogoName(id: UtilityLogoId): string;
export function isUtilityLogo(value: unknown): value is UtilityLogoId;
export function validUtilityLogoRoster(
  seats: readonly { utilityLogo?: unknown }[],
): boolean;
