import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

test.use({
  serviceWorkers: "block",
  contextOptions: { reducedMotion: "reduce" },
});

async function onCard(page: Page, name: string, address: string) {
  await expect(
    page
      .locator("main:not([inert])")
      .getByRole("heading", { name, exact: true }),
  ).toBeVisible();
  await expect(page.locator("main[inert]")).toHaveCount(0);
  await expect(page).toHaveURL(address);
}

test("Back, Forward, Escape and the header retrace ordinary cards at the same address", async ({
  page,
}) => {
  await page.addInitScript(() => {
    history.replaceState({ ...history.state, previousOwner: "present" }, "");
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await onCard(page, "Choose a game", "/#");
  await page.getByRole("button", { name: "View Custom Game details" }).click();
  await onCard(page, "Custom setup", "/#");
  await page.reload();
  await onCard(page, "Custom setup", "/#");
  await page.goBack();
  await onCard(page, "Choose a game", "/#");
  await page.goForward();
  await onCard(page, "Custom setup", "/#");
  await page.keyboard.press("Escape");
  await onCard(page, "Choose a game", "/#");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL("/");
  await page.goForward();
  await onCard(page, "Choose a game", "/#");
  expect(await page.evaluate(() => history.state.previousOwner)).toBe(
    "present",
  );
});

test("a shared scenario keeps its catalog, public address and external referrer", async ({
  page,
  baseURL,
}) => {
  const referrer = "https://referrer.example/";
  const url = "/?via=catalog&scenario=111";
  await page.route(referrer, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<a href="' + new URL(url, baseURL).href + '">Open scenario</a>',
    }),
  );
  await page.goto(referrer);
  await page.getByRole("link", { name: "Open scenario" }).click();
  await onCard(page, "Wildfire Emergency", url);
  await page.keyboard.press("Escape");
  await onCard(page, "Choose a game", "/?via=catalog");
  await page.goForward();
  await onCard(page, "Wildfire Emergency", url);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await onCard(page, "Choose a game", "/?via=catalog");
  await page.goBack();
  await expect(page).toHaveURL(referrer);
  await page.goForward();
  await onCard(page, "Choose a game", "/?via=catalog");
  await page.goForward();
  await onCard(page, "Wildfire Emergency", url);
});

test("manual links retrace their source entry and the header leaves the whole visit", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Manual", exact: true }).click();
  const source = page.locator("#manual-how-to-play-header");
  const target = page.locator("#manual-blackouts-header");
  await source.click();
  await page
    .locator("#manual-how-to-play-content")
    .getByRole("link", { name: "blackouts", exact: true })
    .click();
  await expect(target).toBeFocused();
  await page.reload();
  await expect(target).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(source).toBeFocused();
  await page.goForward();
  await expect(target).toBeFocused();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL("/");
  await expect(page.locator("main[inert]")).toHaveCount(0);
  await page.goForward();
  await expect(source).toBeFocused();
});

test("workspace history keeps the live map mounted while changing tools", async ({
  page,
}) => {
  await page.goto("/?scenario=116");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  const map = page.locator(".gameMapStage");
  await expect(map).toBeVisible();
  const original = await map.elementHandle();
  const dock = page.locator("#navfooter");
  await dock.getByRole("button", { name: "Insights", exact: true }).click();
  const panel = page.getByRole("region", { name: "Insights", exact: true });
  await expect(panel).toBeVisible();
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await page.goForward();
  await expect(panel).toBeVisible();
  expect(
    await map.evaluate((current, first) => current === first, original),
  ).toBe(true);
});

test("the data-center guide remains one browser step behind setup", async ({
  page,
}) => {
  await page.goto("/data-centers.html");
  await page
    .locator(".topnav")
    .getByRole("link", { name: "Open simulator" })
    .click();
  const url = "/?dataCenters=1";
  await expect(page).toHaveURL(url);
  await expect(
    page.getByRole("button", { name: "Back", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL("/data-centers.html");
  await page.goForward();
  await expect(page).toHaveURL(url);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL("/data-centers.html");
});
