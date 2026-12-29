import { reviewScreenshot } from "./review-screenshot";
import { expect, test } from "./fixtures";
import { openBuild, openFleet, reviewBuildProject } from "./layout";
import path from "node:path";
import { editSavedGame } from "./save-fixture";
import { getHydroAvailability, validHydroClaims } from "../src/data/HydroSites";
import { MINUTES_PER_MONTH } from "../src/helpers/DateTime";

const wideFleet = { x: 0, y: 0, width: 1050, height: 720 };

// Exercise pane width rather than assuming a viewport implies a column count.
// Only one project runs this explicit matrix to avoid duplicating it per project.
for (const colorScheme of ["light"] as const) {
  for (const width of [360, 540, 1024, 1440]) {
    test(`expanded facility alignment at ${width}px in ${colorScheme}`, async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop-chromium");
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme });
      await page.addInitScript(() => window.localStorage.clear());
      await page.goto("/?scenario=108");
      await page
        .getByRole("button", { name: "Start game", exact: true })
        .click();
      const facilities = page.locator(".facilities:visible");
      await openFleet(page);

      // Hydro exercises long captions; gas adds upkeep/start costs; storage has charge/cycles.
      for (const name of ["Hydro", "Natural Gas CC", "Battery"]) {
        const row = facilities.locator(".facilityRow").filter({
          has: page.locator(".facilityName", {
            hasText: new RegExp(`^${name}$`),
          }),
        });
        await row.locator(".facilityDisclosure").click();
        const details = row.locator(".facilityDetails");
        await expect(details).toBeVisible();
        await expect(
          details.getByRole("heading", { name: "Operation" }),
        ).toBeVisible();
        await expect(
          details.getByRole("heading", { name: "Economics" }),
        ).toBeVisible();
        const geometry = await details.evaluate((element) => {
          const groups = Array.from(element.querySelectorAll(".facilityStats"));
          const sections = Array.from(
            element.querySelectorAll(".facilityDetailSection"),
          );
          return {
            sharedColumns: (() => {
              const reference = groups[0]
                .querySelector(".facilityStat")!
                .getBoundingClientRect();
              const gap = parseFloat(getComputedStyle(groups[0]).columnGap);
              return groups.every(
                (group) =>
                  Math.abs(
                    group.getBoundingClientRect().width -
                      groups[0].getBoundingClientRect().width,
                  ) < 1 &&
                  Array.from(
                    group.querySelectorAll(
                      ".facilityStat:not(.facilityWaterOutlook)",
                    ),
                  ).every((cell) => {
                    const bounds = cell.getBoundingClientRect();
                    const column =
                      (bounds.left - reference.left) / (reference.width + gap);
                    return (
                      Math.abs(bounds.width - reference.width) < 1 &&
                      Math.abs(column - Math.round(column)) < 0.01
                    );
                  }),
              );
            })(),
            aligned: groups.every((group) => {
              const cells = Array.from(
                group.querySelectorAll(
                  ".facilityStat:not(.facilityWaterOutlook)",
                ),
              ).map((cell) => cell.getBoundingClientRect());
              const firstRow = cells.filter(
                (cell) => Math.abs(cell.top - cells[0].top) < 1,
              );
              return cells.every(
                (cell, index) =>
                  Math.abs(cell.width - cells[0].width) < 1 &&
                  Math.abs(cell.left - firstRow[index % firstRow.length].left) <
                    1,
              );
            }),
            overflow: Array.from(
              element.querySelectorAll<HTMLElement>(".facilityStat"),
            ).some((stat) => stat.scrollWidth > stat.clientWidth + 1),
            grouped: Array.from(
              element.querySelectorAll(".facilityStat"),
            ).every((stat) => {
              const label = stat.querySelector("dt")!.getBoundingClientRect();
              const value = stat.querySelector("dd")!.getBoundingClientRect();
              return Math.abs(value.top - label.bottom - 4) < 1;
            }),
            sectionGaps: sections.slice(1).map((section, index) => {
              const heading =
                section.firstElementChild!.getBoundingClientRect();
              const previous =
                sections[index].lastElementChild!.getBoundingClientRect();
              return heading.top - previous.bottom;
            }),
            initialGap:
              sections[0].firstElementChild!.getBoundingClientRect().top -
              sections[0].getBoundingClientRect().top,
          };
        });
        expect(
          geometry.sharedColumns,
          "Operation, Water and Economics must use the same column widths and positions",
        ).toBe(true);
        if (name === "Hydro") {
          const water = details.getByRole("region", {
            name: "Water",
            exact: true,
          });
          const outlook = water.locator(".facilityWaterOutlook");
          await expect(outlook).toBeVisible();
          const labelHeights = await water.evaluate((element) => {
            const height = (selector: string) =>
              element.querySelector(selector)?.getBoundingClientRect().height ??
              0;
            return {
              reservoir: height(".facilityStat dt"),
              forecast: height(".facilityWaterOutlook dt"),
            };
          });
          expect(
            Math.abs(labelHeights.forecast - labelHeights.reservoir),
          ).toBeLessThan(2);
          const stats = water.locator(".facilityStats");
          // The water worker can change status copy and scroll anchoring while it settles.
          // Read related rectangles in one frame so they describe the same layout.
          const {
            statsBounds,
            reservoirBounds,
            inflowBounds,
            gap,
            outlookBounds,
          } = await stats.evaluate((element) => {
            const rect = (node: Element) => {
              const { x, y, width, height } = node.getBoundingClientRect();
              return { x, y, width, height };
            };
            const cells = element.querySelectorAll(".facilityStat");
            return {
              statsBounds: rect(element),
              reservoirBounds: rect(cells[0]),
              inflowBounds: rect(cells[1]),
              gap: parseFloat(getComputedStyle(element).columnGap),
              outlookBounds: rect(
                element.querySelector(".facilityWaterOutlook")!,
              ),
            };
          });
          expect(
            outlookBounds.width,
            "the forecast spans two standard cells",
          ).toBeCloseTo(2 * reservoirBounds.width + gap, 0);
          if (statsBounds.width >= 4 * reservoirBounds.width + 3 * gap - 1) {
            expect(outlookBounds.y).toBeCloseTo(reservoirBounds.y, 0);
            expect(
              outlookBounds.x - (inflowBounds.x + inflowBounds.width),
            ).toBeCloseTo(gap, 0);
          } else {
            expect(outlookBounds.y).toBeGreaterThan(
              reservoirBounds.y + reservoirBounds.height,
            );
            expect(outlookBounds.x).toBeCloseTo(reservoirBounds.x, 0);
          }
          const labels = outlook.locator(".facilityWaterOutlookLabels > span");
          await expect(labels).toHaveText([/^Now /, /^Low /]);
          const nowBounds = (await labels.nth(0).boundingBox())!;
          const lowBounds = (await labels.nth(1).boundingBox())!;
          expect(lowBounds.y).toBeGreaterThanOrEqual(
            nowBounds.y + nowBounds.height - 1,
          );
          expect(lowBounds.x).toBeCloseTo(nowBounds.x, 0);
          expect(nowBounds.x).toBeCloseTo(
            outlookBounds.x + reservoirBounds.width + gap,
            0,
          );
          expect(
            (await outlook.getByRole("img").boundingBox())!.width,
          ).toBeCloseTo(reservoirBounds.width, 0);
          if (process.env.REVIEW_SCREENSHOT_DIR && width === 1440) {
            await row.scrollIntoViewIfNeeded();
            await page.mouse.move(0, 0);
            await page.screenshot({
              path: path.join(
                process.env.REVIEW_SCREENSHOT_DIR,
                `hydro-${width}-${colorScheme}.png`,
              ),
              animations: "disabled",
            });
          }
        }
        expect(geometry.overflow).toBe(false);
        expect(geometry.aligned).toBe(true);
        expect(geometry.grouped).toBe(true);
        for (const gap of geometry.sectionGaps)
          expect(gap).toBeCloseTo(geometry.initialGap, 0);
        const labels = row.locator(".facilityActionLabel");
        for (const label of await labels.all())
          await expect(label).toBeVisible();
        expect(
          await row.evaluate(
            (element) => element.scrollWidth <= element.clientWidth + 1,
          ),
        ).toBe(true);
        await row.locator(".facilityDisclosure").click();
      }
    });
  }
}

