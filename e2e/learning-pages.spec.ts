import { readFile } from "node:fs/promises";
import { expectReadableText } from "./contrast";
import { expect, test } from "./fixtures";

const pages = [
  "/power-grid-simulator.html",
  "/classroom.html",
  "/energy-simulators.html",
  "/data-centers.html",
];

test.describe("learning pages without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  for (const theme of ["light", "dark"] as const) {
    for (const pathname of pages) {
      const tag =
        pathname === "/data-centers.html" && theme === "dark"
          ? " @minimum-phone"
          : "";
      test(`${pathname} remains readable and navigable in ${theme} mode${tag}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: theme });
        const response = await page.goto(pathname);
        expect(response?.status()).toBe(200);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.getByRole("main")).toBeVisible();
        if (pathname !== "/data-centers.html")
          await expect(
            page.getByRole("main").locator("a[href='/scenarios.html']"),
          ).toBeVisible();
        const primary = page.locator(".hero .button--primary");
        await expect(primary).toBeVisible();
        if (pathname === "/data-centers.html")
          await expect(primary).toHaveAttribute("href", "/?dataCenters=1");
        else await expect(page.locator(".topnav a[href='/']")).toBeVisible();
        if (pathname === "/data-centers.html") {
          for (const row of await page
            .getByRole("table")
            .locator("tbody tr")
            .all()) {
            const cells = row.getByRole("cell");
            await expect(cells).toHaveCount(2);
            const baseline = (await cells.nth(0).boundingBox())!;
            const campus = (await cells.nth(1).boundingBox())!;
            // Phones read each row as one "before → after (change)" line without
            // repeating the column names; wide screens keep the two columns.
            const narrow = page.viewportSize()!.width <= 768;
            const shown = (selector: string) =>
              row.locator(`${selector}:visible`);
            await expect(shown(".comparison-table__label")).toHaveCount(0);
            await expect(shown(".comparison-table__arrow")).toHaveCount(
              narrow ? 1 : 0,
            );
            await expect(shown(".comparison-table__change")).toHaveCount(
              narrow ? 1 : 0,
            );
            if (narrow) {
              await expect(
                cells.nth(1).locator(".comparison-table__arrow"),
              ).toBeVisible();
              await expect(cells.nth(1)).toContainText(/\([−+]\d+%\)/);
              // A long value may wrap, but "after" never precedes "before".
              expect(campus.y).toBeGreaterThanOrEqual(baseline.y - 1);
              if (campus.y < baseline.y + baseline.height / 2)
                expect(baseline.x + baseline.width).toBeLessThanOrEqual(
                  campus.x + 1,
                );
            } else {
              expect(
                Math.abs(baseline.y - campus.y),
                "both comparison values stay on the same row",
              ).toBeLessThanOrEqual(1);
              expect(baseline.x + baseline.width).toBeLessThanOrEqual(
                campus.x + 1,
              );
            }
          }
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
        for (const panel of await page.locator(".panel").all()) {
          expect(
            await panel.evaluate(
              (element) => element.scrollWidth - element.clientWidth,
            ),
          ).toBeLessThanOrEqual(1);
        }
        for (const image of await page.locator("main img:visible").all()) {
          await image.scrollIntoViewIfNeeded();
          await expect(image).toBeVisible();
          await expect
            .poll(() =>
              image.evaluate(
                (element: HTMLImageElement) => element.naturalWidth,
              ),
            )
            .toBeGreaterThan(0);
        }

        if (pathname === "/power-grid-simulator.html") {
          const guide = page.getByRole("main").getByRole("link", {
            name: "classroom guide",
            exact: true,
          });
          const footerLink = page
            .getByRole("contentinfo")
            .locator('a[href="/energy-simulators.html"]');
          await expect(footerLink).toHaveCount(1);
          const typography = (element: Element) => {
            const { fontSize, fontWeight } = getComputedStyle(element);
            return { size: parseFloat(fontSize), weight: fontWeight };
          };
          const bodyType = await guide.locator("..").evaluate(typography);
          expect(await guide.evaluate(typography)).toEqual(bodyType);
          const footerType = await footerLink.evaluate(typography);
          expect(footerType.size).toBeLessThan(bodyType.size);
          expect(footerType.weight).toBe(bodyType.weight);
          for (const link of [guide, footerLink]) {
            await expect(link).toHaveCSS("text-decoration-line", "underline");
            await expectReadableText(link);
          }
        }

        // A reader must be able to get to these resources without running the game.
        await page.locator(".topnav a[href='/about.html']").click();
        await expect(page).toHaveURL(/\/about\.html$/);
        for (const linkedPage of pages.slice(0, 3)) {
          await expect(
            page.getByRole("main").locator(`a[href='${linkedPage}']`),
          ).toBeVisible();
        }
      });
    }
  }

  test("both game guides lead to a downloadable classroom worksheet", async ({
    page,
  }) => {
    for (const pathname of ["/power-grid-simulator.html", "/scenarios.html"]) {
      await page.goto(pathname);
      await page
        .getByRole("main")
        .getByRole("link", { name: "classroom guide", exact: true })
        .click();
      await expect(page).toHaveURL(/\/classroom\.html$/);
    }

    const download = page.waitForEvent("download");
    await page
      .locator(".hero")
      .getByRole("link", { name: "Download worksheet (PDF)" })
      .click();
    const worksheet = await download;
    expect(worksheet.suggestedFilename()).toBe(
      "electrify-student-worksheet.pdf",
    );
    const contents = await readFile(await worksheet.path());
    expect(contents.subarray(0, 5).toString()).toBe("%PDF-");
  });

  test("the classroom worksheet prints with answer space and without teacher notes", async ({
    page,
  }) => {
    await page.goto("/classroom.html");
    const worksheet = page.locator(".student-worksheet");
    await expect(worksheet).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(worksheet).toBeVisible();
    await expect(page.locator(".hero")).toBeHidden();
    await expect(page.locator(".topbar")).toBeHidden();
    await expect(page.locator(".site-footer")).toBeHidden();
    await expect(page.locator(".page-breadcrumb")).toBeHidden();
    await expect(worksheet.getByText("Download worksheet (PDF)")).toBeHidden();
    for (const section of await page
      .locator(".comparison-content > :not(.student-worksheet)")
      .all()) {
      await expect(section).toBeHidden();
    }
    const answers = worksheet.locator(".worksheet-answer");
    expect(await answers.count()).toBeGreaterThan(0);
    for (const answer of await answers.all()) {
      await expect(answer).toBeVisible();
      expect((await answer.boundingBox())!.height).toBeGreaterThanOrEqual(60);
    }
  });
});

test("the classroom guide leads to the first tutorial chapter @phone @minimum-phone", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("audioEnabled", "false"));
  await page.goto("/classroom.html");
  const guide = page.getByRole("region", { name: "Before class" });
  await expect(guide.getByText("Tutorial", { exact: true })).toBeVisible();
  const setup = await guide.innerText();
  expect.soft(setup).toMatch(/each pair.*fresh browser profile.*Chapter 1/i);
  expect.soft(setup).toMatch(/Resume tutorial.*saved checkpoint/i);

  const generators = await page
    .locator('h3:has-text("Chapter 2") + p')
    .innerText();
  expect.soft(generators).toMatch(/Natural Gas Peaker.*then.*Solar.*compare/i);
  expect.soft(generators).toMatch(/cost or build time.*each/i);

  const storage = await page
    .locator('h3:has-text("Chapter 3") + p')
    .innerText();
  expect.soft(storage).toMatch(/Pumped Hydro.*charg.*coal/i);
  expect.soft(storage).toMatch(/reset.*build a battery.*peak/i);

  await guide.getByRole("link", { name: "Electrify", exact: true }).click();
  await page.getByRole("button", { name: "Tutorial", exact: true }).click();
  await expect(page.locator(".tutorialHud")).toContainText(
    "Chapter 1: Electricity",
  );
});

test("the player page opens the playable game", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("audioEnabled", "false"));
  // Following the game link must work even while third-party analytics is still loading.
  await page.route("https://www.googletagmanager.com/**", async () => {
    await page.waitForEvent("close");
  });
  await page.goto("/power-grid-simulator.html", {
    waitUntil: "domcontentloaded",
  });
  await page.locator(".hero .button--primary").click();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
});
