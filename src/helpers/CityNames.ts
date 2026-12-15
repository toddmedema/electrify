import type { CityType } from "../data/Cities";

/** The picker can show alternate names while game locations use their canonical name. */
export function cityPickerName({ name, aliases }: CityType): string {
  if (!aliases?.length) return name;
  return name.replace(/^[^,]+/, (city) => `${city} (${aliases.join(", ")})`);
}