test("reduced output stays inline beside capacity and fuel history shares the grid", async ({
  page,
}, info) => {
  if (info.project.name === "desktop-chromium")
    await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript((bounds) => {
    localStorage.clear();
    localStorage.setItem("theme", "dark");
    localStorage.setItem("electrify.mapWindow.FLEET", JSON.stringify(bounds));
  }, wideFleet);
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  // Let a real month complete so the save keeps its scenario receipts and fuel history.
  const appbar = page.locator("#appbar:visible").first();
  await appbar
    .getByRole("button", { name: "normal speed", exact: true })
    .click();
  await expect(appbar).toContainText("Feb 2023");
  await appbar.getByRole("button", { name: "pause", exact: true }).click();
  await editSavedGame(page, ({ game }) => {
    const gas = game.facilities.find(
      (facility) => facility.name === "Natural Gas CC",
    )!;
    gas.minuteOperational = game.date.minute - 1.75 * 12 * MINUTES_PER_MONTH;
  });
  await page.reload();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await openFleet(page);
  const row = page.locator(
    '.facilities:visible .facilityRow[data-facility="Natural Gas CC"]',
  );
  await row.locator(".facilityDisclosure").click();
  const operation = row.getByRole("region", { name: "Operation" });
  await expect(operation.getByRole("term").nth(1)).toHaveText(
    "Current max output",
  );
  const output = operation.getByRole("definition").nth(1);
  await expect(output).toHaveText("259MW (<100%)");
  expect(
    await output.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    }),
  ).toBe(1);
  const economics = row.getByRole("region", { name: "Economics" });
  await expect(economics.locator(".facilityFuelTrend")).toBeVisible();
  const history = economics.getByRole("group", {
    name: "Natural Gas monthly fuel price",
  });
  const historySummary = (await history.textContent())!;
  await history.getByRole("img").hover({ position: { x: 1, y: 10 } });
  await expect(history).toContainText(/^Jan 2023: €[\d.]+\/MMBtu$/);
  await history.focus();
  await history.press("End");
  await expect(history).toContainText(/^Feb 2023: €[\d.]+\/MMBtu$/);
  await history.evaluate((element: HTMLElement) => element.blur());
  await page.mouse.move(0, 0);
  await expect(history).toHaveText(historySummary);
  if (info.project.name === "desktop-chromium") {
    const positions = await economics
      .locator(".facilityStat")
      .evaluateAll((stats) =>
        stats.map((stat) => stat.getBoundingClientRect().top),
      );
    expect(positions).toHaveLength(6);
    expect(new Set(positions).size).toBe(1);
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await row.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          "pr-facility-desktop.png",
        ),
        animations: "disabled",
      });
    }
  }
});

