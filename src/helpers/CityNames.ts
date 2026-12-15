import type { CityType } from "../data/Cities";

export function validCityAliases(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((alias) => typeof alias === "string")
  );
}

/** The picker can show alternate names while game locations use their canonical name. */
export function cityPickerName({ name, aliases }: CityType): string {
  if (!validCityAliases(aliases) || !aliases.length) return name;
  return name.replace(/^[^,]+/, (city) => `${city} (${aliases.join(", ")})`);
}
