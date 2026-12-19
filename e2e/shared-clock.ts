import { expect, test, type Page } from "./fixtures";

export const sharedClock = (page: Page) =>
  page.locator(".multiplayerSpeedToggles:visible").last();

/** Observe each seat's effective speed and acknowledge a live recovery prompt. */
export function observeRunningClocks(pages: Page[]) {
  return () =>
    Promise.all(
      pages.map(async (page) => {
        const state = await sharedClock(page).evaluateAll(([clock]) => {
          if (!clock) return { speed: "Waiting for the shared clock" };
          const description = clock.getAttribute("data-themed-tooltip") ?? "";
          const resume = clock.getAttribute("data-resume") === "true";
          const blocked =
            !!document
              .querySelector("#multiplayer-interruption-title")
              ?.getClientRects().length ||
            /catch up/i.test(description) ||
            (resume &&
              !document.querySelector('[data-multiplayer-connected="true"]'));
          if (blocked) return { speed: description };
          if (!resume)
            return { speed: clock.getAttribute("data-active-speed") };
          const selected = clock.querySelectorAll<HTMLButtonElement>(
            'button[aria-pressed="true"][aria-label$=" speed"]:enabled',
          );
          // The same selected speed can require consent after several successive
          // baselines. Read the current prompt and act in the same browser task.
          if (selected.length === 1) {
            selected[0].click();
            return {
              speed: description,
              confirmed: selected[0].getAttribute("aria-label"),
            };
          }
          return { speed: description || "Select a speed to resume" };
        });
        if (state.confirmed)
          test.info().annotations.push({
            type: "shared-clock-resume",
            description: state.confirmed,
          });
        return state.speed;
      }),
    );
}

export async function settleSharedClock(
  pages: Page[],
  speed: string,
  timeout = 30000,
) {
  await expect
    .poll(observeRunningClocks(pages), {
      message: `all players show effective ${speed} after synchronization`,
      timeout,
    })
    .toEqual(pages.map(() => speed));
}