test("expanded details reflow in a resized window and at 200% magnification", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium");
  // Fleet fills the phone viewport and restores its saved floating size on desktop.
  await page.setViewportSize({ width: 500, height: 1000 });
  await page.addInitScript((bounds) => {
    localStorage.clear();
    localStorage.setItem("electrify.mapWindow.FLEET", JSON.stringify(bounds));
  }, wideFleet);
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
  const facilities = page.locator(".facilities:visible");
  await expect(facilities).toBeVisible();
  const row = facilities.locator(".facilityRow").filter({
    has: page.locator(".facilityName", { hasText: /^Natural Gas CC$/ }),
  });
  await row.locator(".facilityDisclosure").click();
  const grid = row.locator(".facilityStats").first();
  const columns = () =>
    grid.evaluate((element) => {
      const cells = Array.from(element.children);
      const firstTop = cells[0].getBoundingClientRect().top;
      return cells.filter(
        (cell) => Math.abs(cell.getBoundingClientRect().top - firstTop) < 1,
      ).length;
    });
  await expect.poll(columns).toBeGreaterThanOrEqual(1);
  const narrowColumns = await columns();
  expect(
    await row.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect.poll(columns).toBeGreaterThan(narrowColumns);
  const wideColumns = await columns();
  // CSS zoom magnifies text, controls and spacing together while the pane keeps its allotted width.
  await facilities.evaluate((element) => {
    (element as HTMLElement).style.zoom = "2";
  });
  await expect.poll(columns).toBeLessThan(wideColumns);
  await expect.poll(columns).toBeGreaterThanOrEqual(1);
  expect(
    await row.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  for (const label of await row.locator(".facilityActionLabel").all())
    await expect(label).toBeVisible();
});

for (const theme of ["light"] as const) {
  test(`construction details omit operating results in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=100");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    const build = await openBuild(page);
    await build.getByRole("tab", { name: "Generators", exact: true }).click();
    const project = await reviewBuildProject(build, "Solar");
    await project.getByRole("button", { name: "Cash", exact: true }).click();
    await openFleet(page);
    const pane = page.locator(".facilities:visible");
    const row = pane.locator('.facilityRow[data-facility="Solar"]');
    await row.locator(".facilityDisclosure").click();
    await expect(row).toContainText(/Building \d+%/);
    await expect(row.getByText("Standard panels", { exact: true })).toHaveCount(
      0,
    );
    await expect(row.getByText("Move up", { exact: true })).toHaveCount(0);
    await expect(row.getByText("Move down", { exact: true })).toHaveCount(0);
    const fill = row.locator(".constructionProgressFill");
    const speed = (name: string) =>
      page
        .locator("#appbar:visible")
        .getByRole("button", { name, exact: true })
        .first();
    await speed("normal speed").click();
    await expect
      .poll(() =>
        fill.evaluate(
          (el) => getComputedStyle(el, "::before").animationPlayState,
        ),
      )
      .toBe("running");
    await speed("pause").click();
    await expect
      .poll(() =>
        fill.evaluate(
          (el) => getComputedStyle(el, "::before").animationPlayState,
        ),
      )
      .toBe("paused");
    await expect(row.locator(".facilityDisclosure")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(row.getByRole("region", { name: "Operation" })).toHaveCount(0);
    await expect(row.getByRole("region", { name: "Economics" })).toHaveCount(0);
    await page.mouse.move(0, 0);
    await expect(page.locator(".snackbarContent")).toBeHidden();
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath("facility-construction.png"),
    });
  });
}

test("keyboard focus outlines the whole facility stat once", async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
  const row = page.locator('.facilityRow[data-fuel="Hydro"]:visible').first();
  await row.locator(".facilityDisclosure").click();
  const water = row.getByRole("region", { name: "Water", exact: true });
  const reservoir = water.getByRole("button", { name: "What is reservoir?" });
  await page.keyboard.press("Tab");
  await reservoir.focus();
  await expect(reservoir).toBeFocused();
  await expect(reservoir).toHaveCSS("outline-style", "none");
  expect(
    await reservoir.evaluate(
      (button) => getComputedStyle(button, "::after").outlineStyle,
    ),
  ).toBe("solid");
  await reviewScreenshot(water, {
    path: info.outputPath("facility-stat-focus.png"),
    animations: "disabled",
  });
});

for (const theme of ["light"] as const) {
  test(`reservoir sparklines inspect fleet months in ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
    }, theme);
    await page.goto("/?scenario=108");
    await page.getByRole("button", { name: "Start game", exact: true }).click();
    await editSavedGame(page, ({ game }) => {
      const dam = game.facilities.find(
        (facility) => facility.fuel === "Hydro",
      )!;
      const site = getHydroAvailability(game, dam.peakW).selected!;
      expect(site).toBeDefined();
      game.facilities.push({
        ...dam,
        id: Math.max(...game.facilities.map((facility) => facility.id)) + 1,
        startingAssetId: undefined,
        hydroSiteId: site.id,
      });
      game.commissionedHydroSiteIds.push(site.id);
      expect(validHydroClaims(game)).toBe(true);
    });
    await page.reload();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const facilities = page.locator(".facilities:visible");
    await openFleet(page);
    const row = facilities.locator('.facilityRow[data-fuel="Hydro"]').first();
    await row.locator(".facilityDisclosure").click();
    const group = row.getByRole("group", {
      name: "Monthly reservoir forecast for all your dams",
    });
    await expect(group).toBeVisible();
    const water = row.getByRole("region", { name: "Water", exact: true });
    const help = water.getByRole("button", {
      name: "What is reservoir forecast?",
    });
    await help.scrollIntoViewIfNeeded();
    const geometry = await water.evaluate((element) => {
      const reservoir = element.querySelector(".facilityStat dt")!;
      const forecast = element.querySelector(".facilityWaterOutlook dt")!;
      const button = forecast.querySelector("button")!.getBoundingClientRect();
      const chart = element
        .querySelector(".facilityWaterOutlook .interactiveSparkline")!
        .getBoundingClientRect();
      return {
        coarsePointer: matchMedia("(pointer: coarse)").matches,
        buttonHeight: button.height,
        captionHeightDifference: Math.abs(
          reservoir.getBoundingClientRect().height -
            forecast.getBoundingClientRect().height,
        ),
        targetOverlapsChart: button.bottom > chart.top,
      };
    });
    expect(geometry.coarsePointer).toBe(Boolean(info.project.use.hasTouch));
    expect(
      geometry.buttonHeight,
      "forecast help target height",
    ).toBeGreaterThanOrEqual(geometry.coarsePointer ? 44 : 40);
    expect(geometry.captionHeightDifference).toBeLessThan(2);
    expect(
      geometry.targetOverlapsChart,
      "forecast help overlaps the chart",
    ).toBe(false);

    const target = { x: 8, y: Math.floor(geometry.buttonHeight) - 2 };
    if (geometry.coarsePointer) {
      await help.tap({ position: target });
    } else {
      await help.click({ position: target });
    }
    const manual = page.locator(".manual-popover");
    await expect(
      manual.getByRole("heading", { name: "Hydropower & reservoirs" }),
    ).toBeVisible();
    await manual.getByRole("button", { name: "close", exact: true }).click();
    await expect(manual).toBeHidden();

    const summary = (await group.textContent())!;
    const chart = group.getByRole("img");
    if (geometry.coarsePointer) {
      await chart.tap({ position: { x: 1, y: 1 } });
    } else {
      await chart.hover({ position: { x: 1, y: 1 } });
    }
    await expect(group).toContainText("Now · Jan 2023");
    await expect(manual).toBeHidden();
    await chart.hover({ position: { x: 1, y: 14 } });
    await expect(group).toContainText("Now · Jan 2023");
    await expect(group).toContainText(/\d+% full/);
    const bounds = (await chart.boundingBox())!;
    await chart.hover({ position: { x: bounds.width - 1, y: 14 } });
    await expect(group).toContainText("month end");
    if (info.project.use.hasTouch) {
      await chart.tap({ position: { x: 1, y: 14 } });
      await expect(group).toContainText("Now · Jan 2023");
      await expect(page.locator(".manual-popover")).toHaveCount(0);
    }
    await group.focus();
    await expect(group).toHaveCSS("outline-style", "none");
    await group.press("Home");
    await expect(group).toContainText("Now · Jan 2023");
    await expect(group).toHaveCSS("outline-style", "solid");
    await group.press("End");
    await expect(group).toContainText("month end");
    expect(
      await row.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await water.scrollIntoViewIfNeeded();
    await group.focus();
    await group.press("Home");
    await group.evaluate(() => window.getSelection()?.removeAllRanges());
    await reviewScreenshot(water, {
      path: info.outputPath(`hydro-fleet-${theme}.png`),
      animations: "disabled",
    });
    await page.mouse.move(0, 0);
    await group.evaluate((element: HTMLElement) => element.blur());
    await expect(group).toHaveText(summary);
  });
}

