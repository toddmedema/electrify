import { APP_VERSION } from "../AppVersion";
import manifest from "../data/RunCompatibility.json";

const months = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sept",
  "oct",
  "nov",
  "dec",
];

function versionTime(version: unknown): number {
  if (typeof version !== "string") return NaN;
  const parts = /^(\d{2})([a-z]{3,4})(\d{2})-(\d{2})(\d{2})$/.exec(version);
  if (!parts) return NaN;
  const [, day, month, year, hour, minute] = parts;
  const monthIndex = months.indexOf(month);
  if (monthIndex === -1) return NaN;
  return Date.UTC(
    2000 + Number(year),
    monthIndex,
    Number(day),
    Number(hour),
    Number(minute),
  );
}

/** The web artifact's release marker also names the rules expected for Steam cross-play. */
export async function multiplayerUpdateRequired(steam: boolean) {
  if (APP_VERSION === "dev") return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    // A tab still controlled by a pre-update service worker can have a cached package.json.
    const response = await fetch(
      steam
        ? "https://electrifygame.com/package.json"
        : `/package.json?check=${Date.now()}`,
      {
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: controller.signal,
      },
    );
    if (!response.ok) return false;
    const { version, multiplayerCompatibilityId } = await response.json();
    if (
      typeof multiplayerCompatibilityId === "string" &&
      /^coop-\d+-[a-f0-9]{64}$/.test(multiplayerCompatibilityId)
    )
      return multiplayerCompatibilityId !== manifest.multiplayerCompatibilityId;
    // Older web metadata may only have a build timestamp. Never compare a Steam
    // depot timestamp with a separate web release.
    return !steam && versionTime(version) > versionTime(APP_VERSION);
  } catch {
    // An unavailable release check is not evidence that this build is stale.
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
