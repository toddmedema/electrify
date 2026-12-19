import { expect, type Page, test } from "./fixtures";

const slate = "#101923";
const slateRGB = "rgb(16, 25, 35)";

async function expectSlate(page: Page) {
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await expect(page.locator("html")).toHaveCSS("background-color", slateRGB);
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute(
    "content",
    "dark",
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    slate,
  );
}

test("installed shell starts in the same slate as the app", async ({
  page,
  request,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const manifestUrl = await page
    .locator('link[rel="manifest"]')
    .evaluate((link) => (link as HTMLLinkElement).href);
  expect(new URL(manifestUrl).origin).toBe(new URL(page.url()).origin);
  const response = await request.get(manifestUrl, { maxRedirects: 0 });
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  expect(manifest.theme_color).toBe(slate);
  expect(manifest.background_color).toBe(slate);
  expect(manifest.display).toBe("standalone");
  expect(manifest.id).toBe("/");
});

for (const saved of ["light", "blocked"] as const) {
  test(`first paint stays slate with ${saved} theme storage @phone @minimum-phone`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript((value) => {
      if (value === "blocked") {
        Object.defineProperty(window, "localStorage", {
          get() {
            throw new DOMException("Storage blocked", "SecurityError");
          },
        });
      } else localStorage.setItem("theme", value);
    }, saved);
    // Verify the actual launch HTML before React or its stylesheet can repaint it.
    await page.route("**/*", (route) =>
      route.request().resourceType() === "document"
        ? route.continue()
        : route.abort(),
    );
    await page.goto("/");
    await expect(page.locator("#root > .app-loading")).toHaveCount(1);
    await expectSlate(page);
  });
}

test("system appearance does not change the game UI or hide Reduce motion @phone @minimum-phone", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("theme", "light"));
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expectSlate(page);
  await expect(
    page.getByRole("switch", { name: "Reduce motion" }),
  ).toBeVisible();
  await expect(page.getByText("Appearance", { exact: true })).toHaveCount(0);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expectSlate(page);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await expectSlate(page);
});
