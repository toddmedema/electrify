import { errors, expect, test, type Page } from "./fixtures";

export const sharedClock = (page: Page) =>
  page.locator(".multiplayerSpeedToggles:visible").last();

/** Observe each seat's effective speed and confirm its current choice once per readiness prompt. */
export function observeRunningClocks(pages: Page[]) {
  const confirmations = new Map<Page, string>();
  return () =>
    Promise.all(
      pages.map(async (page) => {
        const clock = sharedClock(page);
        const state = await clock.evaluateAll(([group]) => {
          if (!group) return null;
          const button = group.querySelector<HTMLButtonElement>(
            'button[aria-pressed="true"]:enabled',
          );
          const title = group.getAttribute("title") ?? "";
          return {
            speed: group.getAttribute("data-active-speed"),
            title,
            resume: group.getAttribute("data-resume") === "true",
            choice: button?.getAttribute("aria-label"),
            blocked:
              !!document
                .querySelector("#multiplayer-interruption-title")
                ?.getClientRects().length ||
              /disconnected|catch up/i.test(title),
          };
        });
        if (!state) {
          confirmations.delete(page);
          return "Waiting for the shared clock";
        }
        const { speed, title, resume, choice, blocked } = state;
        if (!resume || blocked) confirmations.delete(page);
        if (blocked) return title;
        if (!resume) return speed;
        if (
          choice &&
          /^(slow|normal|fast|ultra) speed$/.test(choice) &&
          confirmations.get(page) !== choice
        ) {
          // Recheck readiness and selection on the actionable button if a replica changes
          // between observation and input. A disconnected seat must wait for a real baseline.
          const prompt = clock.and(
            page.locator(
              'body:not(:has(#multiplayer-interruption-title:visible)) [data-resume="true"]:not([title*="disconnected" i]):not([title*="catch up" i])',
            ),
          );
          const selected = prompt.getByRole("button", {
            name: choice,
            exact: true,
            pressed: true,
            disabled: false,
          });
          try {
            await selected.click({ timeout: 500 });
            confirmations.set(page, choice);
            test.info().annotations.push({
              type: "shared-clock-resume",
              description: choice,
            });
          } catch (error) {
            if (!(error instanceof errors.TimeoutError)) throw error;
          }
        }
        return title;
      }),
    );
}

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
