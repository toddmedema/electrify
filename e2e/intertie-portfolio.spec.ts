import { startIntertieBuildFixture } from "./intertie-build-fixture";
import { expectContinuousDialogSurface } from "./dialog-surface";
import path from "path";
import { getCostTableDeflator } from "../src/data/Economy";
import { formatPurchasePrice } from "../src/helpers/Format";
import { formatSummaryMoney } from "../src/helpers/SummaryFormat";
import { expect, test } from "./fixtures";
import { openAvailableInterties, openFleet } from "./layout";

const theme = "dark";

test.describe(() => {
  test(`intertie purchase keeps forecasts in build details in ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((mode) => {
      localStorage.clear();
      localStorage.setItem("theme", mode);
      localStorage.setItem("audioEnabled", "false");
    }, theme);
    await startIntertieBuildFixture(page);
    await openFleet(page);
    await openAvailableInterties(page);
    const review = page.getByRole("button", {
      name: "Review purchase of Pacific Northwest intertie",
    });
    const card = page.locator(".transmissionProject").filter({ has: review });
    // Wildfire Emergency orders this $18M project in 2022 dollars.
    const cost = 18e6 * getCostTableDeflator(2022);
    const price = formatPurchasePrice(cost);
    await expect(
      card.getByText(formatSummaryMoney(cost), { exact: true }),
    ).toBeVisible();
    const metrics = card.locator(".buildOptionMetrics");
    const cells = metrics.locator(":scope > .buildOptionMetric");
    await expect(cells).toHaveCount(5);
    const metricBoxes = await cells.evaluateAll((elements) =>
      elements.map((element) => {
        const cell = element.getBoundingClientRect();
        const label = element.children[0].getBoundingClientRect();
        const value = element.children[1].getBoundingClientRect();
        return {
          x: cell.x,
          y: cell.y,
          width: cell.width,
          labelBottom: label.bottom,
          valueTop: value.top,
        };
      }),
    );
    expect(metricBoxes.every((cell) => cell.valueTop >= cell.labelBottom)).toBe(
      true,
    );
    // Cells on one row never overlap, whatever the width.
    for (const [index, cell] of metricBoxes.entries()) {
      const next = metricBoxes[index + 1];
      if (next?.y === cell.y) {
        expect(cell.x + cell.width).toBeLessThanOrEqual(next.x);
      }
    }
    if ((await card.boundingBox())!.width >= 700) {
      // A wide card fits all five primary metrics on one row.
      expect(metricBoxes.every((cell) => cell.y === metricBoxes[0].y)).toBe(
        true,
      );
    } else if (page.viewportSize()!.width >= 900) {
      // A side tool holds three metrics a row, then two.
      expect(metricBoxes[1].y).toBe(metricBoxes[0].y);
      expect(metricBoxes[2].y).toBe(metricBoxes[0].y);
      expect(metricBoxes[3].y).toBeGreaterThan(metricBoxes[0].y);
      expect(metricBoxes[4].y).toBe(metricBoxes[3].y);
    } else {
      expect(metricBoxes[0].y).toBe(metricBoxes[1].y);
      expect(metricBoxes[2].y).toBe(metricBoxes[3].y);
      expect(metricBoxes[2].y).toBeGreaterThan(metricBoxes[0].y);
      expect(metricBoxes[4].y).toBeGreaterThan(metricBoxes[2].y);
    }
    await expect(card).not.toContainText("Portfolio outlook");
    await card
      .getByRole("button", { name: "Show Pacific Northwest details" })
      .click();
    await expect(card).not.toContainText("Portfolio outlook");
    await expect(card).not.toContainText("Added shortfall coverage");
    await expect(card).not.toContainText("Largest remaining shortfall");
    await expect(card).not.toContainText("Gap with half the spare supply");
    await expect(card.locator(".MuiCollapse-root")).toHaveClass(
      /MuiCollapse-entered/,
    );
    const chart = card.locator(".intertieAvailability");
    const details = card.getByRole("table", { name: "intertie properties" });
    await expect(details.getByRole("row")).toHaveCount(3);
    for (const row of await details.getByRole("row").all()) {
      await expect(row.getByRole("rowheader")).toBeVisible();
      await expect(
        row.getByRole("rowheader").getByRole("button"),
      ).toBeVisible();
      await expect(row.getByRole("cell")).toBeVisible();
    }
    await expect(card).not.toContainText("Purchase cost change / year");
    await expect(card).not.toContainText("If open with your current fleet");
    const chartBox = (await chart.boundingBox())!;
    const detailBox = (await details.boundingBox())!;
    expect(chartBox.y + chartBox.height).toBeLessThanOrEqual(detailBox.y);
    expect(chartBox.width).toBeGreaterThan(
      (await card.boundingBox())!.width * 0.85,
    );
    expect(
      (await chart.locator("svg").boundingBox())!.height,
    ).toBeGreaterThanOrEqual(64);
    // Every wrapped metric row fills the card rather than reserving empty grid cells.
    for (const strip of [card.locator(".buildOptionMetrics")]) {
      const rowEnds = await strip
        .locator(":scope > .buildOptionMetric")
        .evaluateAll((cells) => {
          const rows = new Map<number, number>();
          for (const cell of cells) {
            const box = cell.getBoundingClientRect();
            rows.set(
              Math.round(box.y),
              Math.max(rows.get(Math.round(box.y)) || 0, box.right),
            );
          }
          return [...rows.values()];
        });
      const stripBox = (await strip.boundingBox())!;
      expect(
        rowEnds.every(
          (right) => Math.abs(right - (stripBox.x + stripBox.width - 12)) < 2,
        ),
      ).toBe(true);
    }
    expect(
      await card.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    if (process.env.REVIEW_SCREENSHOT_DIR) {
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `intertie-details-${theme}-${testInfo.project.name}.png`,
        ),
        animations: "disabled",
      });
    }
    await page.getByRole("button", { name: "pause", exact: true }).click();
    await review.click();
    const dialog = page.getByRole("dialog");
    await expectContinuousDialogSurface(dialog);
    await expect(dialog).not.toContainText("Portfolio outlook");
    await expect(dialog).not.toContainText("Shortfall covered");
    await expect(dialog.locator(".decisionImpactFactLabel")).toHaveText([
      "Cash purchase",
      "Loan option",
      "Estimated upkeep",
      "Online in",
      "Import capacity",
      "Export capacity",
    ]);
    const online = dialog
      .locator(".decisionImpactFact")
      .filter({ hasText: /^Online in/ });
    await expect(online.locator(".decisionImpactFactValue")).toHaveText(
      "17 months",
    );
    await expect(
      dialog
        .locator(".decisionImpactFact")
        .filter({ hasText: /^Loan option/ })
        .locator(".decisionImpactFactValue"),
    ).toHaveText(/ now \+ .*\/mo$/);
    await expect(
      dialog
        .locator(".decisionImpactFactDetail")
        .filter({ hasText: /^New loan:/ }),
    ).toHaveText(/^New loan: \d+\.\d+% for 30 years\.$/);
    await expect(dialog).not.toContainText("Line capacity");
    await expect(dialog).toContainText(/Import capacity\s*45MW/);
    await expect(dialog).toContainText(/Export capacity\s*5MW/);
    const cashFact = dialog
      .locator(".decisionImpactFact")
      .filter({ hasText: "Cash purchase" });
    await expect(cashFact.locator(".decisionImpactFactValue")).toHaveText(
      `${price} now`,
    );
    await expect(dialog).not.toContainText("Payments start now");
    await expect(dialog).toContainText("$26k/mo");
    // Every row remains reachable between the title and pinned actions on short phones.
    for (const fact of await dialog.locator(".decisionImpactFact").all()) {
      await fact.scrollIntoViewIfNeeded();
      await expect(fact).toBeInViewport();
    }
    await expect(dialog).not.toContainText(/NaN|Infinity/);
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    for (const button of await dialog
      .locator(".MuiDialogActions-root button")
      .all()) {
      await expect(button).toBeInViewport();
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(
        testInfo.project.use.hasTouch ? 44 : 40,
      );
    }
    if (
      process.env.REVIEW_SCREENSHOT_DIR &&
      ["desktop-chromium", "mobile-390px"].includes(testInfo.project.name)
    ) {
      await page.screenshot({
        path: path.join(
          process.env.REVIEW_SCREENSHOT_DIR,
          `intertie-portfolio-${testInfo.project.name}.png`,
        ),
        animations: "disabled",
      });
    }
    await dialog.getByRole("button", { name: "close", exact: true }).click();
    // The slower southern project still opens within this five-year mission.
    await page
      .getByRole("button", {
        name: "Review purchase of Desert Southwest intertie",
      })
      .click();
    await expect(
      page
        .getByRole("dialog")
        .locator(".decisionImpactFact")
        .filter({ hasText: /^Online in/ })
        .locator(".decisionImpactFactValue"),
    ).toHaveText("52 months");
    await expect(page.getByRole("dialog")).not.toContainText(
      "Won’t open before this mission ends",
    );
  });
});
