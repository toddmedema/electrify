import { expectReadableText } from "./contrast";
import { expect, Locator, test } from "./fixtures";

async function expectHomeLinks(navigation: Locator) {
  const links = navigation.getByRole("link");
  const paths = [
    "power-grid-simulator",
    "scenarios",
    "classroom",
    "data-centers",
    "energy-simulators",
    "about",
    "privacy",
  ];
  await expect(links).toHaveCount(paths.length);
  const rows = new Set<number>();
  await navigation.evaluate(() => document.fonts.ready);
  for (const path of paths) {
    const link = navigation.locator(`a[href="/${path}.html"]`);
    await expect(link).toBeVisible();
    await expect(link).toHaveCSS("text-decoration-line", "underline");
    const bounds = (await link.boundingBox())!;
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    rows.add(Math.round(bounds.y));
    await expectReadableText(link, 4.5);
  }
  expect(rows.size).toBeLessThanOrEqual(2);
}

test("reduced motion keeps the home decoration still and actions usable", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("#appStartup")).toHaveCount(0);
  const trace = page.locator("#menuCard .homeEnergyTrace");
  await expect(trace).toBeVisible();
  await expect(trace).toHaveAttribute("aria-hidden", "true");
  expect(
    await trace.evaluate(
      (element) => element.getAnimations({ subtree: true }).length,
    ),
  ).toBe(0);
  await expect(page.locator(".homeEnergyPulse")).toHaveCSS("opacity", "0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeEnabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`home keeps discovery links and readable actions after mounting in ${theme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    const authRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/__/auth/iframe"))
        authRequests.push(request.url());
    });
    await page.goto("/");
    await expect(page.locator("#appStartup")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Play", exact: true }),
    ).toBeVisible();
    const explore = page.getByRole("navigation", { name: "Explore Electrify" });
    await expectHomeLinks(explore);
    expect(
      await page
        .locator("#menuCard")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(
      await page
        .locator("#logo img")
        .evaluate((element: HTMLImageElement) => element.naturalWidth),
    ).toBeGreaterThan(0);
    expect(authRequests).toEqual([]);
    const controls = page.locator(
      "#centeredMenu button, #menuCard .homeExplore a",
    );
    expect(await controls.count()).toBeGreaterThanOrEqual(10);
    const paletteFloor = theme === "light" ? 3.5 : 4.5;
    const hasHover = await page.evaluate(
      () => matchMedia("(hover: hover)").matches,
    );
    // Check the rendered font as well as the color pair, including the filled selection.
    for (const control of await controls.all()) {
      await expectReadableText(control, paletteFloor);
    }
    for (const control of await controls.all()) {
      await control.focus();
      await expect(control).toBeFocused();
      await expectReadableText(control, paletteFloor);
      if (hasHover) {
        await control.hover();
        await expectReadableText(control, paletteFloor);
      }
    }
    // Tab from the preceding link so coarse-pointer projects use keyboard focus styling.
    await explore
      .getByRole("link", { name: "Compare simulators" })
      .press("Tab");
    const about = explore.getByRole("link", { name: "About", exact: true });
    await expect(about).toBeFocused();
    await expect(about).toHaveCSS("background-color", "rgb(28, 35, 44)");
    await expect(about).toHaveCSS("outline-color", "rgb(255, 249, 235)");
    await expect(about).toHaveCSS("outline-style", "solid");
    await expect(about).toHaveCSS("outline-width", "2px");
    await expect(about).toHaveCSS("outline-offset", "2px");
    await expectReadableText(about, paletteFloor);
    await explore.getByRole("link", { name: "Classroom" }).click();
    await expect(page).toHaveURL(/classroom\.html$/);
  });
}

test.describe("homepage without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  for (const theme of ["light", "dark"] as const) {
    test(`the homepage links to guides in ${theme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("html")).toHaveCSS(
        "background-color",
        theme === "dark" ? "rgb(11, 16, 22)" : "rgb(255, 255, 255)",
      );
      const explore = page.getByRole("navigation", {
        name: "Explore Electrify",
      });
      await expectHomeLinks(explore);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
      await explore
        .getByRole("link", { name: "How to play", exact: true })
        .click();
      await expect(page).toHaveURL(/\/power-grid-simulator\.html$/);
      await expect(page.getByRole("main")).toBeVisible();
    });
  }
});
