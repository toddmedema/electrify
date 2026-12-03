import { expect, test, type Page } from "./fixtures";

export const sharedClock = (page: Page) =>
  page.locator(".multiplayerSpeedToggles:visible").last();

/** Wait for a catch-up hold to clear and acknowledge an explicit resync prompt. */
export async function settleSharedClock(pages: Page[], timeout = 30000) {
  let resumed = 0;
  const blockedClocks = async () => {
    const titles = await Promise.all(
      pages.map(async (page) => {
        const clock = sharedClock(page);
        const selected = clock.getByRole("button", {
          name: /^(slow|normal|fast|ultra) speed$/,
          pressed: true,
        });
        // A pause cannot acknowledge readiness and can overwrite a speed still
        // in flight. Only confirm a running speed already shown by the clock.
        const resume =
          (await clock.getAttribute("data-resume")) === "true" &&
          (await selected.count()) === 1;
        if (resume) {
          await selected.click();
          resumed++;
        }
        const title = (await clock.getAttribute("title")) ?? "";
        return resume
          ? title || "Select a speed to resume"
          : /catch up|Synchronizing/.test(title)
            ? title
            : "";
      }),
    );
    return titles.filter(Boolean);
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