test("Retrofit reviews the cost and resets only the selected facility's age", async ({
  page,
}) => {
  await page.goto("/?scenario=104");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
  const row = page.locator('.facilityRow[data-facility="Oil"]:visible');
  await row.locator(".facilityDisclosure").click();
  const operation = row.getByRole("region", { name: "Operation" });
  await expect(operation).toContainText("25 / 30 yr");
  const offer = row
    .getByRole("group", { name: "Facility actions" })
    .getByRole("button", { name: "Retrofit", exact: true });
  await expect(offer.locator("svg")).toBeVisible();
  await offer.click();
  const review = page.getByRole("dialog", { name: "Retrofit Oil?" });
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(operation).toContainText("25 / 30 yr");
  await offer.click();
  await review.getByRole("button", { name: /^Pay / }).click();
  await expect(operation).toBeFocused();
  await expect(operation).toContainText("25 / 30 yr");
  await expect(operation).toContainText("50% capacity when running");
  await expect(offer).toHaveCount(0);
  const appbar = page.locator("#appbar:visible").first();
  await appbar
    .getByRole("button", { name: "normal speed", exact: true })
    .click();
  await expect(appbar).toContainText("Feb 2000");
  await appbar.getByRole("button", { name: "pause", exact: true }).click();
  await expect(operation).toContainText(/Age0(?:\.0\d+)? \/ 30 yr/);
  await expect(operation).not.toContainText("50% capacity when running");
});

test("Fleet shows worn lithium energy separately from battery power and lifetime cycles", async ({
  page,
}) => {
  await page.goto("/?scenario=108");
  await page.getByRole("button", { name: "Start game", exact: true }).click();
  await openFleet(page);
  const row = page.locator(
    '.facilities:visible .facilityRow[data-facility="Battery"]',
  );
  await expect(row).toContainText("/124MWh");
  await row.locator(".facilityDisclosure").click();
  const operation = row.getByRole("region", { name: "Operation" });
  await expect(operation).toContainText("33MW");
  await expect(operation).toContainText("Usable capacity124MWh");
  await expect(operation).toContainText("Lifetime cycles");
  expect(
    await operation.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
});
