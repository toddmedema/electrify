/** Structure versions are independent of app releases and simulation compatibility. */
export const SAVE_SCHEMA_VERSION = 49;

export function isFutureSave(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const version = (raw as { schemaVersion?: unknown }).schemaVersion;
  return (
    typeof version === "number" &&
    Number.isInteger(version) &&
    version >= 0 &&
    version > SAVE_SCHEMA_VERSION
  );
}

/** Recognise an older, structurally well-formed version independently of corrupt metadata. */
export function isOlderSave(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const version = (raw as { schemaVersion?: unknown }).schemaVersion;
  return (
    typeof version === "number" &&
    Number.isInteger(version) &&
    version >= 0 &&
    version < SAVE_SCHEMA_VERSION
  );
}
