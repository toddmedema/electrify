import { expect, test, type Page } from "./fixtures";

export const sharedClock = (page: Page) =>
  page.locator(".multiplayerSpeedToggles:visible").last();

/** Confirm the current running speed only while the clock is asking for it. */
export function acknowledgeSharedClockRecovery(page: Page) {
  return sharedClock(page).evaluate((clock) => {
    const title = clock.getAttribute("title") ?? "";
    const resume = clock.getAttribute("data-resume") === "true";
    let resumed = false;
    if (resume) {
      // Read and confirm in the same browser task so a late clock update cannot
      // turn this acknowledgment into a new speed selection.
      const selected = clock.querySelectorAll<HTMLButtonElement>(
        'button[aria-pressed="true"][aria-label$=" speed"]:enabled',
      );
      if (selected.length === 1) {
        selected[0].click();
        resumed = true;
      }
    }
    const blocker = resume
      ? title || "Select a speed to resume"
      : /catch up|Synchronizing/.test(title)
        ? title
        : "";
    return { blocker, resumed };
  });
}

/** Wait for a catch-up hold to clear and acknowledge an explicit resync prompt. */
export async function settleSharedClock(pages: Page[], timeout = 30000) {
  let resumed = 0;
  const blockedClocks = async () => {
    const clocks = await Promise.all(pages.map(acknowledgeSharedClockRecovery));
    resumed += clocks.filter((clock) => clock.resumed).length;
    return clocks.map((clock) => clock.blocker).filter(Boolean);
  };
  try {
    await expect
      .poll(blockedClocks, {
        message: "the shared clock settles after a catch-up hold or resync",
        timeout,
      })
      .toEqual([]);
  } finally {
    if (resumed)
      test.info().annotations.push({
        type: "shared-clock-resume",
        description: `${resumed} speed confirmations sent after resynchronization`,
      });
  }
}
