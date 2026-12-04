import type { Page } from "./fixtures";

export async function stubSteamReleaseMarker(page: Page) {
  await page.route("https://electrifygame.com/package.json", (route) =>
    route.fulfill({
      status: 404,
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
}
