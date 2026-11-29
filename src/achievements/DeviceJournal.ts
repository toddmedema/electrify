import { emptyRecord, validRecord } from "./Progress";
import type { AchievementRecord } from "./Progress";

export interface DeviceJournal {
  version: 1;
  tutorialHistoryImported?: true;
  guest: AchievementRecord;
  accounts: Record<string, AchievementRecord>;
}

export function emptyDeviceJournal(): DeviceJournal {
  return { version: 1, guest: emptyRecord(), accounts: {} };
}

export function readDeviceJournal(raw: string | null): DeviceJournal {
  if (!raw) return emptyDeviceJournal();
  if (raw.length > 2_000_000) throw new Error("Achievement journal too large");
  const value = JSON.parse(raw) as DeviceJournal;
  if (
    !value ||
    value.version !== 1 ||
    !validRecord(value.guest) ||
    !value.accounts ||
    typeof value.accounts !== "object" ||
    Array.isArray(value.accounts) ||
    Object.keys(value.accounts).length > 1000 ||
    !Object.entries(value.accounts).every(
      ([uid, record]) =>
        uid.length > 0 && uid.length <= 200 && validRecord(record),
    )
  )
    throw new Error("Invalid achievement journal");
  return value;
}
